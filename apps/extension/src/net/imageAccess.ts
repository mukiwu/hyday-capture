/**
 * 圖片下載可以連到哪裡、什麼時候可以帶登入狀態。
 *
 * 圖片網址由網頁提供，而擴充功能有所有網站的存取權，連本機與區域網路的裝置都連得到。
 * 沒有限制時，惡意網頁可以讓瀏覽器以使用者的身分對這些裝置送出請求。
 */
import { getDomain } from 'tldts'

/** 本機與區域網路使用的網域，包含它們的子網域 */
export const LOCAL_DOMAINS = ['localhost', 'localdomain', 'local', 'internal', 'intranet', 'lan', 'corp', 'home', 'home.arpa']

/**
 * 本機與區域網路的 IP。寫成 declarativeNetRequest 也支援的語法，Chrome 限制每條的大小，太長時整組規則都會失效。
 * 網址先經過 URL 正規化，不必處理其他進位的 IP
 */
export const LOCAL_URL_REGEXES = [
  '(?:0|10|127)(?:\\.\\d+){3}|192\\.168(?:\\.\\d+){2}|172\\.(?:1[6-9]|2\\d|3[01])(?:\\.\\d+){2}|169\\.254(?:\\.\\d+){2}',
  '100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])(?:\\.\\d+){2}',
  // 沒有點的名稱只有區域網路認得
  '[^.:/@\\[\\]]+',
  // 公開的 IPv6 都是 2 或 3 開頭的四位數
  '\\[(?:[^23\\]][^\\]]*|[23][0-9a-f]{0,2}:[^\\]]*)\\]',
].map((host) => `^https?://(?:[^/?#@]*@)?(?:${host})\\.?(?::\\d+)?/`)
const LOCAL_URLS = LOCAL_URL_REGEXES.map((regex) => new RegExp(regex))

export function isLocalUrl(url: URL): boolean {
  const host = url.hostname.replace(/\.$/, '')
  return LOCAL_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`)) || LOCAL_URLS.some((regex) => regex.test(url.href))
}

/** 同一個服務放圖片的其他網域，一律寫出完整的主機名稱 */
const NOTION_HOSTS = ['app.notion.com', 'www.notion.so', 'file.notion.so', 'img.notionusercontent.com']
const IMAGE_HOSTS: Record<string, readonly string[]> = { 'notion.com': NOTION_HOSTS, 'notion.so': NOTION_HOSTS }

/** 可註冊的網域，例如 a.example.co.uk 是 example.co.uk。IP 與區域網路的名稱沒有，直接用主機名稱 */
function siteOf({ hostname }: URL): string {
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname
}

/** 圖片和擷取的網頁是同一個網站時，回傳可以帶登入狀態的網域，否則回空陣列 */
export function loginDomains(image: URL, page: URL | undefined): string[] {
  if (!page) return []
  // 加密的網頁裡沒有加密的圖片，登入狀態會以明文送出
  if (page.protocol === 'https:' && image.protocol === 'http:') return []
  const site = siteOf(page)
  const hosts = IMAGE_HOSTS[site] ?? []
  return siteOf(image) === site || hosts.includes(image.hostname) ? [site, ...hosts] : []
}
