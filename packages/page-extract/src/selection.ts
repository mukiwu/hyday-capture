/**
 * 把使用者選取的範圍轉成 Markdown，保留連結、粗體、清單、程式碼與圖片。
 *
 * 看不看得見、換行算不算分段，只有原頁面的樣式知道，複製出來的片段沒有樣式，
 * 所以邊複製邊把這些資訊記在複本上
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { normalizeExtractedMarkdown } from './contentExtraction'
import { preservesNewlines } from './hardenParagraphs'
import { splitLineBreaks } from './htmlBlocks'
import { markdownFrom } from './markdownConverter'
import type { Page, Source } from './source'

export type ExtractedPageMetadata = Omit<ExtractedContent, 'contentMarkdown'>

const MARK = 'data-hyday-selection'
/** 小於這個寬度的是表情與圖示，存文字說明就好 */
const MAX_ICON_WIDTH = 50
const KEPT_ATTRIBUTES = new Set([
  'alt', 'colspan', 'rowspan', 'start', 'controls',
  // 數學式的原始寫法
  'alttext', 'encoding', 'display',
])
/** 網址只留在前面檢查過協定的元素上，轉換器會處理任何元素的 src */
const CHECKED_URLS = 'a[href], img[src], source[src], iframe[src], video[src], audio[src]'
/** 只選到內部時，要連外層一起帶上，才看得出是清單、表格或強調的文字 */
const WRAPPERS = 'ul, ol, table, thead, tbody, tr, a, strong, b, em, i, code, del, s'
/** 沒有對應的 Markdown，或是使用者看不到的內容 */
const DROPPED =
  'script, style, title, noscript, template, svg, select, textarea, object, embed, base, link, meta, ' +
  'xmp, noembed, noframes, plaintext, mglyph, malignmark, .cm-gutters'
/** 數學式：看得見的排版與給輔助工具讀的原始寫法放在一起，兩者要一起選到 */
const FORMULA = '.katex, mjx-container'
/** 轉換器當成區塊的元素，其他元素都當成行內 */
const CONVERTER_BLOCKS =
  'address, article, aside, blockquote, center, dd, div, dl, dt, fieldset, figcaption, figure, footer, form, ' +
  'h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, section, table, tbody, td, tfoot, th, thead, tr, ul'
/** 程式碼區塊，包含網頁上的 CodeMirror 編輯器 */
const CODE_BLOCK = 'pre, .cm-content'
/** 轉換器會轉成網址或嵌入語法的影片與貼文，其他 iframe 改成連結 */
const EMBED_HOST = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|twitter\.com|x\.com)$/i
const LINE_DISPLAY = /^(block|flex|grid|table-row|list-item)$/
/** 轉換器會移除開頭的一級標題，先放一段文字擋在前面 */
const LEAD = 'HYDAYSELECTIONSTART'

function markFor(el: Element, range: Range, view: Window): string | undefined {
  // 數學式的原始寫法一定不顯示、也不能選取，但要靠它轉成公式
  if (el.closest('math')) return undefined
  // 影片的來源網址本來就不顯示，看影片本身是否看得見
  if (el.tagName === 'SOURCE') return undefined
  const { display, visibility, userSelect, contentVisibility } = view.getComputedStyle(el)
  // 收合的區塊內 display 仍是 block，要靠 checkVisibility；display: contents 沒有自己的方框，不算看不見
  if (display === 'none' || contentVisibility === 'hidden' || (display !== 'contents' && el.checkVisibility?.() === false)) return 'skip'
  // 內層可以重新設為看得見或可選取，所以只略過自己的文字
  if (visibility === 'hidden' || visibility === 'collapse' || userSelect === 'none') return 'mute'
  if (el.tagName === 'IFRAME') return el.getBoundingClientRect().width <= 1 ? 'skip' : undefined
  if (el.tagName === 'IMG') return imageMark(el as HTMLImageElement)
  if (el.tagName === 'OL') return `start:${firstNumber(el as HTMLOListElement, range)}`
  if (el.closest(CODE_BLOCK)) return !el.matches(CODE_BLOCK) && LINE_DISPLAY.test(display) ? 'line' : undefined
  return preservesNewlines(el) && !el.closest('code') ? 'pre' : undefined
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
  return Number(list.getAttribute('start') ?? 1) + Math.max(0, items.findIndex((li) => range.intersectsNode(li)))
}

