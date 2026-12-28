import { youtubeCollectionKind } from '@hyday-capture/organize-engine'

/** 整份播放清單與頻道直播不支援擷取（2026-12-28 決定）；可以擷取的頁面回 undefined */
export function unsupportedPageMessage(url: string): string | undefined {
  switch (youtubeCollectionKind(url)) {
    case 'playlist':
      return '不支援擷取整份播放清單，請開啟單支影片後再擷取'
    case 'live':
      return '不支援擷取頻道直播，請開啟單支影片後再擷取'
    default:
      return undefined
  }
}

/**
 * 讓 Defuddle 略過文章裡內嵌的播放清單與頻道直播，回傳還原函式。
 *
 * 一定要在轉換前判斷：Defuddle 會把它們當成單支影片，清單與頻道代號隨即遺失。
 * 借用 Defuddle 精確移除清單裡的屬性，不動 src 也不移除節點，頁面上的播放器不會重新載入
 */
export function skipCollectionEmbeds(document: Document): () => void {
  const embeds = Array.from(document.querySelectorAll('iframe')).filter(
    (iframe) => iframe.src && youtubeCollectionKind(iframe.src) && !iframe.hasAttribute('data-ad-wrapper'),
  )
  for (const embed of embeds) embed.setAttribute('data-ad-wrapper', '')
  return () => {
    for (const embed of embeds) embed.removeAttribute('data-ad-wrapper')
  }
}
