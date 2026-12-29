/**
 * Facebook 影片（Reel 與 watch 頁）的擷取路徑。
 *
 * 這兩種頁面都不是文章，原生抽取讀 DOM 只會撈到分頁導覽、按讚數、
 * 播放速度控制項這些介面碎屑（2026-10-10 實案：「1.00«–+»」「641」「你的留言已送出」）。
 * 所以這條路只拿三樣東西：影片的說明、作者、發布時間，正文就是影片連結加說明。
 * Hyday 會把單獨一行的影片連結換成 Facebook 官方的嵌入播放器
 *
 * 資料來源有兩層：
 * 1. 頁面初次載入時塞在 `<script type="application/json">` 裡的 story JSON，最完整
 * 2. 在 Reel 牆上滑到下一支時網址會換、script 不會跟著換，只能讀畫面上那張卡片
 */

import { isEditable } from './editable'
import { tidyControls } from './facebookLinks'
import type { ExtractedPageMetadata } from './selection'
import { clean, type Page, type Selected, type Source } from './source'

const FACEBOOK_HOST = /(^|\.)facebook\.com$/i
const TITLE_MAX = 60

export type FacebookVideo = {
  caption?: string
  author?: string
  published?: string
}

/**
 * 認得單支影片的網址，收斂成標準網址：Reel 留 `/reel/<id>`，watch 頁與粉專的
 * `/videos/<id>`（編號前可能有標題）一律收成 `watch/?v=<id>`。`/reel/`、`/watch/` 首頁沒有特定影片，不算
 */
export function parseFacebookVideoUrl(url: string): { id: string; url: string } | undefined {
  try {
    const parsed = new URL(url)
    if (!FACEBOOK_HOST.test(parsed.hostname)) return undefined
    const reel = parsed.pathname.match(/^\/reel\/(\d+)\/?$/)?.[1]
    if (reel) return { id: reel, url: `https://www.facebook.com/reel/${reel}` }
    const watch = /^\/watch\/?$/.test(parsed.pathname) ? parsed.searchParams.get('v') : null
    const video = (watch && /^\d+$/.test(watch) ? watch : undefined) ??
      parsed.pathname.match(/^\/[^/]+\/videos\/(?:[^/]+\/)?(\d+)\/?$/)?.[1]
    if (video) return { id: video, url: `https://www.facebook.com/watch/?v=${video}` }
    return undefined
  } catch {
    return undefined
  }
}

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : undefined
}

function storyHasVideo(story: JsonObject, videoId: string): boolean {
  const attachments = story.attachments
  return (
    Array.isArray(attachments) &&
    attachments.some((attachment) => object(object(attachment)?.media)?.id === videoId)
  )
}

/** 頁面上的一份影片資料；fromOwner 代表作者取自影片物件本身的擁有者 */
type Candidate = FacebookVideo & { fromOwner?: boolean }

/**
 * 同一支影片在頁面上有好幾份資料，有的只帶部分欄位、有的全空，所以逐份合併，不能停在
 * 第一份（2026-12-28 Reel 實案：第一份是空的，說明、作者與日期全部遺失）。
 * 作者不同的那幾份是別人分享同一支影片，略過
 */
function mergeCandidates(candidates: Candidate[]): FacebookVideo | undefined {
  const author = (candidates.find((c) => c.fromOwner && c.author) ?? candidates.find((c) => c.author))?.author
  const own = candidates.filter((c) => !c.author || c.author === author)
  const caption = own.find((c) => c.caption)?.caption
  const published = own.find((c) => c.published)?.published
  return caption || author || published ? { caption, author, published } : undefined
}

