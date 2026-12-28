/** 編輯區內設為不可編輯的部分仍屬於使用者的文件，所以往外找 */
const EDITOR = 'textarea, [role="textbox"], [contenteditable]:not([contenteditable="false"])'

/**
 * 是否位於使用者可以編輯的內容裡。擷取時會暫時改動頁面，這些地方一律不能動：
 * 編輯器會把改動當成使用者輸入，有自動儲存的網站會直接寫進文件
 * （2026-12-28 在 react.dev 的範例編輯器重現）
 */
export function isEditable(node: Node): boolean {
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
  if (!el) return false
  return el.ownerDocument.designMode === 'on' || el.closest(EDITOR) !== null || el.isContentEditable
}
