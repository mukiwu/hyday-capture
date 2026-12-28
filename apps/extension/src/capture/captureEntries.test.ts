import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractFromPage, packageExtension, removePackage, type Packaged } from '../extract/packagedContentScript'
import { CONTENT_SCRIPT_FILE } from '../extract/contentScriptFile'
import { getVaultDirHandle } from '../storage/dirHandle'
import { BACKGROUND_STATUS_KEY, type BackgroundCaptureStatus } from './backgroundStatus'
import { CAPTURE_PAGE_COMMAND, MENU_IDS } from './plan'

/**
 * 從每個擷取入口走到寫入資料夾的完整流程：背景與 popup 跑原始碼，
 * 頁面端跑打包後的 content script，只有 Chrome API、IndexedDB 與資料夾是替身
 */
vi.mock('../storage/dirHandle', () => ({ getVaultDirHandle: vi.fn() }))

let packaged: Packaged
let manifest: { permissions: string[] }
beforeAll(async () => {
  packaged = await packageExtension()
  manifest = JSON.parse(await readFile(join(packaged.dir, 'manifest.json'), 'utf8'))
}, 60_000)
afterAll(() => removePackage(packaged))

const PLAYLIST = 'https://www.youtube.com/playlist?list=PLdemo'
const LIVE = 'https://www.youtube.com/@demo/live'
const VIDEO_IN_LIST = 'https://www.youtube.com/watch?v=aR97E7aKEgg&list=PLdemo&index=2'
const PLAYLIST_MESSAGE = '不支援擷取整份播放清單，請開啟單支影片後再擷取'
const LIVE_MESSAGE = '不支援擷取頻道直播，請開啟單支影片後再擷取'

const youtubeHtml = `<html><head><title>示範頁面 - YouTube</title></head><body>
  <p id="text">示範文字</p><img src="https://i.ytimg.com/vi/aR97E7aKEgg/hq720.jpg"></body></html>`

const paragraph = '<p>這是示範文章的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)
const articleHtml = `<html><head><title>示範文章</title></head><body><article><h1>示範文章</h1>${paragraph}
  <iframe src="https://www.youtube.com/embed/videoseries?list=PLdemo"></iframe><p id="text">中段文字</p>${paragraph}</article></body></html>`

let html: string
/** 'noAccess' 或載入擷取程式時的錯誤訊息 */
let restricted: string | undefined
let injections: number
/** 右鍵擷取連結時，分頁載入後轉到的網址 */
let redirect: string | undefined
/** 讀取文字時遇到轉址而中斷的次數，Infinity 表示頁面一直不回應 */
let interrupted: number
let files: Map<string, string>
const FACEBOOK_PAGE = 'https://www.facebook.com/demo.page'
const facebookHtml = `<html><body><div role="main"><div role="article"><div data-ad-rendering-role="profile_name"><h3><a href="/demo.page">示範作者</a></h3></div>
  <a href="/demo.page/posts/pfbidDemo">1 小時</a>
  <div data-ad-rendering-role="story_message"><div dir="auto">示範貼文</div></div></div></div></body></html>`

let fetched: string[]
let openedTabs: string[]
let popupWindow: Window | undefined
let session: Record<string, unknown>
type Listener = (...args: never[]) => unknown
let on: Record<'menu' | 'command', Listener>

function vault(): FileSystemDirectoryHandle {
  const handle = {
    queryPermission: async () => 'granted',
    getDirectoryHandle: async () => handle,
    values: async function* () {},
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError')
      files.set(name, '')
      return {
        createWritable: async () => ({
          write: async (content: string) => void files.set(name, content),
          close: async () => {},
        }),
      }
    },
  }
  return handle as unknown as FileSystemDirectoryHandle
}

