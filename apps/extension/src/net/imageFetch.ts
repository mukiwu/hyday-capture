/**
 * 圖片下載。兩個執行環境各有一條路，形狀統一成 ImageFetcher 交給落檔流程。
 *
 * - service worker（右鍵、快捷鍵入口）：帶著 host_permissions 直接 fetch，不受 CORS 限制
 * - popup：content script 與 popup 直接跨網域 fetch 會被目標站的 CORS 擋掉（圖片 CDN
 *   多半不送 Access-Control-Allow-Origin，因為 <img> 本來不需要），所以繞去 SW 代發
 *
 * 訊息通道只能帶 JSON，所以位元組用 base64 過橋。
 */

import { isLocalUrl, LOCAL_DOMAINS, LOCAL_URL_REGEXES, loginDomains } from './imageAccess'

export const FETCH_IMAGE_MESSAGE = 'HYDAY_FETCH_IMAGE'

/** 單張圖的大小上限，避免一張大圖把 vault 撐大或把訊息通道塞爆 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export type FetchImageRequest = {
  type: typeof FETCH_IMAGE_MESSAGE
  url: string
  /** 原文章網址；只取 origin 當 Referer，供有防盜連的圖片 CDN 驗證來源站。 */
  sourceUrl?: string
}

export type FetchImageResponse =
  | { ok: true; base64: string; contentType: string | null }
  | { ok: false; error: string }

export type ImageBytes = {
  bytes: Uint8Array
  contentType: string | undefined
}

/** 落檔流程只認這個形狀，兩個環境各自注入自己那條路 */
export type ImageFetcher = (url: string, sourceUrl?: string) => Promise<ImageBytes>

/** 單張圖的等待上限。Chrome 約 30 秒沒有動靜就會中止 service worker，要在那之前放棄 */
const DOWNLOAD_TIMEOUT_MS = 20_000

function webUrl(url: string | undefined): URL | undefined {
  try {
    const parsed = new URL(url ?? '')
    return /^https?:$/.test(parsed.protocol) ? parsed : undefined
  } catch {
    return undefined
  }
}

const RULE_IDS = Array.from({ length: 10 }, (_, i) => 40_000 + i)

/**
 * 只在下載一張圖的期間生效，而且只影響本擴充功能沒有分頁的請求，也就是 service worker 自己的下載。
 * 轉址之後的請求同樣受限，fetch 本身做不到這一點。
 */
function downloadRules(image: URL, page: URL | undefined): chrome.declarativeNetRequest.Rule[] {
  type Rule = chrome.declarativeNetRequest.Rule
  const ownDownloads = {
    initiatorDomains: [chrome.runtime.id],
    resourceTypes: ['xmlhttprequest' as chrome.declarativeNetRequest.ResourceType],
    tabIds: [chrome.tabs.TAB_ID_NONE],
  }
  const local = [{ requestDomains: LOCAL_DOMAINS }, ...LOCAL_URL_REGEXES.map((regexFilter) => ({ regexFilter }))]
  const rules: Omit<Rule, 'id'>[] = local.map((condition) => ({
    priority: 1,
    action: { type: 'block' as chrome.declarativeNetRequest.RuleActionType },
    condition: { ...ownDownloads, ...condition },
  }))
  if (!page) return withIds(rules)
  // 使用者擷取的網頁本身就在這個位址時，圖片照常下載
  if (isLocalUrl(page)) {
    rules.push({
      priority: 2,
      action: { type: 'allow' as chrome.declarativeNetRequest.RuleActionType },
      condition: { ...ownDownloads, requestDomains: [page.hostname] },
    })
  }
  // 有些 CDN（少數派實測）拒絕沒有來源的下載。Fetch API 不能直接設定 Referer，只能用規則
  rules.push({
    priority: 3,
    action: {
      type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
      requestHeaders: [
        {
          header: 'Referer',
          operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
          value: `${page.origin}/`,
        },
      ],
    },
    condition: { ...ownDownloads, requestDomains: [image.hostname] },
  })
  const domains = loginDomains(image, page)
  if (domains.length > 0) {
    // 帶登入狀態的下載轉址到其他網站時，不帶那個網站的登入狀態，也不讓它改寫
    rules.push({
      priority: 3,
      action: {
        type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
        requestHeaders: [{ header: 'Cookie', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation }],
        responseHeaders: [{ header: 'Set-Cookie', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation }],
      },
      condition: { ...ownDownloads, excludedRequestDomains: domains },
    })
  }
  return withIds(rules)
}

function withIds(rules: Omit<chrome.declarativeNetRequest.Rule, 'id'>[]): chrome.declarativeNetRequest.Rule[] {
  return rules.map((rule, i) => ({ ...rule, id: RULE_IDS[i]! }))
}

/** 移除下載規則。service worker 可能在下載途中被中止，所以啟動時也要呼叫一次 */
export async function clearDownloadRules(): Promise<void> {
  try {
    await chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: RULE_IDS })
  } catch (err) {
    // 規則只影響本擴充功能，清理失敗不該把已下載的圖片判成失敗
    console.warn('[hyday-capture] 圖片下載的暫時規則清理失敗', err)
  }
}

