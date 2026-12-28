/**
 * markdown 掃描的共用小工具：只處理程式碼圍籬外的片段。
 * 圍籬內的東西是字面內容，任何改寫都不該碰它。
 */

/** 內容含有三個反引號時，圍籬會用更多反引號，結尾至少要和開頭一樣長 */
const FENCE = /^(`{3,})(?!`)[\s\S]*?^\1/gm

/** 對圍籬外的每個片段套用 fn，圍籬本身原樣保留後接回去 */
export function mapOutsideFences(md: string, fn: (chunk: string) => string): string {
  const out: string[] = []
  let last = 0
  for (const match of md.matchAll(FENCE)) {
    const start = match.index ?? 0
    out.push(fn(md.slice(last, start)), match[0])
    last = start + match[0].length
  }
  out.push(fn(md.slice(last)))
  return out.join('')
}

/** 依序吃掉跳脫字元、行內程式碼與沒有成對的反引號，只有第二種會有擷取群組 */
const INLINE_CODE = /\\[^\n]|(`+)(?!`)[^\n]*?[^`\n]\1(?!`)|`+/g

/** 對圍籬與行內程式碼以外的每個片段套用 fn */
export function mapOutsideCode(md: string, fn: (chunk: string) => string): string {
  return mapOutsideFences(md, (chunk) => {
    let out = ''
    let last = 0
    for (const match of chunk.matchAll(INLINE_CODE)) {
      if (!match[1]) continue
      out += fn(chunk.slice(last, match.index)) + match[0]
      last = match.index + match[0].length
    }
    return out + fn(chunk.slice(last))
  })
}