/** 分頁 1 是使用者正在看的頁面，右鍵擷取連結會開出分頁 2 */
function installChrome(activeUrl: string): void {
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    return new Response('', { status: 500 })
  })
  const tabs = new Map([[1, activeUrl]])
  // 沒有 tabs 權限，沒有存取權的分頁只看得到編號
  const visibleUrl = (id: number) => (restricted === 'noAccess' ? undefined : tabs.get(id))
  const injected = new Set<number>()
  let loaded: ((id: number, info: object, tab: object) => void) | undefined
  const event = (key?: 'menu' | 'command') => ({
    addListener: (fn: Listener) => key && (on[key] = fn),
    removeListener: () => {},
  })
  vi.stubGlobal('chrome', {
    runtime: { id: 'demo', getURL: () => 'chrome-extension://demo/', sendMessage: async ({ url }: { url: string }) => void fetched.push(url), openOptionsPage: () => {}, onInstalled: event(), onMessage: event() },
    contextMenus: { onClicked: event('menu') },
    commands: { onCommand: event('command') },
    action: { openPopup: async () => {}, setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    storage: {
      session: {
        set: async (value: object) => void Object.assign(session, value),
        get: async () => session,
        remove: async () => {},
        onChanged: event(),
      },
    },
    // 依打包後的權限提供，少了權限時和真實瀏覽器一樣無法載入
    scripting: manifest.permissions.includes('scripting') && {
      executeScript: async ({ target, files, func }: { target: { tabId: number }; files?: string[]; func?: () => string }) => {
        if (func) {
          if (interrupted === Infinity) return new Promise(() => {})
          if (interrupted-- > 0) throw new Error('Frame with ID 0 was removed.')
          return [{ result: html.replace(/<[^>]+>/g, '').trim() }]
        }
        expect(files).toEqual([CONTENT_SCRIPT_FILE])
        if (restricted) throw new Error(restricted)
        injected.add(target.tabId)
        injections += 1
      },
    },
    permissions: { contains: async () => restricted !== 'noAccess' },
    tabs: {
      query: async () => [{ id: 1, url: visibleUrl(1) }],
      create: async ({ url }: { url: string }) => {
        openedTabs.push(url)
        // 剛開啟時停在空白頁，狀態也是 complete
        tabs.set(2, 'about:blank')
        setTimeout(() => {
          tabs.set(2, redirect ?? url)
          loaded?.(2, { status: 'complete' }, { status: 'complete', url: visibleUrl(2) })
        })
        return { id: 2 }
      },
      get: async (id: number) => ({ status: 'complete', url: visibleUrl(id) }),
      remove: async () => {},
      onUpdated: { addListener: (fn: typeof loaded) => (loaded = fn), removeListener: () => (loaded = undefined) },
      // 頁面上平常沒有擷取程式，注入之後才收得到訊息
      sendMessage: async (id: number, message: never) => {
        if (!injected.has(id)) throw new Error('Could not establish connection. Receiving end does not exist.')
        return extractFromPage(packaged, {
          url: tabs.get(id)!,
          html,
          message,
          fetch: async (url) => {
            fetched.push(url)
            return new Response('{}', { status: 500 })
          },
          prepare: (window) => {
            const text = window.document.getElementById('text')
            if (text) window.getSelection()!.selectAllChildren(text)
            // happy-dom 不排版，讓貼文涵蓋整個畫面
            window.Element.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 768, width: 500 }) as never
          },
        })
      },
    },
  })
}

async function backgroundResult(): Promise<BackgroundCaptureStatus> {
  return vi.waitFor(
    () => {
      const status = session[BACKGROUND_STATUS_KEY] as BackgroundCaptureStatus | undefined
      if (!status || status.state === 'running') throw new Error('擷取尚未結束')
      return status
    },
    { timeout: 5_000 },
  )
}

const menu = (menuItemId: string, linkUrl?: string) => () =>
  on.menu({ menuItemId, linkUrl } as never, { id: 1 } as never)

