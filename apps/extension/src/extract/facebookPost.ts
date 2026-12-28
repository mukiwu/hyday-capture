/**
 * Facebook 貼文（單篇、動態牆、粉絲專頁、社團）的擷取路徑。
 *
 * 一頁同時有多篇貼文與留言，內容評分會把它們混在一起，所以先鎖定一篇貼文，
 * 再只讀它的內文與圖片。定位靠 role 與貼文網址，這兩項是無障礙與分享功能需要的，
 * 比自動產生的 class 穩定。留言不存（2026-12-28 決定）
 */
import { applyParagraphBreaks } from '@hyday-capture/organize-engine'
import { hardenParagraphs } from './hardenParagraphs'
import { parseFacebookVideoUrl } from './facebookVideo'
import { loadMarkdownConverter } from './markdownConverter'

const HOST = /^(www|web|m)\.facebook\.com$|^facebook\.com$/i
/** 文章型或工具型的分區，沒有貼文，照一般網頁擷取 */
const NON_POST_SECTIONS = new Set(['help', 'privacy', 'policies', 'legal', 'business', 'marketplace', 'events'])
const ARTICLE = '[role="article"]'
/** Facebook 的內部標記，可能隨改版消失，讀不到時改用最長的文字區塊 */
const MESSAGE = '[data-ad-rendering-role="story_message"], [data-ad-preview="message"]'
const HEADING = '[data-ad-rendering-role="profile_name"], h2, h3, h4'
const SEE_MORE = /^(查看更多|顯示更多|展开|See more|もっと見る|더 보기)$/i
const EXPAND_TIMEOUT_MS = 1_500
/** 小於這個寬度的是頭像與表情 */
const MIN_IMAGE_WIDTH = 200
const TITLE_MAX = 60

export type FacebookPost = {
  url: string
  title: string
  author?: string
  contentMarkdown: string
  /** 擷取結果要告訴使用者的事，例如從多篇貼文中選了哪一篇 */
  notice?: string
}

export function isFacebookPostPage(url: string): boolean {
  const { hostname, pathname } = new URL(url)
  return HOST.test(hostname) && !NON_POST_SECTIONS.has(pathname.split('/')[1] ?? '')
}

type Permalink = { id: string; url: string }

/** 單篇貼文的網址去掉追蹤參數；不是指向單篇貼文的連結回 undefined */
function permalink(href: string): Permalink | undefined {
  if (!URL.canParse(href)) return undefined
  const url = new URL(href)
  if (!HOST.test(url.hostname)) return undefined
  const path = url.pathname.replace(/\/+$/, '')
  const id = /\/(?:posts|permalink)\/(?:[^/]+\/)?([^/]+)$/.exec(path)?.[1]
  if (id) return { id, url: `https://www.facebook.com${path}` }
  const story = url.searchParams.get('story_fbid')
  const owner = url.searchParams.get('id')
  if (/^\/(permalink|story)\.php$/.test(path) && story && owner) {
    return { id: story, url: `https://www.facebook.com/permalink.php?story_fbid=${story}&id=${owner}` }
  }
  return undefined
}

function ownedBy(article: Element) {
  return (el: Element) => el.closest(ARTICLE) === article
}

/**
 * 貼文或留言自己的時間連結，身分只由它決定：指向哪一篇，以及是不是留言。
 *
 * 它固定在作者名稱之後、內文之前（2026-12-28 實測），所以內文與分享卡片裡指向別篇的連結
 * 不算。還沒載入網址的時間連結是 `#`，解析後會變成目前網址，同樣不算
 */
function timeLink(article: Element): HTMLAnchorElement | undefined {
  const [message] = Array.from(article.querySelectorAll(MESSAGE)).filter(ownedBy(article))
  return Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]')).find(
    (a) =>
      ownedBy(article)(a) &&
      !a.closest(HEADING) &&
      !(message && message.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !message?.contains(a) &&
      !a.getAttribute('href')?.startsWith('#') &&
      permalink(a.href) !== undefined,
  )
}

function permalinkOf(article: Element): Permalink | undefined {
  const link = timeLink(article)
  return link && permalink(link.href)
}

