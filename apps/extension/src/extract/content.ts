/**
 * Content script：在頁面裡執行，只負責收發訊息。擷取由 @hyday-capture/page-extract 處理
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import {
  extractPage,
  facebookSources,
  notionSource,
  substackPodcastSource,
  youtubeSource,
  type Page,
} from '@hyday-capture/page-extract'
import { extractSelection } from '@hyday-capture/page-extract/selection'

export type ExtractMessage =
  | { type: 'HYDAY_EXTRACT' }
  | { type: 'HYDAY_EXTRACT_SELECTION' }
export type ExtractResponse =
  | { ok: true; data: ExtractedContent }
  | { ok: false; error: string }

/** 全部啟用，新增網站時加在這裡 */
const SOURCES = [youtubeSource, ...facebookSources, notionSource, substackPodcastSource]

const handlers: Record<ExtractMessage['type'], (page: Page) => Promise<ExtractedContent>> = {
  HYDAY_EXTRACT: (page) => extractPage(page, SOURCES),
  HYDAY_EXTRACT_SELECTION: (page) => extractSelection(page, SOURCES),
}

// 頁面載入中連按時會載入兩次，只註冊一次
if (!chrome.runtime.onMessage.hasListeners()) {
  chrome.runtime.onMessage.addListener(
    (message: ExtractMessage | undefined, _sender, sendResponse: (r: ExtractResponse) => void) => {
      const handler = message && handlers[message.type]
      if (!handler) return // 不是我們的訊息，讓其他 listener 處理，不佔用回應通道
      handler({ document, url: location.href }).then(
        (data) => sendResponse({ ok: true, data }),
        (err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      )
      return true // 非同步回應
    },
  )
}
