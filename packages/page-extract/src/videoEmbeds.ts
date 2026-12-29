import { mp4Video, parseYouTubeUrl } from '@hyday-capture/organize-engine'
import { isolate, SINGLE_LINE_CONTAINERS } from './htmlBlocks'
import { removeCollectionEmbeds } from './youtubeCollection'

/**
 * 把內嵌影片整理成 Hyday 能播放的形式：HTTPS MP4 改成連結，YouTube 自成一個段落。
 * 表格、清單與連結裡不能分段，只留下連結。其他影音平台保留原樣。
 * 一定要在轉成 Markdown 之前處理，程式碼裡的範例這時還是文字，不會被當成影片
 */
export function prepareVideos(page: Document, pageUrl: string): void {
  removeCollectionEmbeds(page)
  for (const el of Array.from(page.querySelectorAll('video, iframe, embed, object'))) {
    const sources = [el, ...el.querySelectorAll('source')].flatMap((source) =>
      ['src', 'data-src', 'data'].map((name) => source.getAttribute(name)),
    )
    const mp4 = mp4Video(sources, pageUrl)
    const youtube = el.tagName === 'IFRAME' && youtubeUrl(sources, pageUrl)
    if (!mp4 && !youtube) continue
    const inLine = el.parentElement?.closest(SINGLE_LINE_CONTAINERS)
    if (!inLine) isolate(el)
    if (mp4) el.replaceWith(link(page, mp4.url, mp4.name))
    // 引言的每一行都有 > 開頭，裸網址不會顯示播放器
    else if (youtube && (inLine || el.closest('blockquote'))) el.replaceWith(link(page, youtube, youtube))
    // 延遲載入的影片網址在 data-src，轉換器只看 src
    else if (youtube) el.setAttribute('src', youtube)
  }
}

function youtubeUrl(sources: Array<string | null>, pageUrl: string): string | undefined {
  const src = sources.find((source) => source && URL.canParse(source, pageUrl))
  return src ? parseYouTubeUrl(new URL(src, pageUrl).href)?.url : undefined
}

function link(page: Document, url: string, text: string): Element {
  const a = page.createElement('a')
  a.href = url
  a.textContent = text
  return a
}
