/**
 * Substack 文章與 Podcast，包含自訂網域。
 *
 * 一般文章的抽取結果已經正確，這裡只補三件事：付費文章註明內容到哪裡為止、
 * 預覽很短時不混入頁首與頁尾、Podcast 補上音訊頁面連結。只存使用者看得到的內容
 */
import { extractArticle } from './articlePage'
import type { Page, Source } from './source'

const BODY = '.available-content .body.markup'
const PAYWALL = '[data-testid="paywall"]'
/** Defuddle 抽出的內文少於約 200 個英文字時，會放寬條件重抽，頁首與頁尾因此混入 */
const SHORT_PREVIEW = 1_200
const PLAYER = 'audio[data-testid="audio-element"]'

/** 音訊的獨立播放頁；頁面沒有提供時使用文章本身的網址 */
function audioUrl({ document, url }: Page): string {
  const player = document.querySelector<HTMLMetaElement>('meta[name="twitter:player"]')?.content
  if (!player || !URL.canParse(player)) return url
  const { origin, pathname } = new URL(player)
  return origin + pathname
}

export const substackSource: Source = {
  matches: ({ document }) => document.querySelector(BODY) !== null,
  async extract(page) {
    const body = page.document.querySelector(BODY)
    const paywalled = page.document.querySelector(PAYWALL) !== null
    const previewLength = body?.textContent?.trim().length ?? 0
    const hasPreview = previewLength > 0 || Boolean(body?.querySelector('img'))

    const onlyBody = paywalled && hasPreview && previewLength < SHORT_PREVIEW
    const article = await extractArticle(page, onlyBody ? BODY : undefined)
    const blocks = [paywalled && !hasPreview ? page.url : article.contentMarkdown.trim()]
    if (page.document.querySelector(PLAYER)) blocks.push(`[收聽音訊](${audioUrl(page)})`)
    if (paywalled) {
      blocks.push(
        hasPreview ? '> 這是付費文章，內容只到付費牆為止' : '> 這是付費文章，頁面沒有提供預覽內容',
      )
    }
    return { ...article, contentMarkdown: blocks.filter(Boolean).join('\n\n') }
  },
}
