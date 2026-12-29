import { prepareVideos } from './videoEmbeds'

/**
 * defuddle/full 的 HTML→Markdown 轉換器（內部走 turndown）。
 *
 * 陷阱（2026-09-05 踩過）：這個入口是 webpack 打的 UMD bundle，結尾把整包收斂成 `n = n.default`，
 * 所以 `import { createMarkdownContent } from 'defuddle/full'` 型別上成立、執行時拿到
 * undefined，實際的函式掛在 default 上。這跟 content.ts 註解裡那個「型別接受
 * markdown: true 但執行時忽略」是同一類陷阱，都要靠實際跑過才發現。
 *
 * 轉換設定由 defuddle 那邊給定：atx 標題、`-` 條列、fenced code、`---` 分隔線，
 * 正好是 Hyday 吃得下的那組語法，所以直接沿用而不自己接一份 turndown。
 */
export type MarkdownConverter = (html: string, url: string) => string

export async function loadMarkdownConverter(): Promise<MarkdownConverter> {
  const { default: Defuddle } = await import('defuddle/full')
  const convert = (Defuddle as unknown as { createMarkdownContent?: MarkdownConverter })
    .createMarkdownContent
  if (typeof convert !== 'function') {
    throw new Error('defuddle 的 markdown 轉換器不見了，可能是版本改了匯出形狀')
  }
  return convert
}

/** 整理好影片再轉成 Markdown，轉換後就不需要再插入內容 */
export async function markdownFrom(page: Document, url: string): Promise<string> {
  const convert = await loadMarkdownConverter()
  prepareVideos(page, url)
  unwrapLinkedImages(page)
  // 轉換器不處理網址與提示文字裡的反引號，會和後面的行內程式碼配成一對
  for (const el of page.querySelectorAll('[title*="`"]')) el.setAttribute('title', el.getAttribute('title')!.replaceAll('`', "'"))
  for (const name of ['href', 'src', 'srcset']) {
    for (const el of page.querySelectorAll(`[${name}*="\`"]`)) el.setAttribute(name, el.getAttribute(name)!.replaceAll('`', '%60'))
  }
  return convert(page.body.innerHTML, url)
}

/**
 * 拆掉只包著圖片的連結。
 *
 * Hyday 讀 `[![](x.jpg)](url)` 時圖片會顯示成空白（2026-07-26 FB 與 X 實測）。那層連結多半是
 * 平台的照片檢視頁，還帶追蹤參數，圖片本身才是內容。連結裡還有文字時是有意義的連結，不動
 */
function unwrapLinkedImages(page: Document): void {
  for (const a of page.querySelectorAll('a')) {
    // figure 裡的圖說由轉換器放到連結外面，連結最後仍只包著圖片
    const onlyImages =
      a.querySelector('img') && !a.querySelector('video, audio, iframe') && (a.closest('figure') || !a.textContent?.trim())
    if (onlyImages) a.replaceWith(...a.childNodes)
  }
}

export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}
