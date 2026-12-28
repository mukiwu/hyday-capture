/**
 * 把使用者選取的範圍轉成 Markdown，保留連結、粗體、清單、程式碼與圖片。
 *
 * 看不看得見、換行算不算分段，只有原頁面的樣式知道，複製出來的片段沒有樣式，
 * 所以先在原頁面加上標記屬性，複製後立刻還原。不動文字節點，否則使用者的選取範圍會跑掉
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { normalizeExtractedMarkdown } from './contentExtraction'
import { hardenParagraphs } from './hardenParagraphs'
import { loadMarkdownConverter } from './markdownConverter'
import type { Page, Source } from './source'
import { withoutCollectionEmbeds } from './youtubeCollection'

export type ExtractedPageMetadata = Omit<ExtractedContent, 'contentMarkdown'>

const MARK = 'data-hyday-selection'
/** 小於這個寬度的是表情與圖示，存文字說明就好 */
const MAX_ICON_WIDTH = 50
const KEPT_ATTRIBUTES = new Set([
  'href', 'src', 'alt', 'colspan', 'rowspan', 'start', 'controls',
  // 數學式的原始寫法
  'alttext', 'encoding',
])
/** 只選到內部時，要連外層一起帶上，才看得出是清單、表格或強調的文字 */
const WRAPPERS = 'ul, ol, table, thead, tbody, tr, a, strong, b, em, i, code, del, s'
/** 沒有對應的 Markdown，或是使用者看不到的內容 */
const DROPPED = 'script, style, noscript, template, svg, select, object, embed, base, link, meta, .katex-html, .cm-gutters'
/** 程式碼區塊，包含網頁上的 CodeMirror 編輯器 */
const CODE_BLOCK = 'pre, .cm-content'
/** 轉換器會轉成網址或嵌入語法的影片與貼文，其他 iframe 改成連結 */
const EMBED_HOST = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|twitter\.com|x\.com)$/i
const LINE_DISPLAY = /^(block|flex|grid|table-row|list-item)$/
/** 轉換器會移除開頭的一級標題，先放一段文字擋在前面 */
const LEAD = 'HYDAYSELECTIONSTART'

function markFor(el: Element, range: Range, view: Window): string | undefined {
  const { display, visibility, userSelect, whiteSpace } = view.getComputedStyle(el)
  // 收合的區塊內 display 仍是 block，要靠 checkVisibility；display: contents 沒有自己的方框，不算看不見
  if (display === 'none' || (display !== 'contents' && el.checkVisibility?.() === false)) return 'skip'
  // 內層可以重新設為看得見或可選取，所以只略過自己的文字
  if (visibility === 'hidden' || visibility === 'collapse' || userSelect === 'none') return 'mute'
  if (el.tagName === 'IFRAME') return el.getBoundingClientRect().width <= 1 ? 'skip' : undefined
  if (el.tagName === 'IMG') return imageMark(el as HTMLImageElement)
  if (el.tagName === 'OL') return `start:${firstNumber(el as HTMLOListElement, range)}`
  if (el.closest(CODE_BLOCK)) return !el.matches(CODE_BLOCK) && LINE_DISPLAY.test(display) ? 'line' : undefined
  return whiteSpace.startsWith('pre') && !el.closest('code') ? 'pre' : undefined
}

/** 複製之後讀不到實際載入的圖片網址，先記下來 */
function imageMark(img: HTMLImageElement): string {
  const { width, height } = img.getBoundingClientRect()
  if (img.complete && img.naturalWidth > 0 && (width === 0 || height === 0)) return 'skip'
  if (width > 0 && width < MAX_ICON_WIDTH) return 'icon'
  const src = img.currentSrc || img.getAttribute('src') || ''
  // 延遲載入的圖片在載入前是佔位圖
  return `src:${(!src || src.startsWith('data:')) && img.dataset.src ? img.dataset.src : src}`
}

/** 從編號清單中間開始選取時，第一個選到的項目的編號 */
function firstNumber(list: HTMLOListElement, range: Range): number {
  const items = Array.from(list.children).filter((el) => el.tagName === 'LI')
  return (Number(list.getAttribute('start')) || 1) + Math.max(0, items.findIndex((li) => range.intersectsNode(li)))
}