function isComment(article: Element): boolean {
  return timeLink(article)?.href.includes('comment_id=') ?? false
}

/** 貼文附的影片。內文裡提到的其他影片連結不算 */
function videoIn(article: Element): string | undefined {
  return Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter((a) => ownedBy(article)(a) && !a.closest(MESSAGE))
    .map((a) => parseFacebookVideoUrl(a.href)?.url)
    .find(Boolean)
}

/** 最外層的 article 才是貼文，包在裡面的是留言；貼文本體沒有標記時，最外層也可能是留言 */
function postsOnScreen(document: Document): HTMLElement[] {
  // 彈出視窗擋住頁面時只在裡面找，內容還沒載入也不退回背景的貼文；後開的在後面，疊在最上層
  const modal = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).pop()
  const scope = modal ?? document.querySelector('[role="main"]') ?? document.body
  return Array.from(scope.querySelectorAll<HTMLElement>(ARTICLE)).filter(
    (el) => !el.parentElement?.closest(ARTICLE) && el.textContent?.trim() && !isComment(el),
  )
}

function distanceFromCenter(el: Element, center: number): number {
  const { top, bottom } = el.getBoundingClientRect()
  return top <= center && bottom >= center ? 0 : Math.min(Math.abs(top - center), Math.abs(bottom - center))
}

function closestToCenter(posts: HTMLElement[], document: Document): HTMLElement | undefined {
  const center = (document.defaultView?.innerHeight ?? 0) / 2
  return posts.sort((a, b) => distanceFromCenter(a, center) - distanceFromCenter(b, center))[0]
}

function messagesIn(article: HTMLElement): HTMLElement[] {
  const marked = Array.from(article.querySelectorAll<HTMLElement>(MESSAGE)).filter(ownedBy(article))
  const outermost = marked.filter((el) => !marked.some((other) => other !== el && other.contains(el)))
  if (outermost.length > 0) return outermost

  const [longest] = Array.from(article.querySelectorAll<HTMLElement>('[dir="auto"]'))
    .filter(ownedBy(article))
    .filter((el) => !el.closest('a, h2, h3, h4, [role="button"]') && el.textContent?.trim())
    .sort((a, b) => (b.textContent ?? '').length - (a.textContent ?? '').length)
  return longest ? [longest] : []
}

/** 只點內文裡的查看更多；點擊只展開文字，不會送出任何內容。回傳內文是否已完整展開 */
async function expand(article: HTMLElement): Promise<boolean> {
  const collapsed = () =>
    messagesIn(article)
      .flatMap((message) => Array.from(message.querySelectorAll<HTMLElement>('[role="button"]')))
      .filter((button) => SEE_MORE.test(button.textContent?.trim() ?? ''))
  for (const button of collapsed()) button.click()
  const deadline = Date.now() + EXPAND_TIMEOUT_MS
  while (collapsed().length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return collapsed().length === 0
}

/** 外部連結包在 l.facebook.com 或 lm.facebook.com 的轉址裡，還原成原網址；站內連結回 undefined */
function externalUrl(href: string, base: string): string | undefined {
  try {
    const url = new URL(href, base)
    const target = /^lm?\.facebook\.com$/.test(url.hostname) ? new URL(url.searchParams.get('u') ?? '') : url
    if (!/^https?:$/.test(target.protocol) || /(^|\.)facebook\.com$/i.test(target.hostname)) return undefined
    target.searchParams.delete('fbclid')
    return target.href
  } catch {
    return undefined
  }
}

/** 整理成可以轉 Markdown 的 HTML：表情圖換回文字、拿掉按鈕、連結去掉轉址 */
function messageHtml(message: HTMLElement, base: string): string {
  const clone = message.cloneNode(true) as HTMLElement
  for (const button of clone.querySelectorAll('[role="button"]')) button.remove()
  for (const img of clone.querySelectorAll('img')) img.replaceWith(img.alt)
  for (const a of clone.querySelectorAll('a')) {
    const url = externalUrl(a.getAttribute('href') ?? '', base)
    if (url) a.setAttribute('href', url)
    else a.replaceWith(...a.childNodes)
  }
  return clone.innerHTML
}

function authorOf(article: HTMLElement): string | undefined {
  const heading = article.querySelector(HEADING)
  return (heading?.querySelector('a') ?? heading)?.textContent?.trim() || undefined
}

function titleFrom(markdown: string, author: string | undefined): string {
  const firstLine = markdown.split('\n').find((line) => line.trim())
  const plain = firstLine
    ?.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\(?=[^\w\s])/g, '')
    .replace(/[*_]{2}/g, '')
    .trim()
  if (plain) {
    const chars = Array.from(plain)
    return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX).join('') + '…' : plain
  }
  return author ? `${author} 的貼文` : 'Facebook 貼文'
}

