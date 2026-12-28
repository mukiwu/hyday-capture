/**
 * 測試用：用正式的 vite 設定打包，再把打包後的 content script 放進 happy-dom 頁面執行。
 *
 * 打包會縮短類別與函式名稱，直接測原始碼看不出依賴名稱的錯誤
 * （2026-12-28 實案：YouTube 章節因此從未出現在已發佈的版本）。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Window } from 'happy-dom'
import { build } from 'vite'
import type { ExtractMessage, ExtractResponse } from './content'
import { CONTENT_SCRIPT_FILE } from './contentScriptFile'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const PAGE_GLOBALS = [
  'document',
  'location',
  'getComputedStyle',
  'DOMParser',
  'Node',
  'NodeFilter',
  'Element',
  'HTMLElement',
  'MutationObserver',
  'DataTransfer',
  'ClipboardEvent',
] as const

export type Packaged = { dir: string; code: string }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export async function packageExtension(): Promise<Packaged> {
  const dir = await mkdtemp(join(tmpdir(), 'hyday-capture-'))
  await build({ root: ROOT, logLevel: 'silent', build: { outDir: dir, emptyOutDir: true } })
  return { dir, code: await readFile(join(dir, CONTENT_SCRIPT_FILE), 'utf8') }
}

export async function removePackage(packaged: Packaged | undefined): Promise<void> {
  if (packaged) await rm(packaged.dir, { recursive: true, force: true })
}

/** 在指定網址與 HTML 的頁面上送出擷取訊息（預設整頁），回傳 content script 的回應 */
export async function extractFromPage(
  packaged: Packaged,
  page: {
    url: string
    html: string
    fetch: Fetch
    message?: ExtractMessage
    /** 載入擷取程式的次數，頁面載入中連按時會超過一次 */
    loads?: number
    prepare?: (window: Window) => void
    /** 擷取結束、頁面關閉之前執行，用來檢查頁面有沒有還原 */
    inspect?: (window: Window) => void
  },
): Promise<ExtractResponse> {
  const window = new Window({
    url: page.url,
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  })
  window.document.write(page.html)
  page.prepare?.(window)

  type Listener = (message: unknown, sender: unknown, respond: (r: ExtractResponse) => void) => unknown
  let listener: Listener | undefined
  const globals = globalThis as Record<string, unknown>
  const saved = new Map<string, unknown>()
  const stub = (name: string, value: unknown) => {
    saved.set(name, globals[name])
    globals[name] = value
  }
  stub('window', window)
  for (const name of PAGE_GLOBALS) {
    const value: unknown = window[name]
    stub(name, name === 'getComputedStyle' ? window.getComputedStyle.bind(window) : value)
  }
  stub('fetch', page.fetch)
  stub('chrome', {
    runtime: {
      onMessage: {
        hasListeners: () => listener !== undefined,
        addListener: (fn: Listener) => {
          if (listener) throw new Error('重複註冊訊息 listener')
          listener = fn
        },
      },
    },
  })
  try {
    // 和瀏覽器載入單一檔案的方式相同，以一般 script 執行
    for (let i = 0; i < (page.loads ?? 1); i++) new Function(packaged.code)()
    const response = await new Promise<ExtractResponse>((resolve, reject) => {
      if (!listener) return reject(new Error('content script 沒有註冊訊息 listener'))
      listener(page.message ?? { type: 'HYDAY_EXTRACT' }, undefined, resolve)
    })
    page.inspect?.(window)
    return response
  } finally {
    // 只還原這裡改動的全域變數，呼叫端自己的替身不受影響
    for (const [name, value] of saved) {
      if (value === undefined) delete globals[name]
      else globals[name] = value
    }
    await window.happyDOM.close()
  }
}
