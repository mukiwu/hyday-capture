/**
 * Facebook 貼文（單篇、動態牆、粉絲專頁、社團）的擷取路徑。
 *
 * 一頁同時有多篇貼文與留言，存錯篇或記錯作者比存不到更糟，所以整頁擷取只接受
 * 確定讀得懂的貼文：一個標頭、時間連結、一段內文。分享貼文與沒有文字的貼文一律不存，
 * 由使用者改用選取內容（2026-12-28 決定）。留言不存
 */
import { hardenParagraphs } from './hardenParagraphs'
import { isEditable } from './editable'
import { externalUrl, tidyControls } from './facebookLinks'
import { parseFacebookVideoUrl } from './facebookVideo'
import { splitLineBreaks } from './htmlBlocks'
import { markdownFrom, parseHtml } from './markdownConverter'
import type { Source } from './source'

/** 含 zh-tw 這類語系子網域，不含 developers 等其他服務 */
const HOST = /^((www|web|m|[a-z]{2}-[a-z]{2})\.)?facebook\.com$/i
/** 文章型或工具型的分區，沒有貼文，照一般網頁擷取 */
const NON_POST_SECTIONS = new Set(['help', 'privacy', 'policies', 'legal', 'business', 'marketplace', 'events'])
const ARTICLE = '[role="article"]'
/** Facebook 的內部標記，可能隨改版消失，讀不到時不存 */
const MESSAGE = '[data-ad-rendering-role="story_message"], [data-ad-preview="message"]'
const AUTHOR = '[data-ad-rendering-role="profile_name"]'
const GROUP_PATH = /^\/groups\/[^/]+\/?$/
const PHOTO_PATH = /\/photos?(\/|$|\.php)/
const GROUP_MEMBER_PATH = /^\/groups\/[^/]+\/user\//
const SEE_MORE = /^(查看更多|顯示更多|展开|See more|もっと見る|더 보기|Ver más|Ver mais|Voir plus|Mehr ansehen|Mehr anzeigen|Altro\.\.\.|Altro|Xem thêm|ดูเพิ่มเติม|Lihat selengkapnya)$/i
/** 展開後的按鈕，原文剛好以省略號結尾時會誤認成收合 */
const SEE_LESS = /^(顯示較少|收合|收起|See less|一部を表示|간단히 보기)$/i
const EXPAND_TIMEOUT_MS = 1_500
/** 原始寬度小於這個值的是頭像與表情 */
const MIN_IMAGE_WIDTH = 200
/** 顯示寬度小於這個值的是頭像或沒有顯示的圖片，即使原圖很大 */
const MIN_DISPLAY_WIDTH = 100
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
  // 活動討論區裡的單篇貼文仍是貼文
  return HOST.test(hostname) && (!NON_POST_SECTIONS.has(pathname.split('/')[1] ?? '') || permalink(url) !== undefined)
}

/**
 * 列出多篇貼文的頁面：首頁、粉絲專頁、社團與搜尋結果。照片、限時動態與讀不出編號的單篇網址
 * 指向特定內容，畫面中央那篇不一定是它，不可以當成動態牆
 */
function isFeed(url: string): boolean {
  const { pathname } = new URL(url)
  const single = /^\/(photo|photo\.php|permalink\.php|story\.php|share|stories|media)(\/|$)|\/(photos|videos)\/[^/]/
  return !single.test(pathname) && !isOldGroupPost(new URL(url))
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
  // 單篇社團貼文的時間連結把貼文編號放在參數裡
  const groupPost = url.searchParams.get(isOldGroupPost(url) ? 'id' : 'multi_permalinks')
  if (GROUP_PATH.test(path) && groupPost && /^\d+$/.test(groupPost)) {
    return { id: groupPost, url: `https://www.facebook.com${path}/posts/${groupPost}` }
  }
  return undefined
}

/** 頁面內嵌資料裡的所有物件 */
function embeddedRecords(document: Document): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = []
  const collect = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return
    if (!Array.isArray(value)) records.push(value as Record<string, unknown>)
    Object.values(value).forEach(collect)
  }
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    try {
      collect(JSON.parse(script.textContent ?? ''))
    } catch {
      // 壞掉的 JSON 跳過，換下一份
    }
  }
  return records
}

/**
 * 網址所指的那篇貼文目前使用的編號。同一篇貼文有數字編號與 pfbid，pfbid 還會更換，所以網址裡的
 * 編號可能和頁面上的不同（2026-12-29 實測）。頁面資料以路由記下這個網址的 storyID，再以同一個
 * storyID 帶出貼文現在的網址；兩者都對得上才算，頁面上其他貼文的 storyID 不同
 */
