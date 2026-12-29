import { youtubeCollectionKind } from '@hyday-capture/organize-engine'
import { articleSource } from './articlePage'
import { facebookPostSource } from './facebookPost'
import { facebookVideoSource } from './facebookVideo'
import type { Page, Source } from './source'
import { UNSUPPORTED_COLLECTION } from './youtubeCollection'

/** 貼文必須在影片之後：影片頁也屬於 facebook.com */
export const facebookSources: readonly Source[] = [facebookVideoSource, facebookPostSource]

/** 由前往後採用第一個符合的來源，都不符合時使用適用所有網頁的 articleSource */
export function sourceFor(page: Page, sources: readonly Source[]): Source {
  const collection = youtubeCollectionKind(page.url)
  if (collection) throw new Error(UNSUPPORTED_COLLECTION[collection])
  return sources.find((source) => source.matches(page)) ?? articleSource
}
