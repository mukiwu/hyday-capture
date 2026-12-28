/**
 * 保留只靠樣式呈現的分段。
 *
 * X、Threads 這類社群貼文把分段寫成文字裡的換行，靠 `white-space: pre-wrap` 顯示。HTML 把這種
 * 換行當成空白，抽取器會正規化成空格，之後就救不回來，所以抽取之前先補成 `<br>`，
 * 抽取後再由 htmlBlocks 拆成段落。
 *
 * 不維護站台名單，靠 computed style 判斷哪裡的換行是真的換行，這是瀏覽器自己的判斷。
 *
 * 會動到頁面，可以編輯的內容除外（見 editable）。畫面看起來相同，回傳的函式會還原每一處改動。
 */
import { isEditable } from './editable'
import { SINGLE_LINE_CONTAINERS } from './htmlBlocks'

/** pre-wrap／pre-line／pre／break-spaces 這幾種，換行才是真的換行 */
export function preservesNewlines(el: Element): boolean {
  return /^(pre|break-spaces)/.test(getComputedStyle(el).whiteSpace)
}

/** 收集所有文字節點。手寫遞迴而不用 TreeWalker 的 filter 物件，少一層 API 相依 */
function collectTextNodes(root: Node, out: Text[]): void {
  for (let child = root.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3) out.push(child as Text)
    else if (child.nodeType === 1) collectTextNodes(child, out)
  }
}

/** 把看得見的換行補成 `<br>`，回傳還原函式。呼叫端務必在抽取結束後（含失敗時）呼叫 */
export function hardenParagraphs(doc: Document = document): () => void {
  const texts: Text[] = []
  collectTextNodes(doc.body, texts)
  // 改動頁面之前先判斷完，邊改邊讀樣式時，每次都要重新計算
  const targets = texts.filter((node) => {
    // 有換行、也有實際內容，才可能是作者按出來的分段
    if (!node.data.includes('\n') || !/\S/.test(node.data)) return false
    const parent = node.parentElement
    return parent !== null && !parent.closest(SINGLE_LINE_CONTAINERS) && preservesNewlines(parent) && !isEditable(parent)
  })

  const undos = targets.map((node) => {
    const original = node.data
    const [first = '', ...rest] = original.split(/\n+/)
    const added = rest.flatMap((line) => [doc.createElement('br'), doc.createTextNode(line)])
    const lines = doc.createDocumentFragment()
    for (const extra of added) lines.appendChild(extra)
    // 原本的文字節點留在原位，頁面自己的程式仍找得到它
    node.data = first
    node.after(lines)
    return () => {
      node.data = original
      for (const extra of added) extra.remove()
    }
  })
  return () => {
    for (const undo of undos) undo()
  }
}
