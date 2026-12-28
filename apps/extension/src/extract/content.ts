/**
 * Content script：跑在頁面裡，收到擷取請求才抽出正文與 metadata，是瀏覽器專屬的薄 adapter。
 * 各網站怎麼抽取由 sources 決定。
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { normalizeExtractedMarkdown } from './contentExtraction'
import { buildSelectionExtractedContent, rememberSelection, selectionMarkdown } from './selection'
import type { Page } from './source'
import { sourceFor } from './sources'

export type ExtractMessage =
  | { type: 'HYDAY_EXTRACT' }
  | { type: 'HYDAY_EXTRACT_SELECTION' }
export type ExtractResponse =
  | { ok: true; data: ExtractedContent }
  | { ok: false; error: string }

async function extract(page: Page): Promise<ExtractedContent> {
  const { contentMarkdown, metadata } = await sourceFor(page).extract(page)
  return { ...metadata, contentMarkdown: normalizeExtractedMarkdown(contentMarkdown) }
}

/** 只擷取使用者在頁面上選取的內容，標題、作者與來源由來源模組提供 */
async function extractSelection(page: Page): Promise<ExtractedContent> {
  // 先讀完選取範圍，抽取 metadata 時頁面可能會變動
  const selection = window.getSelection()
  const selected = {
    range: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined,
    text: selection?.toString() ?? '',
  }
  const source = sourceFor(page)
  const markdown = await selectionMarkdown(page, source.tidySelection)
  if (!markdown) {
    throw new Error('沒有選取任何內容，請先選取一段文字再擷取')
  }
  const restoreSelection = rememberSelection(selection)
  try {
    const metadata = source.selectionMetadata
      ? await source.selectionMetadata(page, selected)
      : (await source.extract(page)).metadata
    return buildSelectionExtractedContent(markdown, metadata)
  } finally {
    restoreSelection()
  }
}

const handlers: Record<ExtractMessage['type'], (page: Page) => Promise<ExtractedContent>> = {
  HYDAY_EXTRACT: extract,
  HYDAY_EXTRACT_SELECTION: extractSelection,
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
