/**
 * 網頁擷取的對外入口，擴充功能與 Hyday 桌面版共用。
 * 選取擷取另由 `@hyday-capture/page-extract/selection` 提供，不使用的一端不會打包到
 */
export { extractPage } from './extractPage'
export type { Page, Source } from './source'
export { facebookSources } from './sources'
export { notionSource } from './notionPage'
export { substackPodcastSource } from './substackPage'
export { youtubeSource } from './youtubePage'
export { parseFacebookVideoUrl } from './facebookVideo'
export { UNSUPPORTED_COLLECTION } from './youtubeCollection'
