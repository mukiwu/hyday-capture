import { youtubeCollectionKind } from '@hyday-capture/organize-engine'

/** 整份播放清單與頻道直播不支援擷取（2026-12-28 決定） */
export const UNSUPPORTED_COLLECTION = {
  playlist: '不支援擷取整份播放清單，請開啟單支影片後再擷取',
  live: '不支援擷取頻道直播，請開啟單支影片後再擷取',
} as const

/**
 * 移除文章裡內嵌的播放清單與頻道直播。一定要在轉成 Markdown 之前處理：
 * 轉換器會把它們當成單支影片，清單與頻道代號隨即遺失，只剩無效的影片網址。
 * 延遲載入的播放器，真正的網址在 data-src
 */
export function removeCollectionEmbeds(page: Document): void {
  for (const iframe of page.querySelectorAll('iframe')) {
    const sources = [iframe.getAttribute('src'), iframe.getAttribute('data-src')]
    if (sources.some((src) => src && youtubeCollectionKind(src.replace(/^\/\//, 'https://')))) iframe.remove()
  }
}
