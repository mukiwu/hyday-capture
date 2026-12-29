import type { ExtractedContent } from '@hyday-capture/organize-engine'

export type ExtractedPageMetadata = Omit<ExtractedContent, 'contentMarkdown'>

/** 要擷取的頁面。來源模組只讀這裡的值，不讀全域的 document 與 location */
export type Page = { document: Document; url: string }

export type ParsedPage = {
  contentMarkdown: string
  metadata: ExtractedPageMetadata
}

/** 使用者選取的範圍與文字；選取輸入框裡的文字時沒有範圍 */
export type Selected = { range: Range | undefined; text: string }

/** 一個來源平台的擷取規則 */
export type Source = {
  matches(page: Page): boolean
  extract(page: Page): Promise<ParsedPage>
  /** 擷取選取內容時的標題、作者與來源；沒有提供時使用整頁擷取的結果 */
  selectionMetadata?(page: Page, selected: Selected): Promise<ExtractedPageMetadata>
  /** 整理複製出來的選取內容，例如還原網站自己的轉址連結 */
  tidySelection?(content: Element, pageUrl: string): void
}

export function clean(s: string | null | undefined): string | undefined {
  return s?.trim() || undefined
}
