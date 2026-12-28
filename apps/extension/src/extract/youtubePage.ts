import { parseYouTubeUrl, type ExtractedContent, type YouTubeVideo } from '@hyday-capture/organize-engine'
import { parseWithDefuddle } from './defuddle'
import { clean, type Page, type Source } from './source'

export type YouTubePageMetadata = Partial<Pick<ExtractedContent, 'title' | 'author' | 'published' | 'description'>>

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : undefined
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  const record = object(value)
  if (!record) return undefined
  if (typeof record.simpleText === 'string') return record.simpleText.trim() || undefined
  if (Array.isArray(record.runs)) {
    const joined = record.runs
      .map((run) => object(run)?.text)
      .filter((part): part is string => typeof part === 'string')
      .join('')
      .trim()
    return joined || undefined
  }
  return undefined
}

/** 從 `<script>` 中取出 assignment 後面的 JSON object，不用脆弱的 `.*?};`。 */
function parseAssignedObject(source: string, marker: string): unknown {
  const markerIndex = source.search(new RegExp(`(?:var\\s+)?${marker}\\s*=\\s*`))
  if (markerIndex < 0) return undefined
  const assignment = source.slice(markerIndex)
  const start = assignment.indexOf('{')
  if (start < 0) return undefined

  let depth = 0
  let quote: '"' | "'" | undefined
  let escaped = false
  for (let index = start; index < assignment.length; index += 1) {
    const char = assignment[index]
    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          return JSON.parse(assignment.slice(start, index + 1))
        } catch {
          return undefined
        }
      }
    }
  }
  return undefined
}

/** 從 YouTube 的 `ytInitialPlayerResponse` 取描述與頁面 metadata。 */
export function parseYouTubePlayerResponseScript(
  source: string,
  videoId?: string,
): YouTubePageMetadata | undefined {
  const response = object(parseAssignedObject(source, 'ytInitialPlayerResponse'))
  const details = object(response?.videoDetails)
  if (!details) return undefined
  if (videoId && details.videoId !== videoId) return undefined

  const microformat = object(object(response?.microformat)?.playerMicroformatRenderer)
  const result: YouTubePageMetadata = {
    title: text(details.title) ?? text(microformat?.title),
    author: text(details.author) ?? text(microformat?.ownerChannelName),
    published: text(microformat?.publishDate) ?? text(microformat?.uploadDate),
    description: text(details.shortDescription) ?? text(microformat?.description),
  }
  return Object.values(result).some(Boolean) ? result : undefined
}

function metaContent(document: Document, selector: string): string | undefined {
  return document.querySelector<HTMLMetaElement>(selector)?.content.trim() || undefined
}

function elementText(document: Document, selector: string): string | undefined {
  return document.querySelector(selector)?.textContent?.trim() || undefined
}

function fallbackTitle(document: Document): string | undefined {
  const title =
    metaContent(document, 'meta[itemprop="name"]') ??
    metaContent(document, 'meta[property="og:title"]') ??
    document.title.trim()
  return title.replace(/\s+-\s+YouTube\s*$/i, '').trim() || undefined
}

/** Shorts 頁（/shorts/<id>）用的是完全不同的 reel UI，`/watch` 頁的 DOM/meta fallback 選不到東西 */
function isShortsPage(document: Document): boolean {
  return (document.location?.pathname ?? '').startsWith('/shorts/')
}

function authorFallback(document: Document): string | undefined {
  return (
    metaContent(document, 'meta[itemprop="author"]') ??
    elementText(document, '#owner #channel-name, ytd-channel-name a, yt-reel-channel-bar-view-model a')
  )
}

/**
 * `/watch` 頁的 `<meta name/itemprop="description">` 是逐片填的，可以放心當 fallback；
 * Shorts 頁這兩個 meta 卻是整站通用文案（"在 YouTube 上盡情享受..."），不是這支影片的敘述——
 * 用了反而比留空還糟，見過真的把這段通用文案存成敘述的實案（2026-09-03）。
 * Shorts 也沒有獨立於標題之外的敘述容器，找不到就讓它是 undefined，不瞎猜。
 */
function descriptionFallback(document: Document): string | undefined {
  if (isShortsPage(document)) return undefined
  return (
    metaContent(document, 'meta[itemprop="description"]') ??
    metaContent(document, 'meta[name="description"]') ??
    elementText(document, '#description-inline-expander, ytd-watch-metadata #description')
  )
}

/** Content script 的薄 adapter：script JSON 優先，DOM/meta 只作頁面變形時的 fallback。 */
export function extractYouTubePageMetadata(document: Document, video: YouTubeVideo): YouTubePageMetadata {
  for (const script of Array.from(document.scripts)) {
    const parsed = parseYouTubePlayerResponseScript(script.textContent ?? '', video.id)
    if (parsed) {
      return {
        ...parsed,
        title: parsed.title ?? fallbackTitle(document),
        author: parsed.author ?? authorFallback(document),
        description: parsed.description ?? descriptionFallback(document),
      }
    }
  }

  return {
    title: fallbackTitle(document),
    author: authorFallback(document),
    published:
      metaContent(document, 'meta[itemprop="datePublished"]') ??
      metaContent(document, 'meta[itemprop="uploadDate"]'),
    description: descriptionFallback(document),
  }
}

/**
 * 向 Defuddle 的 YouTube extractor 要字幕 Markdown（`### 章節` 加 `**0:04**` 句首時間戳）。
 * 逐字稿本身不落地，引擎只從中抽章節大綱，見 organize-engine 的 youtubeChapterOutline。
 *
 * 只有 parseAsync 跑得到這條：extractor 靠 InnerTube API 取字幕軌，同步 parse 抽出來的
 * 正文是空的（實測 wordCount 0）。這是額外的網路往返，抽不到或超時就當作沒有字幕——
 * 影片連結與描述才是主體，字幕是加分項，不能讓它把整次擷取拖垮。
 */
async function transcriptMarkdown({ document, url }: Page): Promise<string | undefined> {
  try {
    const result = await parseWithDefuddle(document, { url })
    // 認逐字稿資料，不認 extractorType：後者取自類別名稱，打包後會被縮短而比對不到。
    // 也不認有沒有內容：extractor 沒接手時 Defuddle 會拿頁面上的推薦影片、留言去湊
    // 一份「正文」，那種東西當字幕解析只會生出假章節
    if (!result.variables?.transcript) return undefined
    return clean(result.content)
  } catch (err) {
    console.warn('[hyday-capture] YouTube 字幕抽取失敗，只留影片連結與描述', err)
    return undefined
  }
}

/**
 * YouTube 頁面不是文章；正文交給 Hyday 的裸 URL → embed seam，描述與字幕
 * 另存 metadata，由 raw clipping 轉成可點的時間戳與章節大綱。
 * 走這條而不是原生抽取，留言與推薦影片才不會被誤當成原文。
 */
export const youtubeSource: Source = {
  matches: ({ url }) => parseYouTubeUrl(url) !== null,
  async extract(page) {
    const video = parseYouTubeUrl(page.url)
    if (!video) throw new Error('不是 YouTube 單支影片的網址')
    const metadata = extractYouTubePageMetadata(page.document, video)
    return {
      contentMarkdown: video.url,
      metadata: {
        url: page.url,
        domain: new URL(page.url).hostname,
        title: clean(metadata.title) ?? clean(page.document.title) ?? video.url,
        author: clean(metadata.author),
        published: clean(metadata.published),
        description: metadata.description,
        transcriptMarkdown: await transcriptMarkdown(page),
      },
    }
  },
}
