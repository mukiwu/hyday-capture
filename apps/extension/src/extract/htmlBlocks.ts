/** 在 HTML 裡把一段內容拆成獨立段落。在轉成 Markdown 之前處理，轉完之後就不必再插入換行 */

/** 這些容器裡的內容只能寫成一行，拆開會破壞表格、標題、清單、連結與程式碼 */
export const SINGLE_LINE_CONTAINERS =
  'td, th, caption, li, h1, h2, h3, h4, h5, h6, a, pre, code, sup, sub, math, svg, video, audio, summary, dt'
const MEDIA = 'img, video, audio, iframe, embed, object, svg, math'
const BLOCKS =
  'p, div, section, article, main, aside, header, footer, nav, blockquote, figure, figcaption, address, center, ' +
  'form, fieldset, details, dl, dd, ul, ol, table, pre, hr, h1, h2, h3, h4, h5, h6, body'

/** 節點所在的區塊，以及它在區塊裡最外層的祖先 */
function positionOf(node: Element): { block: Element; top: Element } {
  let top = node
  while (top.parentElement && !isBlock(top.parentElement)) top = top.parentElement
  return { block: top.parentElement ?? top, top }
}

/** 每個換行都會往外檢查，記住結果才不會重複掃描。新的段落只放進已經是區塊的元素，所以結果不會改變 */
const containsBlock = new WeakMap<Element, boolean>()

/** 舊網頁與 Google 文件會用 font、b 包住整篇文章，裡面有區塊時同樣當成區塊，否則順序會錯亂 */
function isBlock(node: Node): boolean {
  if (node.nodeType !== 1) return false
  const el = node as Element
  if (el.matches(BLOCKS)) return true
  let contains = containsBlock.get(el)
  if (contains === undefined) containsBlock.set(el, (contains = el.querySelector(BLOCKS) !== null))
  return contains
}

/** 同一層裡排在前面、還沒遇到其他區塊的節點 */
function inlineBefore(node: Node): Node[] {
  const nodes: Node[] = []
  for (let previous = node.previousSibling; previous && !isBlock(previous); previous = previous.previousSibling) {
    nodes.unshift(previous)
  }
  return nodes
}

function hasContent(el: Element): boolean {
  return Boolean(el.textContent?.trim()) || el.querySelector(MEDIA) !== null
}

/** 把同一行裡排在節點前面的內容移到自己的段落，粗體這類跨越節點的格式會各保留一份。沒有內容時回 undefined */
function splitBefore(node: Element): Element | undefined {
  const { block, top } = positionOf(node)
  let moved: Node[] = []
  for (let current = node; ; current = current.parentElement!) {
    moved.unshift(...inlineBefore(current))
    if (current === top) break
    const copy = current.parentElement!.cloneNode(false) as Element
    copy.append(...moved)
    moved = hasContent(copy) ? [copy] : []
  }
  const paragraph = node.ownerDocument.createElement('p')
  paragraph.append(...moved)
  if (!hasContent(paragraph)) return undefined
  insertBlock(paragraph, block, top)
  return paragraph
}

/** 段落裡不能再放段落，要放在它前面 */
function insertBlock(paragraph: Element, block: Element, top: Element): void {
  if (block.tagName === 'P') block.before(paragraph)
  else top.before(paragraph)
}

/** 讓元素自成一個段落 */
export function isolate(el: Element): void {
  splitBefore(el)
  const { block, top } = positionOf(el)
  const paragraph = el.ownerDocument.createElement('p')
  insertBlock(paragraph, block, top)
  paragraph.append(el)
}

/**
 * 原文作者按 Enter 的意圖就是分段，`<br>` 只是那個平台的實作方式，所以都拆成段落（2026-07-26 決定）。
 * 段落開頭的 - 與編號是作者自己打的清單，轉換器會跳脫一般段落開頭的這些符號，因此改成真正的清單
 */
export function splitLineBreaks(page: Document): void {
  const breaks = Array.from(page.querySelectorAll('br')).filter((br) => !br.closest(SINGLE_LINE_CONTAINERS))
  const ends: Element[] = []
  const seen = new Set<Node>()
  for (const br of breaks) {
    // 最後一個 br 之後的內容也要成為段落，先在行尾補一個
    const { block, top } = positionOf(br)
    if (seen.has(top)) continue
    let last: Node = top
    seen.add(last)
    while (last.nextSibling && !isBlock(last.nextSibling)) seen.add((last = last.nextSibling))
    const end = page.createElement('br')
    if (last === top) top.after(end)
    else block.insertBefore(end, last.nextSibling)
    ends.push(end)
  }
  for (const br of [...breaks, ...ends]) {
    const line = splitBefore(br)
    if (line) asList(line)
    br.remove()
  }
}

function asList(paragraph: Element): void {
  const first = paragraph.ownerDocument.createTreeWalker(paragraph, 4 /* NodeFilter.SHOW_TEXT */).nextNode() as Text | null
  const marker = /^\s*(?:[-*+]|(\d{1,3})\.)\s+/.exec(first?.data ?? '')
  // 程式碼開頭的符號是內容，不是清單
  if (!first || !marker || first.parentElement?.closest('code')) return
  // 圖片後面的符號是圖說，只有符號的一行是分隔線或單獨的編號；程式碼裡的符號算內容
  const media = paragraph.querySelector(`${MEDIA}, code`)
  if (media ? media.compareDocumentPosition(first) & 4 /* FOLLOWING */ : !/[^\s\-*+]/.test(paragraph.textContent!.replace(marker[0], ''))) return
  first.data = first.data.slice(marker[0].length)
  const list = paragraph.ownerDocument.createElement(marker[1] ? 'ol' : 'ul')
  if (marker[1]) list.setAttribute('start', marker[1])
  const item = paragraph.ownerDocument.createElement('li')
  item.append(...paragraph.childNodes)
  list.append(item)
  paragraph.replaceWith(list)
}