/**
 * 複製選取的部分，同時在複本上標記原頁面才知道的事。完全不動原頁面：
 * 編輯器會把任何變動當成使用者輸入
 */
function copySelected(range: Range, view: Window, doc: Document): DocumentFragment {
  const copy = (node: Node): Node | undefined => {
    if (!range.intersectsNode(node)) return undefined
    if (node.nodeType === 3) {
      if (isBetweenGridLines(node as Text, view)) return undefined
      const start = node === range.startContainer ? range.startOffset : 0
      const end = node === range.endContainer ? range.endOffset : undefined
      return doc.createTextNode((node as Text).data.slice(start, end))
    }
    if (node.nodeType !== 1) return undefined
    const el = doc.importNode(node, false) as Element
    const mark = markFor(node as Element, range, view)
    if (mark) el.setAttribute(MARK, mark)
    if (mark !== 'skip') el.append(...copyChildren(node))
    return el
  }
  const copyChildren = (node: Node) => Array.from(node.childNodes, copy).filter((child) => child !== undefined)

  const content = doc.createDocumentFragment()
  content.append(...copyChildren(elementOf(range.commonAncestorContainer)))
  return content
}

/** 每行是 grid 或 flex 項目的程式碼，行與行之間的換行字元不會顯示 */
function isBetweenGridLines(text: Text, view: Window): boolean {
  const parent = text.parentElement
  if (!parent || text.data.trim() || !parent.closest(CODE_BLOCK)) return false
  return /grid|flex/.test(view.getComputedStyle(parent).display)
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
function wrapped(content: DocumentFragment, range: Range, view: Window, doc: Document): Node {
  const start = elementOf(range.commonAncestorContainer)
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
      const outer = doc.importNode(el, false) as Element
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
  const url = /^data:image\/[\w.+-]+;base64,[\w+/=]+$/.test(src) ? src : webUrl(src, pageUrl)
  if (!url) return img.remove()
  img.setAttribute('src', url)
  img.setAttribute('alt', alt)
  const picture = img.closest('picture')
  picture?.replaceWith(img)
}

function isCodeLine(el: Element): boolean {
  return el.getAttribute?.(MARK) === 'line' || Boolean(el.matches?.('.cm-line'))
}

/** 名次、年份這類一般資料也是數字，所以要有行號的標示才算 */
function isLineNumber(cell: Element): boolean {
  const names = [cell, cell.firstElementChild].map((el) => el?.getAttribute('class') ?? '').join(' ')
  // Hugo 每一欄各放一個 pre，沒有固定的類別名稱
  const onlyPre = cell.children.length === 1 && cell.firstElementChild?.tagName === 'PRE'
  return onlyPre || cell.hasAttribute('data-line-number') || /gutter|blob-num|line-?(no|num)|hljs-ln/i.test(names)
}

/** 以表格排版行號的程式碼，例如 GitHub Gist 與 Hexo 部落格。不是的話回 undefined */
function codeTableText(table: Element): string | undefined {
  const rows = Array.from(table.querySelectorAll('tr'), (row) => Array.from(row.children))
  const isCode = (cell: Element | undefined) =>
    cell?.getAttribute(MARK) === 'pre' || (cell?.children.length === 1 && cell.firstElementChild?.tagName === 'PRE')
  const numbered = rows.some((cells) => cells.slice(0, -1).some(isLineNumber))
  const onlyCode = rows.every(
    (cells) => isCode(cells.at(-1)) && cells.slice(0, -1).every((cell) => /^[\d\s]*$/.test(cell.textContent ?? '')),
  )
  if (!numbered || !onlyCode) return undefined
  return rows.map((cells) => codeText(cells.at(-1)!).replace(/\n$/, '')).join('\n')
}

/** 程式碼區塊裡每行可能是一個區塊元素，沒有換行字元 */
function codeText(node: Node, before = ''): string {
  let text = before
  for (const child of node.childNodes) {
    if (child.nodeType === 3) text += child.textContent ?? ''
    else if (child.nodeName === 'BR') text += '\n'
    else if (!isCodeLine(child as Element)) text = codeText(child, text)
    else {
      if (text && !text.endsWith('\n')) text += '\n'
      const line = codeText(child, text)
      text = line === text || !line.endsWith('\n') ? `${line}\n` : line
    }
  }
  return text
}

/** 轉換器會修剪行內元素的頭尾，程式碼區塊在裡面時，開頭的記號會接在文字後面，區塊就會提早結束 */
function unwrapInline(pre: Element): void {
  for (let el = pre.parentElement; el && el.tagName !== 'BODY'; ) {
    const parent = el.parentElement
    if (!el.matches(CONVERTER_BLOCKS)) el.replaceWith(...el.childNodes)
    el = parent
  }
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
  // iframe 裡的文字輸出成 HTML 時不跳脫，轉換器再解析時會變成真的標籤
  for (const frame of doc.querySelectorAll('iframe')) frame.replaceChildren()
  for (const img of doc.querySelectorAll('img')) tidyImage(img, pageUrl)
  for (const a of doc.querySelectorAll('a')) {
    const url = webUrl(a.getAttribute('href'), pageUrl, /^(https?|mailto):$/)
    // 標題旁只有圖示的錨點沒有內容，轉換時會連同後面的換行一起消失
    if (!a.textContent?.trim() && !a.querySelector('img, video, audio, iframe')) a.remove()
    else if (url) a.setAttribute('href', url)
    else a.replaceWith(...a.childNodes)
  }
  // 標題只能有一行
  for (const br of doc.querySelectorAll(':is(h1, h2, h3, h4, h5, h6) br')) if (!br.closest('pre')) br.replaceWith(' ')
  for (const formula of doc.querySelectorAll('.katex-html')) {
    if (formula.parentElement?.querySelector('.katex-mathml')) formula.remove()
  }
  // 公式會原樣寫進筆記，不讓裡面的文字變成標籤
  for (const math of doc.querySelectorAll('math')) {
    // mtext 由轉換器自己跳脫
    for (const el of math.querySelectorAll('annotation, mi, mn, mo')) el.textContent = safeTex(el.textContent ?? '')
    const alttext = math.getAttribute('alttext')
    if (alttext) math.setAttribute('alttext', safeTex(alttext))
  }
  // 先處理 source，影片才知道還有沒有可用的來源
  for (const media of [...doc.querySelectorAll('source'), ...doc.querySelectorAll('iframe, video, audio')]) {
    const url = webUrl(media.getAttribute('src') ?? media.getAttribute('data-src'), pageUrl)
    if (url) media.setAttribute('src', url)
    else media.removeAttribute('src')
    // 公式裡的元素 tagName 是小寫
    if (/^(video|audio|source)$/.test(media.localName) && !url && !media.querySelector('source')) media.remove()
    if (media.localName !== 'iframe' || (url && EMBED_HOST.test(new URL(url).hostname))) continue
    const link = doc.createElement('a')
    if (url) link.href = url
    link.textContent = url ?? ''
    media.replaceWith(...(url ? [link] : []))
  }
  for (const table of doc.querySelectorAll('table')) {
    const text = codeTableText(table)
    if (text === undefined) continue
    const pre = doc.createElement('pre')
    pre.textContent = text
    table.replaceWith(pre)
  }
  for (const block of doc.querySelectorAll(CODE_BLOCK)) {
    const code = doc.createElement('code')
    code.className = languageClass(block)
    code.textContent = codeText(block).replace(/\n$/, '')
    const pre = doc.createElement('pre')
    pre.append(code)
    block.replaceWith(pre)
    unwrapInline(pre)
  }
  const blocks = preserveNewlines ? [doc.body] : doc.querySelectorAll(`[${MARK}="pre"]`)
  for (const text of Array.from(blocks).flatMap((block) => textNodes(block))) {
    const lines = text.data.split(/\n+/)
    if (lines.length > 1 && !text.parentElement?.closest('pre')) {
      text.replaceWith(...lines.flatMap((line, i) => (i ? [doc.createElement('br'), line] : [line])))
    }
  }
  for (const list of doc.querySelectorAll(`[${MARK}^="start:"]`)) {
    list.setAttribute('start', list.getAttribute(MARK)!.slice('start:'.length))
  }
  // 轉換器會把複雜的表格與影片原樣留成 HTML，只保留內容需要的屬性
  for (const el of doc.body.querySelectorAll('*')) {
    for (const name of el.getAttributeNames()) {
      // 其他 class 會讓轉換器把程式碼當成公式
      const language = name === 'class' && el.tagName === 'CODE' ? el.className.match(/\blang(uage)?-\S+/)?.[0] : undefined
      if (language) el.className = language
      else if (!KEPT_ATTRIBUTES.has(name) && !(/^(href|src)$/.test(name) && el.matches(CHECKED_URLS))) el.removeAttribute(name)
    }
  }
}

/** 公式可能提早結束，後面的文字就會當成 Markdown。拆開標籤與連結語法，空白不影響公式的顯示 */
function safeTex(tex: string): string {
  return tex.replace(/<(?=[a-z/!?])/gi, '< ').replace(/\](?=[([:])/g, '] ')
}

function textNodes(root: Element): Text[] {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  return texts
}

function nodeLength(node: Node): number {
  return node.nodeType === 3 ? (node as Text).length : node.childNodes.length
}

/** 抽取標題與作者時會暫時改動頁面文字，選取範圍會跟著跑掉。記下起訖位置，回傳還原函式 */
export function rememberSelection(selection: Selection | null): () => void {
  if (!selection || selection.isCollapsed) return () => {}
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  return () => {
    // 抽取期間頁面可能自己重畫，原本的位置就不在了
    if (!anchorNode?.isConnected || !focusNode?.isConnected) return
    if (anchorOffset > nodeLength(anchorNode) || focusOffset > nodeLength(focusNode)) return
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  }
}

/** 從數學式中間開始或結束選取時，擴大到整條公式；不影響使用者的選取範圍 */
function wholeFormulas(selected: Range): Range {
  const range = selected.cloneRange()
  const first = elementOf(range.startContainer).closest(FORMULA)
  const last = elementOf(range.endContainer).closest(FORMULA)
  if (first) range.setStartBefore(first)
  if (last) range.setEndAfter(last)
  return range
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
  const range = selection.rangeCount > 0 && !selection.isCollapsed ? wholeFormulas(selection.getRangeAt(0)) : undefined
  // 輸入框裡的選取沒有對應的頁面範圍，只有文字
  if (!range) return text || undefined

  const root = elementOf(range.commonAncestorContainer)
  const detached = document.implementation.createHTMLDocument()
  detached.body.append(wrapped(copySelected(range, view, detached), range, view, detached))
  // 轉換器會重新解析一次 HTML。先解析再清理，兩邊看到的元素才會相同
  detached.body.innerHTML = detached.body.innerHTML
  tidySource?.(detached.body, document.baseURI)
  // 相對網址以頁面的 base 為準，不一定是頁面自己的網址
  tidy(detached, document.baseURI, markFor(root, range, view) === 'pre')
  splitLineBreaks(detached)

  const lead = detached.createElement('p')
  lead.textContent = LEAD
  detached.body.prepend(lead)
  const markdown = (await markdownFrom(detached, url)).replace(new RegExp(`^${LEAD}\\n*`), '')
  if (markdown) return normalizeExtractedMarkdown(markdown)
  // 只選到圖表裡的文字時沒有可轉換的內容。文字同樣經過轉換器，不讓它變成標籤
  detached.body.replaceChildren(
    ...text.split(/\n+/).map((line) => Object.assign(detached.createElement('p'), { textContent: line })),
  )
  return (await markdownFrom(detached, url)) || undefined
}

/** 以頁面抽到的 metadata 包住使用者選取的正文，避免選取入口遺失作者等欄位。 */
export function buildSelectionExtractedContent(
  contentMarkdown: string,
  metadata: ExtractedPageMetadata,
): ExtractedContent {
  return { ...metadata, contentMarkdown }
}
