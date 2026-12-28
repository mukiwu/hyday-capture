import type { ExtractedPageMetadata } from './selection'

/** 要擷取的頁面。來源模組只讀這裡的值，不讀全域的 document 與 location */
export type Page = { document: Document; url: string }

export type ParsedPage = {
  contentMarkdown: string
  metadata: ExtractedPageMetadata
}

/** 一個來源平台的擷取規則 */
export type Source = {
  matches(url: string): boolean
  extract(page: Page): Promise<ParsedPage>
}

export function clean(s: string | null | undefined): string | undefined {
  return s?.trim() || undefined
}