function postIds(document: Document, page: Permalink): Set<string> {
  const records = embeddedRecords(document)
  const idOf = (url: unknown) =>
    typeof url === 'string' && URL.canParse(url, page.url) ? permalink(new URL(url, page.url).href)?.id : undefined
  const storyIds = new Set(
    records
      .filter(({ url }) => idOf(url) === page.id)
      .map(({ rootView }) => (rootView as { props?: { storyID?: unknown } } | undefined)?.props?.storyID)
      .filter((id) => typeof id === 'string'),
  )
  const current = records.filter(({ id }) => typeof id === 'string' && storyIds.has(id)).map(({ url }) => idOf(url))
  return new Set([page.id, ...current.filter((id) => id !== undefined)])
}

/** 舊式的單篇社團貼文網址，例如 /groups/demo?view=permalink&id=111 */
function isOldGroupPost({ searchParams }: URL): boolean {
  return searchParams.get('view') === 'permalink'
}

function ownedBy(article: Element) {
  return (el: Element) => el.closest(ARTICLE) === article
}

function isAfter(el: Element, reference: Element): boolean {
  return Boolean(reference.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
}

/** 標頭的名稱區塊。分享貼文有兩個，第一個是分享者，第二個是原作者；留言沒有 */
function nameBlocks(article: Element): Element[] {
  return Array.from(article.querySelectorAll(AUTHOR)).filter(ownedBy(article))
}

/** 最外層的內文區塊。分享貼文可能有兩個 */
function messagesIn(article: Element): HTMLElement[] {
  const marked = Array.from(article.querySelectorAll<HTMLElement>(MESSAGE)).filter(ownedBy(article))
  return marked.filter((el) => !marked.some((other) => other !== el && other.contains(el)))
}

/** 留言也是內層的 article，自己的時間連結帶有留言編號 */
function isComment(article: Element): boolean {
  return Array.from(article.querySelectorAll('a[href*="comment_id="]')).some((a) => ownedBy(article)(a) && !a.closest(MESSAGE))
}

/** 是否位於貼文的留言裡，留言可能附上別篇貼文的預覽 */
function isInComment(el: Element, post: Element): boolean {
  if (el === post) return false
  const parent = el.parentElement?.closest(ARTICLE)
  return isComment(el) || (parent ? isInComment(parent, post) : false)
}

/** 分享的原貼文可能和分享者並列，也可能包在內層的 article 裡 */
function isShare(article: Element): boolean {
  return nameBlocks(article).length > 1 || messagesIn(article).length > 1 || hasUnmarkedOriginal(article) ||
    Array.from(article.querySelectorAll(ARTICLE)).some((inner) => inner.querySelector(AUTHOR) && !isInComment(inner, article))
}

/** 還沒載入網址的連結沒有 href、是 `#` 或只有參數，解析後會變成目前網址，不能拿來比對 */
function loadedHref(a: HTMLAnchorElement): string | undefined {
  const raw = a.getAttribute('href')
  return raw && !/^[#?]/.test(raw) ? a.href : undefined
}

function pathOf(a: HTMLAnchorElement | null | undefined): string {
  const href = a && loadedHref(a)
  return href && URL.canParse(href) ? new URL(href).pathname : ''
}

/** 連結指向的貼文、影片或照片，去掉追蹤參數。其他連結回 undefined */
function targetOf(a: HTMLAnchorElement): string | undefined {
  const href = loadedHref(a)
  if (!href || !URL.canParse(href) || !HOST.test(new URL(href).hostname)) return undefined
  return permalink(href)?.url ?? parseFacebookVideoUrl(href)?.url ??
    (PHOTO_PATH.test(new URL(href).pathname) ? withoutTracking(href) : undefined)
}

/** 名稱之後、內文與原作者之前的連結。內文與原作者都沒有時無法判斷標頭到哪裡結束，不猜測 */
function headerLinks(article: Element): HTMLAnchorElement[] {
  const own = ownedBy(article)
  const [name, original] = nameBlocks(article)
  const ends = [original, messagesIn(article)[0]].filter((el) => el !== undefined)
  if (!name || ends.length === 0) return []
  return Array.from(article.querySelectorAll('a')).filter(
    (a) => own(a) && !name.contains(a) && isAfter(a, name) && !ends.some((end) => end.contains(a) || isAfter(a, end)),
  )
}

/**
 * 分享別人的 Reel 時，原作者可能沒有名稱標記，內文卻是他寫的（2026-12-28 實測）。
 * 這時標頭會多出 Reel 連結與原作者的頭像。頭像可能連到個人頁或限時動態，也可能還沒載入網址，
 * 所以只看它是沒有文字的圖片連結。自己寫的貼文，頭像在名稱之前；社團成員的頭像與只有圖示的連結不算
 */
function hasUnmarkedOriginal(article: Element): boolean {
  const links = headerLinks(article)
  const targets = links.map(targetOf).filter((target) => target !== undefined)
  return new Set(targets).size > 1 ||
    links.some((a) => !a.textContent?.trim() && a.querySelector('img, image') && !GROUP_MEMBER_PATH.test(pathOf(a)))
}

/** 貼文自己的時間連結，指向哪一篇只由它決定。沒有網址的連結可能是追蹤這類操作，所以略過 */
function timeLink(article: Element): HTMLAnchorElement | undefined {
  return hasUnmarkedOriginal(article) ? undefined : headerLinks(article).find((a) => targetOf(a) !== undefined)
}

function permalinkOf(article: Element): Permalink | undefined {
  const link = timeLink(article)
  return permalink((link && loadedHref(link)) ?? '')
}

/** 貼文的網址。影片與單張照片的貼文，時間連結可能指向影片或照片 */
function sourceUrl(article: Element): string | undefined {
  const link = timeLink(article)
  return link && targetOf(link)
}

/** 貼文附的影片。內文裡提到的其他影片連結不算 */
function videoIn(article: Element): string | undefined {
  return Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter((a) => ownedBy(article)(a) && !a.closest(MESSAGE))
    .map((a) => parseFacebookVideoUrl(a.href)?.url)
    .find(Boolean)
}

/** 隱藏的元素沒有排版位置；切換頁面後，前一頁可能隱藏但仍留著 */
function isShown(el: Element): boolean {
  return el.getClientRects().length > 0
}

/** 彈出視窗擋住頁面時只在裡面找，內容還沒載入也不退回背景的貼文；後開的在後面，疊在最上層 */
function openModal(document: Document): Element | undefined {
  return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).filter(isShown).pop()
}

/** 最外層的 article 才是貼文，包在裡面的是留言 */
function postsIn(scope: Element): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(ARTICLE)).filter(
    (el) => !el.parentElement?.closest(ARTICLE) && isShown(el),
  )
}