function publishedFrom(time: unknown): string | undefined {
  return typeof time === 'number' ? new Date(time * 1000).toISOString() : undefined
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

/**
 * 在頁面 JSON 裡找出掛著這支影片的 story。認影片 id 而不是第一個有 message 的物件：
 * 同一份 JSON 可能預載了下一支 Reel，拿錯就是把別人的說明存進來
 */
function candidatesIn(json: unknown, videoId: string): Candidate[] {
  const found: Candidate[] = []
  const stack: unknown[] = [json]
  while (stack.length > 0) {
    const current = stack.pop()
    if (Array.isArray(current)) {
      stack.push(...current)
      continue
    }
    const record = object(current)
    if (!record) continue
    // 影片本身的 attachment 物件也掛著同一個 id，但沒有 message／actors，
    // 要認的是包著它的貼文本體
    if (storyHasVideo(record, videoId) && (record.message || record.actors)) {
      found.push({
        caption: nonEmpty(object(record.message)?.text),
        author: nonEmpty(Array.isArray(record.actors) ? object(record.actors[0])?.name : undefined),
        published: publishedFrom(record.creation_time),
      })
    }
    // watch 頁的格式不一樣：影片物件自己帶 owner 與 creation_story，說明藏在裡面
    if (record.id === videoId && object(record.creation_story)) {
      const story = record.creation_story
      found.push({
        fromOwner: true,
        caption: findValue(story, (node) => nonEmpty(object(node.message)?.text)),
        author: nonEmpty(object(record.owner)?.name),
        published: findValue(story, (node) => publishedFrom(node.creation_time)),
      })
    }
    stack.push(...Object.values(record))
  }
  return found
}

export function videoFromScriptJson(json: unknown, videoId: string): FacebookVideo | undefined {
  return mergeCandidates(candidatesIn(json, videoId))
}

/**
 * 深度優先找第一個符合的值，用來在 creation_story 這種層數不固定的結構裡挖東西。
 * attached_story 是被分享的另一篇貼文，不往裡面找
 */
function findValue<T>(root: unknown, pick: (node: JsonObject) => T | undefined): T | undefined {
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (Array.isArray(current)) {
      stack.push(...[...current].reverse())
      continue
    }
    const record = object(current)
    if (!record) continue
    const found = pick(record)
    if (found !== undefined) return found
    const { attached_story: _shared, ...own } = record
    stack.push(...Object.values(own).reverse())
  }
  return undefined
}

const EMBED_BLOCKED_NOTE =
  '這支影片無法在筆記裡播放，原因通常是影片用了有版權的音樂或別人的片段，版權方設定不准嵌入'

/**
 * 嵌入頁（plugins/video.php）能播時一定有 <video>；被版權方擋掉時只剩錯誤卡。
 * 錯誤卡的文字跟介面語言走，所以看有沒有 <video>，不比對字串
 */
export function embedBlockedFromHtml(html: string): boolean {
  return !/<video[\s>]/i.test(html)
}

/** 擷取時跟 Facebook 要一次嵌入頁；拿不到就當作不知道，不寫原因，免得誤報 */
export async function isEmbedBlocked(videoUrl: string): Promise<boolean> {
  try {
    const response = await fetch(
      `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(videoUrl)}&show_text=false`,
      { credentials: 'omit' },
    )
    if (!response.ok) return false
    return embedBlockedFromHtml(await response.text())
  } catch {
    return false
  }
}

/**
 * 說明是純文字，換行就是作者排的版。逐行保留成硬換行、空行保留成分段；
 * 行首的 `#hashtag` 要跳脫，不然整行會變成 Markdown 標題
 */
export function facebookVideoMarkdown(
  reelUrl: string,
  caption: string | undefined,
  { embedBlocked = false }: { embedBlocked?: boolean } = {},
): string {
  const head = embedBlocked ? `${reelUrl}\n\n> ${EMBED_BLOCKED_NOTE}` : reelUrl
  if (!caption?.trim()) return head
  const body = caption
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.replace(/^(\s*)#/, '$1\\#'))
        .join('  \n'),
    )
    .join('\n\n')
  return `${head}\n\n${body}`
}

/** Reel 沒有標題，拿說明第一行；第一行只剩 hashtag 就沒意義，退回作者名 */
export function facebookVideoTitle(caption: string | undefined, author: string | undefined): string {
  const firstLine = caption
    ?.split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  const meaningful = firstLine?.replace(/#\S+/g, '').trim()
  if (firstLine && meaningful) {
    const chars = Array.from(firstLine)
    return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX).join('') + '…' : firstLine
  }
  return author ? `${author} 的影片` : 'Facebook 影片'
}

function fromScripts(document: Document, videoId: string): FacebookVideo | undefined {
  const candidates: Candidate[] = []
  for (const script of Array.from(document.querySelectorAll('script[type="application/json"]'))) {
    const source = script.textContent ?? ''
    if (!source.includes(videoId)) continue
    try {
      candidates.push(...candidatesIn(JSON.parse(source), videoId))
    } catch {
      // 壞掉的 JSON 跳過，換下一份
    }
  }
  return mergeCandidates(candidates)
}