function toBase64(bytes: Uint8Array): string {
  // 分段組字串，一次丟幾百 KB 進 String.fromCharCode 會爆 call stack
  const CHUNK = 0x8000
  let out = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(out)
}

function fromBase64(base64: string): Uint8Array {
  const raw = atob(base64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/**
 * 這個狀態碼是不是「你沒登入」而不是「這張圖不存在」。
 * 只有這兩種才值得帶登入態重試；404、500 再要一次也是一樣的結果。
 */
export function needsCredentialedRetry(status: number): boolean {
  return status === 401 || status === 403
}

type Downloaded = { bytes: Uint8Array; contentType: string | null }

/** 登入頁這類網頁不能存成圖片。伺服器可能沒有標示類型，所以也看內容開頭 */
function isWebPage(contentType: string | null, buffer: ArrayBuffer): boolean {
  if (/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(contentType ?? '')) return true
  // 先拿掉註解再比對，合在同一個規則裡會讓刻意排列的內容比對不完
  const start = new TextDecoder().decode(buffer.slice(0, 1024)).replace(/<!--[\s\S]*?-->/g, '')
  return /^\s*(?:<\?xml[^>]*>\s*)?<(?:!doctype\s+html|html|head|body|script|meta|title)\b/i.test(start)
}

/** 規則是整個擴充功能共用的，同時只下載一張圖，兩次擷取才不會套用到對方的規則 */
let queue: Promise<unknown> = Promise.resolve()

function readImage(url: string, sourceUrl?: string): Promise<Downloaded> {
  const download = queue.then(() => readImageAlone(url, sourceUrl))
  queue = download.catch(() => {})
  return download
}

async function readImageAlone(url: string, sourceUrl?: string): Promise<Downloaded> {
  const image = webUrl(url)
  const page = webUrl(sourceUrl)
  if (!image) throw new Error('圖片網址無效')
  if (isLocalUrl(image) && image.hostname !== page?.hostname) throw new Error('不下載本機或區域網路上的圖片')

  let guarded = true
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: RULE_IDS,
      addRules: downloadRules(image, page),
    })
  } catch (err) {
    // 規則建不起來時仍下載，但無法檢查轉址後的位址，所以不跟著轉址，也不帶登入狀態
    console.warn('[hyday-capture] 無法建立圖片下載規則，改用一般下載', err)
    guarded = false
  }
  try {
    const init: RequestInit = {
      redirect: guarded ? 'follow' : 'error',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    }
    // 擴充功能有網站的存取權時，沒有指定 omit 就會送出該網站的 cookie
    let res = await fetch(url, { ...init, credentials: 'omit' })
    // 轉址之後的狀態碼來自最後一個網址，要登入的若是其他網站就不重試
    const answered = webUrl(res.url) ?? image
    if (guarded && needsCredentialedRetry(res.status) && [image, answered].every((url) => loginDomains(url, page).length > 0)) {
      // 圖片鎖在登入態後面時，帶上使用者在該站既有的 cookie 再試一次。
      // Notion 實案（2026-09-06）：app.notion.com/image/ 匿名回 401
      // {"name":"UnauthorizedError"}，而使用者本人在瀏覽器裡是看得到那張圖的
      res = await fetch(url, { ...init, credentials: 'include' })
    }
    if (!res.ok) throw new Error(`圖片下載失敗 ${res.status}`)
    const contentType = res.headers.get('content-type')
    const buffer = await res.arrayBuffer()
    if (isWebPage(contentType, buffer)) throw new Error('圖片網址回傳的是網頁')
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      throw new Error(`圖片超過 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB 上限，略過`)
    }
    return { bytes: new Uint8Array(buffer), contentType }
  } finally {
    await clearDownloadRules()
  }
}

/** service worker 端：直接下載 */
export const fetchImageDirect: ImageFetcher = async (url, sourceUrl) => {
  const { bytes, contentType } = await readImage(url, sourceUrl)
  return { bytes, contentType: contentType ?? undefined }
}

/** popup 端：請 service worker 代發 */
export const fetchImageViaWorker: ImageFetcher = async (url, sourceUrl) => {
  const request: FetchImageRequest = { type: FETCH_IMAGE_MESSAGE, url, sourceUrl }
  const result = (await chrome.runtime.sendMessage(request)) as FetchImageResponse | undefined
  if (!result) throw new Error('圖片下載沒有回應（service worker 可能已休眠）')
  if (!result.ok) throw new Error(result.error)
  return { bytes: fromBase64(result.base64), contentType: result.contentType ?? undefined }
}

/** service worker 的訊息處理：回 base64 給呼叫端 */
export async function handleFetchImageMessage(
  url: string,
  sourceUrl?: string,
): Promise<FetchImageResponse> {
  try {
    const { bytes, contentType } = await readImage(url, sourceUrl)
    return { ok: true, base64: toBase64(bytes), contentType }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
