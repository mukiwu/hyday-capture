import type { ExtractedContent } from '@hyday-capture/organize-engine'
import { normalizeExtractedMarkdown } from './contentExtraction'
import type { Page, Source } from './source'
import { sourceFor } from './sources'

/** 擷取整頁。sources 是要啟用的網站，不符合任何一個時以一般網頁擷取 */
export async function extractPage(page: Page, sources: readonly Source[]): Promise<ExtractedContent> {
  const { contentMarkdown, metadata } = await sourceFor(page, sources).extract(page)
  return { ...metadata, contentMarkdown: normalizeExtractedMarkdown(contentMarkdown) }
}
