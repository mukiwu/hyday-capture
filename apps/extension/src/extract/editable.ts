/** 編輯區內設為不可編輯的部分仍屬於使用者的文件，所以往外找 */
const EDITOR =
  'textarea, [contenteditable]:not([contenteditable="false"]), ' +
  '[role="textbox"]:not([contenteditable="false"], [aria-readonly="true"])'

/**
 * 是否位於使用者可以編輯的內容裡。擷取時會暫時改動頁面，這些地方一律不能動：
 * 編輯器會把改動當成使用者輸入，有自動儲存的網站會直接寫進文件
 * （2026-12-28 在 react.dev 的範例編輯器重現）
 */
export function isEditable(node: Node): boolean {
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
  if (!el) return false
  if (el.ownerDocument.designMode === 'on' || el.closest(EDITOR) !== null || el.isContentEditable) return true
  // 只用 CSS 設為可編輯的元素，沒有屬性可以辨認
  return getComputedStyle(el).getPropertyValue('-webkit-user-modify').startsWith('read-write')
}

/** 元素本身在編輯器裡，或裡面有編輯器 */
export function containsEditable(el: Element): boolean {
  return isEditable(el) || el.querySelector(EDITOR) !== null
}
