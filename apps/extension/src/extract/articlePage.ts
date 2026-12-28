import { hardenParagraphs } from './hardenParagraphs'
import { markPostBoundary } from './postBoundary'
import { parseWithBoundaryFallback } from './boundaryFallback'
import { parseWithDefuddle } from './defuddle'
import { clean, type Page, type ParsedPage, type Source } from './source'

/**
 * 原生抽取：Defuddle 讀 live DOM 評分挑正文，適用一般文章型頁面。
 * 站台專屬的路徑抽不到時一律退回這裡。已知正文範圍時可以直接指定
 */
export async function extractArticle({ document, url }: Page, knownBody?: string): Promise<ParsedPage> {
  // 分段流失的一般解：抽取前把「視覺上是分段、結構上不是」的邊界標成文字標記，
  // 轉完 markdown 再換成空行分段。pre-wrap 的真換行一定要在這一步處理，抽取器會把它
  // 正規化成空格、之後救不回來。詳見 hardenParagraphs 與引擎的 paragraphBreaks
  const restoreDom = hardenParagraphs(document)
  // feed 型網站（Threads 這類）的永久連結頁，DOM 裡同時有目標貼文與整片動態消息，
  // 內容評分很容易挑錯。用「指向當前網址的連結」標出目標貼文交給抽取器，見 postBoundary。
  // 邊界是啟發式、會誤判，parseWithBoundaryFallback 保證誤判最壞只退回原生抽取，
  // 不會讓抽得到的頁面變成抽不到，見 boundaryFallback
  const boundary = knownBody ? { selector: knownBody, restore: () => {} } : markPostBoundary(document, url)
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
}

export const articleSource: Source = {
  matches: () => true,
  extract: (page) => extractArticle(page),
}
