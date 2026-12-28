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
const KEPT_ATTRIBUTES = new Set(['href', 'src', 'data-src', 'alt', 'title', 'colspan', 'rowspan', 'start', 'controls'])
/** 只選到內部幾列或幾行時，要連外層一起帶上，才看得出是清單、表格或程式碼 */
const WRAPPERS = 'ul, ol, table, thead, tbody, tr'

function markFor(el: Element, view: Window): 'skip' | 'pre' | 'icon' | undefined {
  const style = view.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.userSelect === 'none') return 'skip'
  if (el.tagName === 'IMG') {
    const width = el.getBoundingClientRect().width
    return width > 0 && width < MAX_ICON_WIDTH ? 'icon' : undefined
  }
  return style.whiteSpace.startsWith('pre') && !el.closest('pre, code') ? 'pre' : undefined
}

function cloneMarked(range: Range, view: Window): DocumentFragment {
  const root = elementOf(range.commonAncestorContainer)
  const marked: Element[] = []
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const mark = range.intersectsNode(el) && markFor(el, view)
    if (!mark) continue
    el.setAttribute(MARK, mark)
    marked.push(el)
  }
  try {
    return range.cloneContents()
  } finally {
    for (const el of marked) el.removeAttribute(MARK)
  }
}

function elementOf(node: Node): Element {
  return (node.nodeType === 1 ? node : node.parentElement) as Element
}

/** 選取範圍完全在清單、表格或程式碼裡面時，補回複製時不會帶到的外層 */
function wrapped(content: DocumentFragment, start: Element, doc: Document): Node {
  const pre = start.closest('pre')
  if (pre) {
    const code = doc.createElement('code')
    code.className = pre.querySelector('code')?.className ?? ''
    code.append(content)
    const block = doc.createElement('pre')
    block.append(code)
    return block
  }
  let node: Node = content
  for (let el: Element | null = start; el?.matches(WRAPPERS); el = el.parentElement) {
    const outer = el.cloneNode(false) as Element
    outer.append(node)
    node = outer
  }
  return node
}

function tidy(doc: Document, pageUrl: string, preserveNewlines: boolean): void {
  for (const el of doc.querySelectorAll(`[${MARK}="skip"], script, style, noscript, template`)) el.remove()
  for (const img of doc.querySelectorAll('img')) {
    if (img.getAttribute(MARK) === 'icon') img.replaceWith(img.alt)
    else {
      const src = img.currentSrc || img.getAttribute('src') || ''
      if (src && URL.canParse(src, pageUrl)) img.setAttribute('src', new URL(src, pageUrl).href)
      else img.remove()
    }
  }
  for (const a of doc.querySelectorAll('a')) {
    const href = a.getAttribute('href') ?? ''
    const url = URL.canParse(href, pageUrl) ? new URL(href, pageUrl) : undefined
    if (url && /^(https?|mailto):$/.test(url.protocol)) a.setAttribute('href', url.href)
    else a.replaceWith(...a.childNodes)
  }
  const blocks = preserveNewlines ? [doc.body] : doc.querySelectorAll(`[${MARK}="pre"]`)
  for (const block of blocks) {
    const walker = doc.createTreeWalker(block, 4 /* NodeFilter.SHOW_TEXT */)
    const texts: Text[] = []
    while (walker.nextNode()) texts.push(walker.currentNode as Text)
    for (const text of texts) {
      const lines = text.data.split(/\n+/)
      if (lines.length > 1) text.replaceWith(...lines.flatMap((line, i) => (i ? [doc.createElement('br'), line] : [line])))
    }
  }
  // 轉換器會把複雜的表格與影片原樣留成 HTML，只保留內容需要的屬性
  for (const el of doc.body.querySelectorAll('*')) {
    for (const name of el.getAttributeNames()) {
      if (!KEPT_ATTRIBUTES.has(name) && !(name === 'class' && el.tagName === 'CODE')) el.removeAttribute(name)
    }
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
  detached.body.append(detached.importNode(wrapped(cloneMarked(range, view), root, document), true))
  tidySource?.(detached.body, url)
  tidy(detached, url, markFor(root, view) === 'pre')
  hardenParagraphs(detached)

  const toMarkdown = await loadMarkdownConverter()
  const markdown = toMarkdown(withoutCollectionEmbeds(detached.body.innerHTML), url)
  return markdown.trim() ? normalizeExtractedMarkdown(markdown, url) : text || undefined
}

/** 以頁面抽到的 metadata 包住使用者選取的正文，避免選取入口遺失作者等欄位。 */
export function buildSelectionExtractedContent(
  contentMarkdown: string,
  metadata: ExtractedPageMetadata,
): ExtractedContent {
  return { ...metadata, contentMarkdown }
}
