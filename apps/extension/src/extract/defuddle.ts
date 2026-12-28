import type { DefuddleOptions, DefuddleResponse } from 'defuddle/full'
import { containsEditable, isEditable } from './editable'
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

/**
 * Defuddle 在複製頁面之前會先改寫原頁面的圖片，改到編輯器時會觸發自動儲存。
 * 屬性改名只對保留大小寫的解析器有用，在瀏覽器裡沒有作用，直接略過；
 * 以 noscript 的內容替換佔位圖則避開可以編輯的內容。
 *
 * Medium 的專用擷取器會直接刪除原頁面文章裡的介面文字，而且不還原。文章正在編輯時
 * 略過專用擷取器，改用在複製頁面上清理的一般抽取
 */
function keepPageIntact(defuddle: object, document: Document, pageUrl: string): void {
  type Queryable = { querySelectorAll(selector: string): Iterable<Element> }
  type Internals = { _resolveNoscriptImages(body: Queryable): void; _inExtractorPipelineRun: boolean }
  // full 入口外面多包了一層，負責讀頁面的是裡面那個
  const internals = (defuddle as { defuddle: Internals }).defuddle
  // 網址條件與文章的選法和 Defuddle 相同，只看它真的會清理的那一篇
  if (new URL(pageUrl).hostname.includes('medium.com') || pageUrl.includes('.medium.com')) {
    const article = document.querySelector('article.meteredContent') ?? document.querySelector('article')
    internals._inExtractorPipelineRun = article !== null && containsEditable(article)
  }
  const resolveNoscriptImages = internals._resolveNoscriptImages
  Object.assign(internals, {
    _normalizeAttributes() {},
    _resolveNoscriptImages(body: Queryable) {
      resolveNoscriptImages.call(internals, {
        querySelectorAll: (selector) => Array.from(body.querySelectorAll(selector)).filter((el) => !isEditable(el)),
      })
    },
  })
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
  const defuddle = new Defuddle(document, { ...options, fetch: fetchFor(options.url) })
  keepPageIntact(defuddle, document, options.url)
  const result = await defuddle.parseAsync()
  // 不用 markdown: true 一次轉完：清單的嵌入要在還是 HTML 時移除，轉換器與 Defuddle 內部的是同一個
  const toMarkdown = await loadMarkdownConverter()
  return { ...result, content: toMarkdown(withoutCollectionEmbeds(result.content), options.url) }
}
