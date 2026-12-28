/**
 * Substack 文章與 Podcast，包含自訂網域。
 *
 * 免費文章沿用一般文章的抽取。付費文章只存付費牆之前看得到的內容並註明，
 * 沒有預覽時改存連結；Podcast 補上音訊頁面連結
 */
import { articleSource } from './articlePage'
import { parseWithDefuddle } from './defuddle'
import { hardenParagraphs } from './hardenParagraphs'
import { loadMarkdownConverter } from './markdownConverter'
import type { Page, Source } from './source'
import { withoutCollectionEmbeds } from './youtubeCollection'

const BODY = '.available-content .body.markup'
const SUBTITLE = 'article .subtitle'
/** 部分刊物自訂了付費牆的樣式，沒有標記，只有登入後閱讀這一篇的連結 */
const PAYWALL = '[data-testid="paywall"], article a[href*="isSignInAttempt=true"][href*="source_post_id="]'
/** 不用播放器判斷：影片形式的 Podcast 沒有音訊播放器，有朗讀功能的一般文章反而有 */
const PODCAST = '.podcast-post'

/** 不帶參數的網址，並編碼會被當成 Markdown 語法的字元；不是網頁位址時回 undefined */
function plainUrl(href: string): string | undefined {
  if (!URL.canParse(href)) return undefined
  const { protocol, origin, pathname } = new URL(href)
  if (!/^https?:$/.test(protocol)) return undefined
  return origin + pathname.replace(/[()[\]!]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** 音訊的獨立播放頁；頁面沒有提供時使用文章本身的網址 */
function audioUrl({ document, url }: Page): string {
  const player = document.querySelector<HTMLMetaElement>('meta[name="twitter:player"]')?.content
  return plainUrl(player ?? '') ?? plainUrl(url) ?? url
}

/** 複製元素，並拿掉頁面上看不見的部分 */
function cloneVisible(el: Element): Element {
  const clone = el.cloneNode(true) as Element
  const copies = clone.querySelectorAll('*')
  const hidden = Array.from(el.querySelectorAll('*')).flatMap((source, i) => {
    const { display, visibility } = getComputedStyle(source)
    return display === 'none' || visibility === 'hidden' ? [copies[i]] : []
  })
  for (const copy of hidden) copy?.remove()
  return clone
}

/**
 * 頁面上看得到的正文。放進只有正文的文件再抽取：付費預覽與 Podcast 的說明常常很短，
 * 直接抽取整頁時會混入頁首、頁尾與留言，也可能改用頁面上隱藏的文字
 */
async function visibleBody({ document, url }: Page): Promise<string> {
  const isolated = document.implementation.createHTMLDocument()
  const article = isolated.createElement('article')
  const restore = hardenParagraphs(document)
  try {
    const body = document.querySelector(BODY)
    if (body) article.append(isolated.importNode(cloneVisible(body), true))
  } finally {
    restore()
  }
  isolated.body.append(article)
  const { content } = await parseWithDefuddle(isolated, { url, contentSelector: 'article' })
  const toMarkdown = await loadMarkdownConverter()
  // 抽取器會移除單獨的標題，正文只有標題時直接轉換
  const markdown = content?.trim() || toMarkdown(withoutCollectionEmbeds(article.innerHTML), url).trim()
  const subtitle = isolated.createElement('h3')
  subtitle.textContent = document.querySelector(SUBTITLE)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  return markdown ? `${toMarkdown(subtitle.outerHTML, url)}\n\n${markdown}`.trim() : ''
}

export const substackSource: Source = {
  matches: ({ document }) => document.querySelector(BODY) !== null,
  async extract(page) {
    const paywalled = page.document.querySelector(PAYWALL) !== null
    const podcast = page.document.querySelector(PODCAST) !== null
    const article = await articleSource.extract(page)
    if (!paywalled && !podcast) return article

    const content = await visibleBody(page)
    const blocks = [content || plainUrl(page.url)]
    if (podcast) blocks.push(`[收聽音訊](${audioUrl(page)})`)
    if (paywalled) {
      blocks.push(content ? '> 這是付費文章，內容只到付費牆為止' : '> 這是付費文章，頁面沒有提供預覽內容')
    }
    return { ...article, contentMarkdown: blocks.filter(Boolean).join('\n\n') }
  },
}
