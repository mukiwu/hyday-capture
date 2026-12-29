import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { buildSelectionExtractedContent, rememberSelection, selectionMarkdown } from './selection'
import type { Page, Source } from './source'
import { sourceFor } from './sources'

/** 只擷取使用者在頁面上選取的內容，標題、作者與來源由來源模組提供 */
export async function extractSelection(page: Page, sources: readonly Source[]): Promise<ExtractedContent> {
  // 先讀完選取範圍，抽取 metadata 時頁面可能會變動
  const selection = window.getSelection()
  const selected = {
    range: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined,
    text: selection?.toString() ?? '',
  }
  const source = sourceFor(page, sources)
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
