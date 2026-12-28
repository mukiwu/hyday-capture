/** Facebook 內容裡的連結與按鈕，貼文與影片共用 */

/** 外部連結包在 l.facebook.com 或 lm.facebook.com 的轉址裡，還原成原網址；站內連結回 undefined */
export function externalUrl(href: string, base: string): string | undefined {
  try {
    const url = new URL(href, base)
    const target = /^lm?\.facebook\.com$/.test(url.hostname) ? new URL(url.searchParams.get('u') ?? '') : url
    if (!/^https?:$/.test(target.protocol) || /(^|\.)facebook\.com$/i.test(target.hostname)) return undefined
    // 不用 searchParams.delete，它會重新編碼其他參數
    target.search = target.search.replace(/([?&])fbclid=[^&]*(&|$)/, (_, before, after) => (after ? before : ''))
    return target.href
  } catch {
    return undefined
  }
}

/** 拿掉按鈕，外部連結還原成原網址，站內連結只留文字 */
export function tidyControls(content: Element, base: string): void {
  for (const button of content.querySelectorAll('[role="button"]')) button.remove()
  for (const a of content.querySelectorAll('a')) {
    const url = externalUrl(a.getAttribute('href') ?? '', base)
    if (url) a.setAttribute('href', url)
    else a.replaceWith(...a.childNodes)
  }
}
