import { mapOutsideFences } from './fences'
import { parseYouTubeUrl } from './youtube'

const MP4_PATHNAME = /\.mp4$/i
/** 轉換器把 YouTube iframe 寫成圖片語法，Hyday 要單獨一行的裸網址才會顯示播放器 */
const EMBED_LINE = /^!\[[^\]\n]*\]\(([^\s()<>]+)\)[ \t]*$/gm

/** 候選網址中第一個可以播放的 HTTPS MP4，連同顯示用的檔名；都不符合時回 undefined */
export function mp4Video(
  candidates: Array<string | null | undefined>,
  sourceUrl: string,
): { url: string; name: string } | undefined {
  for (const candidate of candidates) {
    const url = candidate ? parseUrl(candidate, sourceUrl) : undefined
    if (url?.protocol === 'https:' && MP4_PATHNAME.test(url.pathname)) return { url: url.href, name: fileName(url) }
  }
  return undefined
}

function parseUrl(value: string, base: string): URL | undefined {
  try {
    return new URL(value, base)
  } catch {
    return undefined
  }
}

function fileName(url: URL): string {
  const rawName = url.pathname.split('/').pop() || '影片.mp4'
  try {
    return decodeURIComponent(rawName)
  } catch {
    // URL 已符合播放契約時，不因檔名 percent encoding 不完整而丟掉影片。
    return rawName
  }
}

/** 只改寫自成一行的內嵌影片，不增減換行，因此不會打斷表格或程式碼 */
export function bareYouTubeLinks(markdown: string): string {
  return mapOutsideFences(markdown, (chunk) =>
    chunk.replace(EMBED_LINE, (line, url: string) => parseYouTubeUrl(url)?.url ?? line),
  )
}
