import { youtubeCollectionKind } from '@hyday-capture/organize-engine'
import { articleSource } from './articlePage'
import { facebookPostSource } from './facebookPost'
import { facebookVideoSource } from './facebookVideo'
import { notionSource } from './notionPage'
import type { Page, Source } from './source'
import { substackPodcastSource } from './substackPage'
import { UNSUPPORTED_COLLECTION } from './youtubeCollection'
import { youtubeSource } from './youtubePage'

/** 由上往下採用第一個符合的來源；新增來源時加在這裡。最後一個適用所有網頁 */
const SOURCES: Source[] = [
  youtubeSource,
  facebookVideoSource,
  // 必須在影片之後：影片頁也屬於 facebook.com
  facebookPostSource,
  notionSource,
  substackPodcastSource,
  articleSource,
]

export function sourceFor(page: Page): Source {
  const collection = youtubeCollectionKind(page.url)
  if (collection) throw new Error(UNSUPPORTED_COLLECTION[collection])
  return SOURCES.find((source) => source.matches(page)) ?? articleSource
}
