import type { DefuddleOptions, DefuddleResponse } from 'defuddle/full'
import { loadMarkdownConverter } from './markdownConverter'
import { withoutCollectionEmbeds } from './youtubeCollection'

const X_HOST = /(^|\.)(x|twitter)\.com$/i

/**
 * Defuddle 在 X 頁面抓不到貼文時，會把貼文網址送到第三方的 fxtwitter。
 * PRIVACY.md 承諾不傳送資料到第三方，因此直接拒絕；Defuddle 會改用 X 官方的 oEmbed。
 *
 * Defuddle 以「網址包含 x.com」認 X，dropbox.com 這類網站也會符合，
 * 因此 oEmbed 只在真正的 X 頁面放行。
 */
const fetchFor = (pageUrl: string): typeof fetch => async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, pageUrl)
  if (
    /(^|\.)fxtwitter\.com$/i.test(url.hostname) ||
    (url.hostname === 'publish.twitter.com' && !X_HOST.test(new URL(pageUrl).hostname))
  ) {
    throw new Error('不將頁面網址傳送到第三方服務')
  }
  return fetch(input, init)
}

/** 貼文與引用的貼文，後者是 X 2026 年 11 月改版後的內部標記 */
const X_POST = 'article, [data-slot="embedded-tweet-frame"]'

/**
 * X 貼文不存別人的留言，原作者接續的串文仍會保留。
 *
 * Defuddle 把頁面上第一則當成主要貼文。正在看的是一則回覆時，第一則是別人的貼文，
 * 關閉留言會漏掉正在看的那一則，所以只在對話開頭到這一則都是同一位作者時關閉
 */
function withoutReplies(document: Document, pageUrl: string): boolean {
  const { hostname, pathname } = new URL(pageUrl)
  const [, author, id] = /^\/(\w+)\/status\/(\d+)/.exec(pathname) ?? []
  if (!X_HOST.test(hostname) || !author) return false
  const posts = Array.from(document.querySelectorAll('article')).filter((post) => !post.parentElement?.closest('article'))
  // 引用的貼文也有自己的連結，不能算在外層貼文上
  const linksTo = (post: Element, path: string) =>
    Array.from(post.querySelectorAll(`a[href*="/${path}" i]`)).some((link) => link.closest(X_POST) === post)
  const current = posts.findIndex((post) => linksTo(post, `status/${id}`))
  return current >= 0 && posts.slice(0, current + 1).every((post) => linksTo(post, `${author}/status/`))
}

/**
 * 以 Defuddle 抽取頁面的唯一入口，以動態 import 延後載入。
 *
 * 必須是 `defuddle/full`：markdown 轉換器（內部走 turndown）只打包在 full 入口，
 * core 入口沒有，落地會變成一坨 HTML（2026-07-26 踩過：Substack 與 X 擷取回來的全文是單行 HTML，段落是 <br>）。
 * 轉換需要全域 document.implementation.createHTMLDocument，content script 有。
 *
 * parseAsync 而不是 parse：站台專屬 extractor 的非同步路徑只有這支跑得到
 * （YouTube 的字幕就在那條，同步 parse 抽出來的正文是空的）。沒有非同步
 * extractor 的站，parseAsync 的行為等同 parse，不會多花時間
 */
export async function parseWithDefuddle(
  document: Document,
  options: { url: string } & Pick<DefuddleOptions, 'contentSelector'>,
): Promise<DefuddleResponse> {
  const { default: Defuddle } = await import('defuddle/full')
  const defuddle = new Defuddle(document, {
    ...options,
    fetch: fetchFor(options.url),
    ...(withoutReplies(document, options.url) && { includeReplies: false }),
  })
  const result = await defuddle.parseAsync()
  // 不用 markdown: true 一次轉完：清單的嵌入要在還是 HTML 時移除，轉換器與 Defuddle 內部的是同一個
  const toMarkdown = await loadMarkdownConverter()
  return { ...result, content: toMarkdown(withoutCollectionEmbeds(result.content), options.url) }
}