/** 涵蓋畫面中央的那一篇。中央不是貼文時不改存附近的貼文 */
function postAtCenter(posts: HTMLElement[], document: Document): HTMLElement | undefined {
  const center = (document.defaultView?.innerHeight ?? 0) / 2
  return posts.find((post) => {
    const { top, bottom } = post.getBoundingClientRect()
    return top <= center && bottom >= center
  })
}

/** 收合的內文以省略號結尾，後面接展開按鈕，任何介面語言都一樣（2026-12-28 實測） */
function endsCollapsed(message: HTMLElement): boolean {
  return Array.from(message.querySelectorAll('[role="button"]')).some((button) => {
    if (SEE_LESS.test(button.textContent?.trim() ?? '')) return false
    const before = message.ownerDocument.createRange()
    before.setStart(message, 0)
    before.setEndBefore(button)
    return /(…|\.\.\.)\s*$/.test(before.toString())
  })
}

/** 只點內文裡的查看更多；點擊只展開文字，不會送出任何內容。回傳內文是否已完整展開 */
async function expand(article: HTMLElement): Promise<boolean> {
  const collapsed = () =>
    messagesIn(article)
      .flatMap((message) => Array.from(message.querySelectorAll<HTMLElement>('[role="button"]')))
      .filter((button) => SEE_MORE.test(button.textContent?.trim() ?? '') && !isEditable(button))
  // 不認得的語言不點按鈕，由呼叫端註明內容不完整
  if (collapsed().length === 0) return !messagesIn(article).some(endsCollapsed)
  for (const button of collapsed()) button.click()
  const deadline = Date.now() + EXPAND_TIMEOUT_MS
  while (collapsed().length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return collapsed().length === 0
}

/** 整理成可以轉 Markdown 的 HTML：表情圖換回文字、拿掉按鈕、連結去掉轉址 */
function messageHtml(message: HTMLElement, base: string): string {
  const clone = message.cloneNode(true) as HTMLElement
  for (const img of clone.querySelectorAll('img')) img.replaceWith(img.alt)
  tidyControls(clone, base)
  return clone.innerHTML
}

/**
 * 貼文的作者。單篇社團貼文的名稱區塊是社團，作者是它與時間之間的成員連結；
 * 匿名發文沒有成員連結，不把社團名稱當成作者（2026-12-28 實測）
 */
function postAuthor(article: Element): Element | undefined {
  const [block] = nameBlocks(article)
  const name = block?.querySelector('a')
  const isGroup = GROUP_PATH.test(pathOf(name))
  if (!block || !isGroup) return block
  const time = timeLink(article)
  return Array.from(article.querySelectorAll('a')).find(
    (a) =>
      ownedBy(article)(a) &&
      isAfter(a, block) &&
      !block.contains(a) &&
      time !== undefined &&
      isAfter(time, a) &&
      GROUP_MEMBER_PATH.test(pathOf(a)) &&
      a.textContent?.trim(),
  )
}

function nameIn(author: Element | undefined): string | undefined {
  // 沒有個人頁連結的名稱是匿名成員
  return (author?.closest('a') ?? author?.querySelector('a'))?.textContent?.trim() || undefined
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

/** 只留下辨識頁面需要的參數 */
function withoutTracking(pageUrl: string): string {
  const url = new URL(pageUrl)
  for (const key of Array.from(url.searchParams.keys())) {
    if (!/^(id|fbid|story_fbid|v|set|multi_permalinks)$/.test(key)) url.searchParams.delete(key)
  }
  url.hash = ''
  return url.href
}

function profileUrl(author: Element | undefined): string | undefined {
  const link = author?.closest('a') ?? author?.querySelector('a')
  const href = link && loadedHref(link)
  if (!href) return undefined
  if (!URL.canParse(href)) return undefined
  const { pathname, searchParams } = new URL(href)
  const id = pathname === '/profile.php' ? searchParams.get('id') : null
  return `https://www.facebook.com${pathname}${id ? `?id=${id}` : ''}`
}

async function messageMarkdown(message: HTMLElement, pageUrl: string): Promise<string> {
  const restore = hardenParagraphs(message.ownerDocument)
  let html: string
  try {
    html = messageHtml(message, pageUrl)
  } finally {
    restore()
  }
  const detached = parseHtml(html)
  splitLineBreaks(detached)
  return (await markdownFrom(detached, pageUrl)).replace(/^(\s*)#/gm, '$1\\#')
}

/** 點三下選取最後一段時，範圍會跨過後面看不見或不能選取的文字，例如按鈕，它們不會存進筆記 */
function isSelectable(el: Element): boolean {
  const { visibility, userSelect } = getComputedStyle(el)
  return isShown(el) && visibility !== 'hidden' && userSelect !== 'none'
}

/** 選取範圍裡會存進筆記的文字所在的元素 */
function selectedElements(range: Range): Element[] {
  const elements = new Set<Element>()
  const root = range.commonAncestorContainer
  const add = (node: Node) => {
    if (!range.intersectsNode(node)) return
    // 三擊選取的終點常落在下一個元素的開頭，實際沒有選到那裡的文字
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : undefined
    const parent = node.parentElement
    if (parent && isSelectable(parent) && node.textContent?.slice(start, end).trim()) elements.add(parent)
  }
  if (root.nodeType === Node.TEXT_NODE) add(root)
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) add(walker.currentNode)
  return Array.from(elements)
}

function outermostArticle(article: HTMLElement): HTMLElement {
  const parent = article.parentElement?.closest<HTMLElement>(ARTICLE)
  return parent ? outermostArticle(parent) : article
}

/**
 * 選取內容的網址、標題與作者。只有選取的文字確定都是貼文作者寫的，才記作者：
 * 只要選到內文以外的文字（留言、連結預覽、別篇貼文），或貼文是分享貼文，都不記
 */
export async function readSelectedPost(
  range: Range,
  text: string,
  pageUrl: string,
): Promise<Pick<FacebookPost, 'url' | 'title' | 'author'> | undefined> {
  const selected = selectedElements(range)
  const posts = new Set(
    selected.map((el) => {
      const article = el.closest<HTMLElement>(ARTICLE)
      return article && outermostArticle(article)
    }),
  )
  const [post] = posts
  if (posts.size <= 1 && !post) return undefined
  const selectedTitle = titleFrom(text, undefined)
  if (posts.size !== 1 || !post) return { url: withoutTracking(pageUrl), title: selectedTitle }

  const author = postAuthor(post)
  const [message] = messagesIn(post)
  const shared = isShare(post)
  const byAuthor = !shared && message !== undefined && selected.every((el) => message.contains(el))
  const name = byAuthor ? nameIn(author) : undefined
  return {
    // 讀不到貼文網址時記作者的頁面，不記目前網址：那可能是另一篇貼文
    url: sourceUrl(post) ?? profileUrl(author) ?? withoutTracking(pageUrl),
    title: shared || !message ? selectedTitle : titleFrom(await messageMarkdown(message, pageUrl), nameIn(author)),
    ...(name && { author: name }),
  }
}

export async function extractFacebookPost(
  document: Document,
  pageUrl: string,
): Promise<FacebookPost | undefined> {
  const modal = openModal(document)
  // 從社團通知進入時，網址帶著那一篇的編號，但頁面是社團動態牆，往下捲網址也不變
  const isGroupFeed = !modal && GROUP_PATH.test(new URL(pageUrl).pathname) && !isOldGroupPost(new URL(pageUrl))
  const page = isGroupFeed ? undefined : permalink(pageUrl)
  const posts = postsIn(modal ?? Array.from(document.querySelectorAll('[role="main"]')).find(isShown) ?? document.body)
  // 單篇貼文的網址只認那一篇，對不到就不存，避免存成別人的貼文
  const ids = page && postIds(document, page)
  const article = ids
    ? posts.find((post) => ids.has(permalinkOf(post)?.id ?? ''))
    : isFeed(pageUrl)
      ? postAtCenter(posts, document)
      : undefined
  if (!article || isShare(article) || messagesIn(article).length === 0) return undefined
  // 不以附的影片代替貼文網址，那可能是別人的影片
  const source = sourceUrl(article)
  if (!source) return undefined
  // 單篇網址已確定是哪一篇，找不到作者時留空；動態牆要以作者告訴使用者存了哪一篇，找不到就不存
  const name = nameIn(postAuthor(article))
  if (!page && !name) return undefined

  const expanded = await expand(article)
  // 展開時 Facebook 可能換掉整個內文區塊，展開後才讀
  const [message] = messagesIn(article)
  const text = message ? await messageMarkdown(message, pageUrl) : ''
  if (!message || !text) return undefined
  const own = ownedBy(article)
  const attached = (el: Element) => own(el) && isAfter(el, message) && !message.contains(el)

  const images = new Set(
    Array.from(article.querySelectorAll('img'))
      .filter(attached)
      // 還沒捲到的圖片尚未載入，沒有原始尺寸，改看排版寬度
      .filter((img) => {
        const { width } = img.getBoundingClientRect()
        return getComputedStyle(img).visibility !== 'hidden' && width >= MIN_DISPLAY_WIDTH && Math.max(img.naturalWidth, width) >= MIN_IMAGE_WIDTH
      })
      // 外部連結的預覽縮圖與影片封面不是貼文的圖片
      .filter((img) => {
        const link = img.closest('a')
        return !link || !(externalUrl(link.href, pageUrl) ?? parseFacebookVideoUrl(link.href))
      })
      .map((img) => img.currentSrc || img.src),
  )
  const hidden = Array.from(article.querySelectorAll('a *, a'))
    .filter(attached)
    .map((el) => /^\+(\d+)$/.exec(el.textContent?.trim() ?? '')?.[1])
    .find(Boolean)

  const video = videoIn(article)
  const contentMarkdown = [
    text,
    !expanded ? '> 內文沒有完整展開，筆記只包含頁面上顯示的部分' : '',
    video,
    ...Array.from(images, (src) => `![](${src})`),
    images.size > 0 && hidden ? `> 相簿另有 ${hidden} 張圖片未顯示在頁面上，因此沒有存入筆記` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  return {
    url: page?.url ?? source,
    title: titleFrom(text, name),
    ...(name && { author: name }),
    contentMarkdown,
    ...(!page && { notice: `已存入畫面中央的貼文，作者：${name}` }),
  }
}

export const facebookPostSource: Source = {
  matches: ({ url }) => isFacebookPostPage(url),
  async extract({ document, url }) {
    const post = await extractFacebookPost(document, url)
    // 不退回原生抽取：那會把整片動態牆與留言存成筆記
    if (!post) throw new Error('找不到可擷取的 Facebook 貼文，請將貼文捲動到畫面中央，或先選取文字，再以右鍵選單擷取選取內容')
    const { contentMarkdown, ...metadata } = post
    return { contentMarkdown, metadata: { ...metadata, domain: new URL(url).hostname } }
  },
  // 作者與來源以選取位置所在的貼文為準，不是畫面中央那一篇；選取不在貼文內時只記頁面本身
  selectionMetadata: async ({ document, url }, { range, text }) => ({
    url: withoutTracking(url),
    title: document.title,
    ...(range && (await readSelectedPost(range, text, url))),
    domain: new URL(url).hostname,
  }),
  tidySelection: tidyControls,
}