async function popupResult(): Promise<{ className: string; textContent: string }> {
  popupWindow = new Window({ url: 'chrome-extension://demo/popup.html' })
  popupWindow.document.body.innerHTML = '<div id="status"></div>'
  vi.stubGlobal('document', popupWindow.document)
  vi.stubGlobal('window', popupWindow)
  await import('../popup/main')
  const status = popupWindow.document.getElementById('status')!
  await vi.waitFor(() => expect(status.className).toMatch(/^(ok|warn|err)$/), { timeout: 5_000 })
  return status
}

/** 每個入口擷取指定網址，回傳使用者看到的錯誤說明；成功時回 undefined */
const entries: Record<string, (url: string) => Promise<string | undefined>> = {
  工具列圖示: async (url) => {
    installChrome(url)
    const status = await popupResult()
    return status.className === 'err' ? status.textContent : undefined
  },
  快捷鍵: (url) => background(url, () => on.command(CAPTURE_PAGE_COMMAND as never, { id: 1 } as never)),
  右鍵擷取頁面: (url) => background(url, menu(MENU_IDS.page)),
  右鍵擷取選取內容: (url) => background(url, menu(MENU_IDS.selection)),
  右鍵擷取連結: (url) => background('https://example.com/', menu(MENU_IDS.link, url)),
}

async function background(url: string, trigger: () => void): Promise<string | undefined> {
  installChrome(url)
  await import('../background/index')
  trigger()
  const status = await backgroundResult()
  return status.state === 'error' ? status.message : undefined
}

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  html = youtubeHtml
  restricted = undefined
  injections = 0
  redirect = undefined
  interrupted = 0
  files = new Map()
  fetched = []
  openedTabs = []
  session = {}
  on = {} as typeof on
  vi.mocked(getVaultDirHandle).mockResolvedValue(vault())
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await popupWindow?.happyDOM.close()
  popupWindow = undefined
})

describe.each(Object.entries(entries))('從%s擷取', (name, capture) => {
  it('整份播放清單頁擋下並說明，不寫筆記也不連線', async () => {
    expect(await capture(PLAYLIST)).toContain(PLAYLIST_MESSAGE)
    expect(files.size).toBe(0)
    expect(fetched).toEqual([])
  })

  it('頻道直播頁擋下並說明，不寫筆記也不連線', async () => {
    expect(await capture(LIVE)).toContain(LIVE_MESSAGE)
    expect(files.size).toBe(0)
    expect(fetched).toEqual([])
  })

  it('從清單裡打開的單支影片照常存成筆記', async () => {
    expect(await capture(VIDEO_IN_LIST)).toBeUndefined()
    const body = name === '右鍵擷取選取內容' ? '示範文字' : 'https://www.youtube.com/watch?v=aR97E7aKEgg'
    expect([...files.values()].join()).toContain(`\n---\n\n${body}\n`)
  })
})

it('右鍵擷取的頻道直播連結轉到單支影片時，照常存成筆記', async () => {
  redirect = 'https://www.youtube.com/watch?v=aR97E7aKEgg'
  expect(await entries['右鍵擷取連結']!(LIVE)).toBeUndefined()
  expect([...files.values()].join()).toContain('https://www.youtube.com/watch?v=aR97E7aKEgg')
})

it('文章內嵌播放清單時照常存成筆記，不計入未能保存的圖片', async () => {
  html = articleHtml
  expect(await entries['快捷鍵']!('https://example.com/post')).toBeUndefined()
  expect([...files.values()].join()).toContain('中段文字')
  expect([...files.values()].join()).not.toMatch(/youtube|iframe/)
  expect(session[BACKGROUND_STATUS_KEY]).toMatchObject({ skippedImages: 0 })
  expect(fetched).toEqual([])
})

const NOT_ALLOWED = '無法擷取這個頁面，瀏覽器設定頁、線上應用程式商店與未允許存取的網站都不支援'