async function textOf(article: HTMLElement, pageUrl: string): Promise<string> {
  const toMarkdown = await loadMarkdownConverter()
  const restore = hardenParagraphs(article.ownerDocument)
  let html: string[]
  try {
    html = messagesIn(article).map((message) => messageHtml(message, pageUrl))
  } finally {
    restore()
  }
  return html
    .map((part) => applyParagraphBreaks(toMarkdown(part, pageUrl)).replace(/^(\s*)#/gm, '$1\\#'))
    .filter(Boolean)
    .join('\n\n')
}

/** 選取的文字在哪一篇貼文裡，就用那一篇的網址、標題與作者 */
export async function readSelectedPost(
  selected: Node | null,
  pageUrl: string,
): Promise<Pick<FacebookPost, 'url' | 'title' | 'author'> | undefined> {
  let article = selected?.parentElement?.closest<HTMLElement>(ARTICLE)
  // 選取留言時，往外找到留言所屬的貼文
  for (let outer = article; outer; outer = outer.parentElement?.closest<HTMLElement>(ARTICLE)) article = outer
  if (!article) return undefined
  const author = authorOf(article)
  return {
    url: (permalinkOf(article) ?? permalink(pageUrl))?.url ?? pageUrl,
    title: titleFrom(await textOf(article, pageUrl), author),
    ...(author && { author }),
  }
}

export async function extractFacebookPost(
  document: Document,
  pageUrl: string,
): Promise<FacebookPost | undefined> {
  const page = permalink(pageUrl)
  const posts = postsOnScreen(document)
  // 單篇貼文的網址只認那一篇，對不到就不存，避免存成別人的貼文
  const article = page
    ? posts.find((post) => permalinkOf(post)?.id === page.id)
    : closestToCenter(posts, document)
  if (!article) return undefined
  const own = ownedBy(article)

  const expanded = await expand(article)
  const text = await textOf(article, pageUrl)

  const images = new Set(
    Array.from(article.querySelectorAll('img'))
      // 還沒捲到的圖片尚未載入，沒有原始尺寸，改看排版寬度
      .filter((img) => own(img) && Math.max(img.naturalWidth, img.width) >= MIN_IMAGE_WIDTH)
      .map((img) => img.currentSrc || img.src),
  )
  const hidden = Array.from(article.querySelectorAll('a *, a'))
    .filter((el) => own(el) && !el.closest(MESSAGE))
    .map((el) => /^\+(\d+)$/.exec(el.textContent?.trim() ?? '')?.[1])
    .find(Boolean)

  const video = videoIn(article)
  const contentMarkdown = [
    text,
    text && !expanded ? '> 內文沒有完整展開，筆記只包含頁面上顯示的部分' : '',
    video,
    ...Array.from(images, (src) => `![](${src})`),
    images.size > 0 && hidden ? `> 相簿另有 ${hidden} 張圖片未顯示在頁面上，因此沒有存入筆記` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  if (!contentMarkdown) return undefined

  const author = authorOf(article)
  return {
    url: (page ?? permalinkOf(article))?.url ?? video ?? pageUrl,
    title: titleFrom(text, author),
    ...(author && { author }),
    contentMarkdown,
    ...(!page && { notice: `已存入${posts.length > 1 ? '畫面中央的' : ''}貼文${author ? `，作者：${author}` : ''}` }),
  }
}
