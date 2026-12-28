// 改向後的正式輸出路徑：擷取端只產原料檔，整理權在 hyday app 端（ADR 0002）
export {
  buildRawClipping,
  rawClippingFilename,
  retitleRawClipping,
  normalizeCapturedTitle,
  INBOX_TAG,
} from './rawClipping'
export type { RawClippingInput, RawClippingOutput } from './rawClipping'
export { PARAGRAPH_BREAK_TOKEN, applyParagraphBreaks } from './paragraphBreaks'
export {
  ASSETS_DIR,
  assetFileName,
  extensionForContentType,
  findRemoteImageUrls,
  rewriteImageUrls,
  unwrapLinkedImages,
} from './imageAssets'
export { detectNoteType } from './noteType'
export {
  formatYouTubeDescription,
  parseYouTubeUrl,
  youtubeChapterOutline,
  youtubeCollectionKind,
  youtubeTimestampUrl,
} from './youtube'
export type { YouTubeVideo } from './youtube'
export { convertVideoEmbedsToMarkdown } from './videoEmbeds'
export { safeFileStem, appendCollisionSuffix } from './filename'
export { serializeFrontmatter, formatTimestamp, yamlScalar } from './frontmatter'
export type { ArrayStyle } from './frontmatter'
export type { NoteType, ExtractedContent } from './types'
