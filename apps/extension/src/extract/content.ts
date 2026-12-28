/**
 * Content script：跑在頁面裡，收到擷取請求才抽出正文與 metadata，是瀏覽器專屬的薄 adapter。
 * 各網站怎麼抽取由 sources 決定。
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { normalizeExtractedMarkdown } from './contentExtraction'
import { buildSelectionExtractedContent } from './selection'
import type { Page } from './source'
import { sourceFor } from './sources'

export type ExtractMessage =
  | { type: 'HYDAY_EXTRACT' }
  | { type: 'HYDAY_EXTRACT_SELECTION' }
export type ExtractResponse =
  | { ok: true; data: ExtractedContent }
  | { ok: false; error: string }

async function extract(page: Page): Promise<ExtractedContent> {
  const { contentMarkdown, metadata } = await sourceFor(page.url).extract(page)
  return { ...metadata, contentMarkdown: normalizeExtractedMarkdown(contentMarkdown, metadata.url) }
}

/**
 * 只擷取使用者在頁面上「選取的內容」，而非整頁。
 * 讀 window.getSelection() 取選取範圍的純文字當正文，metadata 由來源模組提供
 */
async function extractSelection(page: Page): Promise<ExtractedContent> {
  const selection = window.getSelection()
  const text = selection?.toString().trim() ?? ''
  if (!text) {
    throw new Error('沒有選取任何內容，請先選取一段文字再擷取')
  }
  const { metadata } = await sourceFor(page.url).extract(page)
  return buildSelectionExtractedContent(text, metadata)
}

const handlers: Record<ExtractMessage['type'], (page: Page) => Promise<ExtractedContent>> = {
  HYDAY_EXTRACT: extract,
  HYDAY_EXTRACT_SELECTION: extractSelection,
}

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