function cloneMarked(range: Range, view: Window): DocumentFragment {
  const root = elementOf(range.commonAncestorContainer)
  const marked: Element[] = []
  // 表單欄位的名稱會蓋掉同名的方法，直接使用原型上的
  const { setAttribute, removeAttribute } = Element.prototype
  try {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const mark = range.intersectsNode(el) && markFor(el, range, view)
      if (!mark) continue
      marked.push(el)
      setAttribute.call(el, MARK, mark)
    }
    return range.cloneContents()
  } finally {
    for (const el of marked) removeAttribute.call(el, MARK)
  }
}

function elementOf(node: Node): Element {
  return (node.nodeType === 1 ? node : node.parentElement) as Element
}

/** 程式語言可能標在外層或內層 */
function languageClass(pre: Element): string {
  const classes = [pre.querySelector('code')?.className ?? '', pre.className]
  return classes.find((name) => /\blang(uage)?-/.test(name)) ?? ''
}

/** 選取範圍完全在清單、表格、程式碼或強調的文字裡面時，補回複製時不會帶到的外層 */
function wrapped(content: DocumentFragment, range: Range, view: Window): Node {
  const start = elementOf(range.commonAncestorContainer)
  const doc = view.document
  const pre = start.closest(CODE_BLOCK)
  if (pre) {
    const code = doc.createElement('code')
    code.className = languageClass(pre)
    code.append(content)
    const block = doc.createElement('pre')
    block.append(code)
    return block
  }
  let node: Node = content
  for (let el: Element | null = start; el; el = el.parentElement) {
    if (el.matches(WRAPPERS)) {
      const outer = el.cloneNode(false) as Element
      if (el.tagName === 'OL') outer.setAttribute('start', String(firstNumber(el as HTMLOListElement, range)))
      outer.append(node)
      node = outer
    } else if (view.getComputedStyle(el).display !== 'inline') break
  }
  return node
}

function webUrl(href: string | null, base: string, protocols = /^https?:$/): string | undefined {
  if (!href || !URL.canParse(href, base)) return undefined
  const url = new URL(href, base)
  return protocols.test(url.protocol) ? url.href : undefined
}

function tidyImage(img: HTMLImageElement, pageUrl: string): void {
  const alt = img.alt.replace(/[[\]<>\s]+/g, ' ').trim()
  const mark = img.getAttribute(MARK) ?? `src:${img.getAttribute('src') ?? ''}`
  if (mark === 'icon') return img.replaceWith(img.alt)
  const src = mark.startsWith('src:') ? mark.slice(4) : ''
  const url = src.startsWith('data:image/') ? src : webUrl(src, pageUrl)
  if (!url) return img.remove()
  img.setAttribute('src', url)
  img.setAttribute('alt', alt)
  const picture = img.closest('picture')
  picture?.replaceWith(img)
}

/** 程式碼區塊裡每行可能是一個區塊元素，沒有換行字元 */
function codeText(node: Node, before = ''): string {
  let text = before
  for (const child of node.childNodes) {
    if (child.nodeType === 3) text += child.textContent ?? ''
    else if (child.nodeName === 'BR') text += '\n'
    else if ((child as Element).getAttribute?.(MARK) !== 'line') text = codeText(child, text)
    else {
      if (text && !text.endsWith('\n')) text += '\n'
      const line = codeText(child, text)
      text = line === text || !line.endsWith('\n') ? `${line}\n` : line
    }
  }
  return text
}

