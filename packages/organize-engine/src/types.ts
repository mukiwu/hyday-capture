/**
 * 整理引擎的契約型別。與平台無關，Chrome 擴充與未來的 React Native app 共用同一份。
 */

/**
 * hyday 內建型別中，hyday-capture 會產出這四種。
 * img 與 video 由網址啟發式判定、card 是選取擷取、其餘一律 article；
 * link 不自動判，交給使用者在 hyday 自行調整。
 */
export type NoteType = 'img' | 'video' | 'article' | 'card'

/** Defuddle（或其他宿主的抽取器）產出的頁面資料，是引擎的輸入 */
export type ExtractedContent = {
  /** 來源網址 */
  url: string
  /** 來源網域 */
  domain: string
  title: string
  /** 正文，已轉成 Markdown */
  contentMarkdown: string
  author?: string
  published?: string
  description?: string
  image?: string
  /**
   * YouTube 字幕的 Markdown（Defuddle 的 YouTube extractor 產出，需走 parseAsync）。
   * 逐字稿本身不落地，引擎只從中抽章節大綱，見 youtubeChapterOutline
   */
  transcriptMarkdown?: string
  /** 擷取完成時要在結果畫面告訴使用者的事，不寫進筆記 */
  notice?: string
}
