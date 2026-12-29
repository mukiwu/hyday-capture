import { createRequire } from 'node:module'
import { extractPage, facebookSources, substackPodcastSource, youtubeSource } from '../src/index'
import { pageSuite, type RunPage, type TestWindow } from './suites'

type Dom = { window: TestWindow; reconfigure(settings: { url: string }): void }
// 不安裝 jsdom 的型別套件，只宣告這裡用到的部分
const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => Dom
}

const PAGE_GLOBALS = [
  'window', 'document', 'location', 'getComputedStyle', 'DOMParser', 'Node', 'Element', 'HTMLElement',
] as const

/** 直接執行原始碼，不經過打包。啟用的網站與桌面版相同 */
const run: RunPage = async ({ url, html, fetch, prepare, inspect }) => {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true })
  const { window } = dom
  // jsdom 不排版，補上擷取程式會讀取的版面資訊
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get(this: HTMLElement) {
      return this.textContent ?? ''
    },
  })
  window.Element.prototype.getClientRects = function (this: Element) {
    return (this.closest('[hidden], [style*="display: none"]') ? [] : [{}]) as unknown as DOMRectList
  }
  prepare?.(window, (next) => dom.reconfigure({ url: next }))

  const globals = globalThis as Record<string, unknown>
  const saved = new Map([...PAGE_GLOBALS, 'fetch'].map((name) => [name, globals[name]]))
  for (const name of PAGE_GLOBALS) globals[name] = window[name]
  globals.fetch = fetch
  try {
    const data = await extractPage(
      { document: window.document, url },
      [youtubeSource, ...facebookSources, substackPodcastSource],
    )
    inspect?.(window)
    return { ok: true, data }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete globals[name]
      else globals[name] = value
    }
    // 不關閉視窗：defuddle 只載入一次，之後的頁面仍使用第一個視窗的解析器
  }
}

pageSuite(run)