function tidy(doc: Document, pageUrl: string, preserveNewlines: boolean): void {
  for (const el of doc.querySelectorAll(`[${MARK}="skip"], ${DROPPED}`)) el.remove()
  for (const details of doc.querySelectorAll('details:not([open])')) {
    details.replaceChildren(...Array.from(details.children).filter((el) => el.tagName === 'SUMMARY'))
  }
  for (const el of doc.querySelectorAll(`[${MARK}="mute"]`)) {
    if (el.tagName === 'IMG') el.remove()
    else for (const child of Array.from(el.childNodes)) if (child.nodeType === 3) child.remove()
  }
  for (const img of doc.querySelectorAll('img')) tidyImage(img, pageUrl)
  for (const a of doc.querySelectorAll('a')) {
    const url = webUrl(a.getAttribute('href'), pageUrl, /^(https?|mailto):$/)
    // 標題旁只有圖示的錨點沒有內容，轉換時會連同後面的換行一起消失
    if (!a.textContent?.trim() && !a.querySelector('img, video, audio, iframe')) a.remove()
    else if (url) a.setAttribute('href', url)
    else a.replaceWith(...a.childNodes)
  }
  for (const media of doc.querySelectorAll('iframe, video, audio, source')) {
    const url = webUrl(media.getAttribute('src') ?? media.getAttribute('data-src'), pageUrl)
    if (url) media.setAttribute('src', url)
    else media.removeAttribute('src')
    if (media.tagName !== 'IFRAME' || (url && EMBED_HOST.test(new URL(url).hostname))) continue
    const link = doc.createElement('a')
    if (url) link.href = url
    link.textContent = url ?? ''
    media.replaceWith(...(url ? [link] : []))
  }
  for (const block of doc.querySelectorAll(CODE_BLOCK)) {
    const code = doc.createElement('code')
    code.className = languageClass(block)
    code.textContent = codeText(block).replace(/\n$/, '')
    const pre = doc.createElement('pre')
    pre.append(code)
    block.replaceWith(pre)
  }
  const blocks = preserveNewlines ? [doc.body] : doc.querySelectorAll(`[${MARK}="pre"]`)
  for (const text of Array.from(blocks).flatMap((block) => textNodes(block))) {
    const lines = text.data.split(/\n+/)
    if (lines.length > 1 && !text.parentElement?.closest('pre')) {
      text.replaceWith(...lines.flatMap((line, i) => (i ? [doc.createElement('br'), line] : [line])))
    }
  }
  // 有合併儲存格的表格會留成 HTML，轉換器還會把文字裡的標籤還原成真的標籤
  for (const table of doc.querySelectorAll('table:has([colspan], [rowspan])')) {
    for (const text of textNodes(table)) {
      text.data = text.data.replace(/&(?=(amp|lt|gt);)/g, '&#38;').replaceAll('<', '&#60;')
    }
  }
  for (const list of doc.querySelectorAll(`[${MARK}^="start:"]`)) {
    list.setAttribute('start', list.getAttribute(MARK)!.slice('start:'.length))
  }
  // 轉換器會把複雜的表格與影片原樣留成 HTML，只保留內容需要的屬性
  for (const el of doc.body.querySelectorAll('*')) {
    for (const name of el.getAttributeNames()) {
      if (!KEPT_ATTRIBUTES.has(name) && !(name === 'class' && el.tagName === 'CODE')) el.removeAttribute(name)
    }
  }
}

function textNodes(root: Element): Text[] {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  return texts
}

/** 抽取標題與作者時會暫時改動頁面文字，選取範圍會跟著跑掉。記下起訖位置，回傳還原函式 */
export function rememberSelection(selection: Selection | null): () => void {
  if (!selection || selection.isCollapsed) return () => {}
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  return () => {
    // 抽取期間頁面可能自己重畫，原本的位置就不在了
    if (!anchorNode?.isConnected || !focusNode?.isConnected) return
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  }
}

/** 沒有選取任何內容時回 undefined */
export async function selectionMarkdown(
  { document, url }: Page,
  tidySource?: Source['tidySelection'],
): Promise<string | undefined> {
  const view = document.defaultView
  const selection = view?.getSelection()
  if (!view || !selection) return undefined
  const text = selection.toString().trim()
  const range = selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : undefined
  // 輸入框裡的選取沒有對應的頁面範圍，只有文字
  if (!range) return text || undefined

  const root = elementOf(range.commonAncestorContainer)
  const detached = document.implementation.createHTMLDocument()
  detached.body.append(detached.importNode(wrapped(cloneMarked(range, view), range, view), true))
  tidySource?.(detached.body, url)
  tidy(detached, url, markFor(root, range, view) === 'pre')
  hardenParagraphs(detached)

  const toMarkdown = await loadMarkdownConverter()
  const html = withoutCollectionEmbeds(`<p>${LEAD}</p>${detached.body.innerHTML}`)
  const markdown = toMarkdown(html, url).replace(new RegExp(`^${LEAD}\\n*`), '')
  return markdown.trim() ? normalizeExtractedMarkdown(markdown, url) : text || undefined
}

/** 以頁面抽到的 metadata 包住使用者選取的正文，避免選取入口遺失作者等欄位。 */
export function buildSelectionExtractedContent(
  contentMarkdown: string,
  metadata: ExtractedPageMetadata,
): ExtractedContent {
  return { ...metadata, contentMarkdown }
}