it.each(Object.entries(entries))('從%s擷取沒有存取權的頁面時，說明原因且不載入程式', async (_name, capture) => {
  restricted = 'noAccess'
  expect(await capture('https://example.com/post')).toContain(NOT_ALLOWED)
  expect([injections, files.size, openedTabs]).toEqual([0, 0, []])
})

it.each([
  ['The extensions gallery cannot be scripted.', NOT_ALLOWED],
  ['Cannot access contents of the page.', NOT_ALLOWED],
  ['Frame with ID 0 is showing error page', '頁面沒有成功載入，請確認網址與網路連線後再擷取'],
  ['The tab was closed.', '擷取途中頁面已變更，請等頁面載入完成後再擷取'],
])('無法載入擷取程式時依原因說明：%s', async (error, message) => {
  restricted = error
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await entries['快捷鍵']!('https://example.com/post')).toBe(message)
  expect(files.size).toBe(0)
})

it.each(['', '載入中請稍候'])('右鍵擷取的連結先顯示「%s」時，等正文出現再擷取', async (loading) => {
  html = `<html><body>${loading}</body></html>`
  const readable = articleHtml
  const result = entries['右鍵擷取連結']!('https://example.com/post')
  await vi.waitFor(() => expect(openedTabs).toHaveLength(1))
  setTimeout(() => (html = readable), 1_200)
  expect(await result).toBeUndefined()
  expect([...files.values()].join()).toContain('中段文字')
})

it('等待期間遇到轉址時重新等待，不擷取載入中的畫面', async () => {
  html = '<html><body>載入中請稍候</body></html>'
  interrupted = 1
  const result = entries['右鍵擷取連結']!('https://example.com/post')
  await vi.waitFor(() => expect(openedTabs).toHaveLength(1))
  setTimeout(() => (html = articleHtml), 1_200)
  expect(await result).toBeUndefined()
  expect([...files.values()].join()).toContain('中段文字')
})

it('連結頁面一直讀不到文字時，等 8 秒後仍繼續擷取', async () => {
  html = articleHtml
  interrupted = Infinity
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    let finished = false
    const result = entries['右鍵擷取連結']!('https://example.com/post').finally(() => (finished = true))
    await vi.advanceTimersByTimeAsync(7_900)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    vi.useRealTimers()
    expect(await result).toBeUndefined()
    expect([...files.values()].join()).toContain('中段文字')
  } finally {
    vi.useRealTimers()
  }
})

it('右鍵擷取信箱這類不是網頁的連結時，立即說明不支援', async () => {
  expect(await entries['右鍵擷取連結']!('mailto:demo@example.com')).toBe(NOT_ALLOWED)
  session = {}
  expect(await entries['右鍵擷取連結']!('https://')).toBe(NOT_ALLOWED)
  expect(openedTabs).toEqual([])
})

it('同一個分頁再次擷取時不重複載入擷取程式', async () => {
  await entries['快捷鍵']!(VIDEO_IN_LIST)
  session = {}
  on.command(CAPTURE_PAGE_COMMAND as never, { id: 1 } as never)
  expect(await backgroundResult()).toMatchObject({ state: 'done' })
  expect(files.size).toBe(1)
  expect(injections).toBe(1)
})

it('右鍵擷取播放清單連結時不另開分頁', async () => {
  await entries['右鍵擷取連結']!(PLAYLIST)
  expect(openedTabs).toEqual([])
})

describe('Facebook 粉絲專頁的擷取結果顯示存入哪位作者的貼文', () => {
  const notice = '已存入畫面中央的貼文，作者：示範作者'
  beforeEach(() => {
    html = facebookHtml
  })

  it('從工具列圖示擷取', async () => {
    installChrome(FACEBOOK_PAGE)
    expect((await popupResult()).textContent).toContain(notice)
  })

  it('從快捷鍵擷取，由隨後開啟的 popup 顯示', async () => {
    expect(await entries['快捷鍵']!(FACEBOOK_PAGE)).toBeUndefined()
    expect((await popupResult()).textContent).toContain(notice)
  })
})