/** 牆上同時掛著好幾張卡片，取最靠近畫面頂端、還在畫面內的那張（就是正在看的） */
function currentOwnerLink(document: Document): HTMLElement | undefined {
  const links = Array.from(
    document.querySelectorAll<HTMLElement>('a[aria-label$="see owner profile"]'),
  )
  const viewport = document.defaultView?.innerHeight ?? Infinity
  const visible = links
    .map((link) => ({ link, top: link.getBoundingClientRect().top }))
    .filter(({ top }) => top >= 0 && top < viewport)
    .sort((a, b) => a.top - b.top)
  return visible[0]?.link ?? links[0]
}

/**
 * 從畫面上的卡片讀。說明預設被截斷成一行加「查看更多」，先點開再讀；
 * 點開只是展開文字，不會觸發任何送出動作
 */
async function fromCard(document: Document): Promise<FacebookVideo | undefined> {
  const owner = currentOwnerLink(document)
  if (!owner) return undefined
  const author = owner.innerText.trim() || owner.getAttribute('aria-label')?.replace(/, see owner profile$/, '')

  // 往上找到同時包住作者與說明的那層
  let card: HTMLElement | null = owner
  for (let depth = 0; card && depth < 20; depth += 1) {
    card = card.parentElement
    const spans = card ? Array.from(card.querySelectorAll('span[dir="auto"]')) : []
    if (spans.some((span) => !owner.contains(span))) break
  }
  if (!card) return { author }

  const more = Array.from(card.querySelectorAll<HTMLElement>('[role="button"]')).find(
    (el) => /^(查看更多|See more)$/.test(el.innerText.trim()) && !isEditable(el),
  )
  if (more) {
    more.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }

  const caption = Array.from(card.querySelectorAll<HTMLElement>('span[dir="auto"]'))
    .map((span) => span.innerText.trim())
    .filter((text) => text && text !== author)
    .sort((a, b) => b.length - a.length)[0]
  return { author, caption }
}

export async function extractFacebookVideo(document: Document, videoId: string): Promise<FacebookVideo> {
  const video = fromScripts(document, videoId)
  if (video?.caption || video?.author) return video
  return { ...video, ...(await fromCard(document)) }
}

function targetOf({ url }: Page): { id: string; url: string } {
  const target = parseFacebookVideoUrl(url)
  if (!target) throw new Error('不是 Facebook 單支影片的網址')
  return target
}

function videoMetadata(pageUrl: string, targetUrl: string, video: FacebookVideo): ExtractedPageMetadata {
  return {
    url: targetUrl,
    domain: new URL(pageUrl).hostname,
    title: facebookVideoTitle(video.caption, video.author),
    author: clean(video.author),
    published: clean(video.published),
  }
}

/** 表情符號（含 1️⃣ 這類數字）在頁面上是圖片，選取的文字裡沒有，所以只比對文字與數字 */
const lettersOf = (text: string | undefined) =>
  (text ?? '').replace(/\d\uFE0F?\u20E3/g, '').replace(/[^\p{L}\p{N}]/gu, '')

/** 影片頁也有其他人的留言，選取的文字確定來自影片說明時才算作者寫的 */
function isFromCaption({ range, text }: Selected, caption: string | undefined): boolean {
  const node = range?.commonAncestorContainer
  const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement
  const letters = lettersOf(text)
  return letters !== '' && !el?.closest('[role="article"]') && lettersOf(caption).includes(letters)
}

/** Reel 牆與 watch 頁都不是文章，原生抽取只會撈到按讚數與播放控制項 */
export const facebookVideoSource: Source = {
  matches: ({ url }) => parseFacebookVideoUrl(url) !== undefined,
  async extract(page) {
    const target = targetOf(page)
    const [video, embedBlocked] = await Promise.all([
      extractFacebookVideo(page.document, target.id),
      isEmbedBlocked(target.url),
    ])
    return {
      contentMarkdown: facebookVideoMarkdown(target.url, video.caption, { embedBlocked }),
      metadata: videoMetadata(page.url, target.url, video),
    }
  },
  async selectionMetadata(page, selected) {
    const target = targetOf(page)
    const video = await extractFacebookVideo(page.document, target.id)
    return videoMetadata(page.url, target.url, isFromCaption(selected, video.caption) ? video : { caption: selected.text })
  },
  tidySelection: tidyControls,
}
