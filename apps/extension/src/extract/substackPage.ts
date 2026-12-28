/**
 * Substack 的 Podcast，包含自訂網域與影片形式。一般文章沿用原本的抽取，不經過這裡。
 *
 * 節目說明常常只有幾句，直接抽取整頁會混入讀者留言，所以只取說明，再補上音訊頁面連結
 */
import { PARAGRAPH_BREAK_TOKEN } from '@hyday-capture/organize-engine'
import { articleSource } from './articlePage'
import { parseWithDefuddle } from './defuddle'
import { hardenParagraphs } from './hardenParagraphs'
import { loadMarkdownConverter } from './markdownConverter'
import type { Page, Source } from './source'

const PODCAST_BODY = '.podcast-post .available-content .body.markup'

/** 不帶參數的網址，並編碼會被當成 Markdown 語法的字元；不是網頁位址時回 undefined */
function plainUrl(href: string): string | undefined {
  if (!URL.canParse(href)) return undefined
  const { protocol, origin, pathname } = new URL(href)
  if (!/^https?:$/.test(protocol)) return undefined
  return origin + pathname.replace(/[()[\]!]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** 音訊的獨立播放頁；頁面沒有提供時使用文章本身的網址 */
function audioUrl({ document, url }: Page): string {
  const player = document.querySelector<HTMLMetaElement>('meta[name="twitter:player"]')?.content
  return plainUrl(player ?? '') ?? plainUrl(url) ?? url
}

/** 複製元素，並拿掉頁面上看不見的部分 */
function cloneVisible(el: Element): Element {
  const clone = el.cloneNode(true) as Element
  const copies = clone.querySelectorAll('*')
  const hidden = Array.from(el.querySelectorAll('*')).flatMap((source, i) => {
    const { display, visibility } = getComputedStyle(source)
    return display === 'none' || visibility === 'hidden' ? [copies[i]] : []
  })
  for (const copy of hidden) copy?.remove()
  return clone
}

/** 節目說明，放進獨立的文件再抽取，抽取器才不會改用頁面上的其他內容 */
async function showNotes({ document, url }: Page): Promise<{ markdown: string; text: string }> {
  const isolated = document.implementation.createHTMLDocument()
  const article = isolated.createElement('article')
  const restore = hardenParagraphs(document)
  try {
    const body = document.querySelector(PODCAST_BODY)
    if (body) article.append(isolated.importNode(cloneVisible(body), true))
  } finally {
    restore()
  }
  isolated.body.append(article)
  const { content } = await parseWithDefuddle(isolated, { url, contentSelector: 'article' })
  return { markdown: content?.trim() ?? '', text: article.textContent ?? '' }
}

function oneLine(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

/** 只比對文字，不受分段標記與空白影響 */
function compact(text: string): string {
  return text.replaceAll(PARAGRAPH_BREAK_TOKEN, '').replace(/\s+/g, '')
}

async function heading(text: string, { document, url }: Page): Promise<string> {
  const h3 = document.createElement('h3')
  h3.textContent = text
  return (await loadMarkdownConverter())(h3.outerHTML, url)
}

export const substackPodcastSource: Source = {
  matches: ({ document }) => document.querySelector(PODCAST_BODY) !== null,
  async extract(page) {
    const { metadata } = await articleSource.extract(page)
    const notes = await showNotes(page)
    // 頁面說明就是副標題；作者沒有寫副標題時是節目說明的開頭，不重複存
    const subtitle = oneLine(metadata.description).replace(/^(Listen|Watch) now( \([^)]*\))? \| /, '')
    const repeated = compact(notes.text).startsWith(compact(subtitle.replace(/(…|\.\.\.)$/, '')))
    const blocks = [
      subtitle && !repeated ? await heading(subtitle, page) : '',
      notes.markdown,
      `[收聽音訊](${audioUrl(page)})`,
    ]
    return { metadata, contentMarkdown: blocks.filter(Boolean).join('\n\n') }
  },
}
