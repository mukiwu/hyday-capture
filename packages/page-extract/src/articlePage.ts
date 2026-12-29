import { hardenParagraphs } from './hardenParagraphs'
import { markPostBoundary } from './postBoundary'
import { parseWithBoundaryFallback } from './boundaryFallback'
import { parseWithDefuddle } from './defuddle'
import { clean, type Source } from './source'

/**
 * 原生抽取：Defuddle 讀 live DOM 評分挑正文，適用一般文章型頁面。
 * 站台專屬的路徑抽不到時一律退回這裡。
 */
export const articleSource: Source = {
  matches: () => true,
  async extract({ document, url }) {
    // pre-wrap 的換行一定要在抽取之前處理，之後救不回來，見 hardenParagraphs
    const restoreDom = hardenParagraphs(document)
    // feed 型網站（Threads 這類）的永久連結頁，DOM 裡同時有目標貼文與整片動態消息，
    // 內容評分很容易挑錯。用「指向當前網址的連結」標出目標貼文交給抽取器，見 postBoundary。
    // 邊界是啟發式、會誤判，parseWithBoundaryFallback 保證誤判最壞只退回原生抽取，
    // 不會讓抽得到的頁面變成抽不到，見 boundaryFallback
    const boundary = markPostBoundary(document, url)
    let result: Awaited<ReturnType<typeof parseWithDefuddle>>
    try {
      result = await parseWithBoundaryFallback(boundary.selector, (contentSelector) =>
        parseWithDefuddle(document, { url, contentSelector }),
      )
    } finally {
      boundary.restore()
      restoreDom()
    }
    return {
      contentMarkdown: result.content ?? '',
      metadata: {
        url,
        domain: clean(result.domain) ?? new URL(url).hostname,
        title: clean(result.title) ?? clean(document.title) ?? url,
        author: clean(result.author),
        published: clean(result.published),
        description: clean(result.description),
        image: clean(result.image),
      },
    }
  },
}
