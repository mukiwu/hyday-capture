// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"disableIframePageLoading": true}}
import { describe, expect, it } from 'vitest'
import { normalizeExtractedMarkdown } from './contentExtraction'
import { splitLineBreaks } from './htmlBlocks'
import { markdownFrom, parseHtml } from './markdownConverter'

const convert = async (html: string) =>
  normalizeExtractedMarkdown(await markdownFrom(parseHtml(html), 'https://www.example.com/posts/article'))
const YOUTUBE = 'https://www.youtube.com/watch?v=aR97E7aKEgg'
const FRAME = '<iframe src="https://www.youtube.com/embed/aR97E7aKEgg"></iframe>'

describe('內嵌影片', () => {
  it.each([
    ['video', '<video controls src="../a%20b.mp4?x=1&amp;y=2"></video>', '[a b.mp4](https://www.example.com/a%20b.mp4?x=1&y=2)'],
    ['source', '<video src="blob:https://example.com/1"><source src="https://e.com/a.webm"><source src="https://e.com/a.mp4"></video>', '[a.mp4](https://e.com/a.mp4)'],
    ['iframe', '<iframe src="https://e.com/a.mp4"></iframe>', '[a.mp4](https://e.com/a.mp4)'],
    ['embed', '<embed src="https://e.com/a.mp4">', '[a.mp4](https://e.com/a.mp4)'],
    ['object', '<object data="https://e.com/a.mp4"></object>', '[a.mp4](https://e.com/a.mp4)'],
    ['YouTube', FRAME, YOUTUBE],
    ['延遲載入的 YouTube', FRAME.replace('src=', 'data-src='), YOUTUBE],
  ])('%s 自成一個段落', async (_name, html, expected) => {
    expect(await convert(`<p>前文 ${html} 後文</p>`)).toBe(`前文\n\n${expected}\n\n後文`)
    expect(await convert(`<div>前文</div>${html}<p>後文</p>`)).toBe(`前文\n\n${expected}\n\n後文`)
  })

  it.each(['<embed src="https://e.com/a.mp4">', '<object data="https://e.com/a.mp4"></object>'])('前後都是換行的 %s 不會遺失', async (html) => {
    const page = parseHtml(`<p>前文<br>${html}<br>後文</p>`)
    splitLineBreaks(page)
    expect(await markdownFrom(page, 'https://example.com/')).toBe('前文\n\n[a.mp4](https://e.com/a.mp4)\n\n後文')
  })

  it('作者自己打的清單裡只留連結', async () => {
    const page = parseHtml(`<p>影片<br>- ${FRAME}<br>- 說明</p>`)
    splitLineBreaks(page)
    expect(normalizeExtractedMarkdown(await markdownFrom(page, 'https://example.com/'))).toBe(`影片\n\n- [${YOUTUBE}](${YOUTUBE})\n- 說明`)
  })

  it('表格與清單裡只留連結，不打斷版面', async () => {
    expect(await convert(`<table><tr><th>影片</th><th>說明</th></tr><tr><td>${FRAME}</td><td>示範</td></tr></table>`)).toBe(
      `| 影片 | 說明 |\n| --- | --- |\n| [${YOUTUBE}](${YOUTUBE}) | 示範 |`,
    )
    expect(await convert(`<ul><li>看 ${FRAME}</li></ul>`)).toBe(`- 看 [${YOUTUBE}](${YOUTUBE})`)
  })

  it('引言裡留下可以點的連結', async () => {
    expect(await convert(`<blockquote><p>前文</p>${FRAME}</blockquote>`)).toBe(`> 前文\n> \n> [${YOUTUBE}](${YOUTUBE})`)
  })

  it('從 Google 文件貼上、整篇包在 b 裡的文章，影片留在原本的位置', async () => {
    const markdown = await convert(`<b><p>一</p><p>二</p>${FRAME}<p>三</p></b>`)
    expect(markdown.replace(/\*/g, '').trim().split(/\s+/)).toEqual(['一', '二', YOUTUBE, '三'])
  })

  it('連續影片與合併儲存格的表格不產生空行', async () => {
    const video = '<video src="https://e.com/a.mp4"></video>'
    const markdown = await convert(`<table><tr><td colspan="2">${video}${video}</td></tr><tr><td>1</td><td>2</td></tr></table>`)
    expect(markdown).toMatch(/^<table>[^\n]*<\/table>$/)
  })

  it('程式碼裡的範例與舊的分段標記維持原文', async () => {
    const sample = '&lt;video src="https://e.com/a.mp4"&gt;&lt;/video&gt;'
    expect(await convert(`<p>用 <code>${sample}${sample}</code></p>`)).toBe(
      '用 `<video src="https://e.com/a.mp4"></video><video src="https://e.com/a.mp4"></video>`',
    )
    expect(await convert('<p><code>HYDAYPARABREAK&lt;img src=x&gt;</code></p>')).toBe('`HYDAYPARABREAK<img src=x>`')
  })

  it('檔名的特殊字元不會變成標籤或提早結束連結', async () => {
    const markdown = await convert('<video src="https://e.com/%3Cimg%20src=x%3E%5C%5D(javascript:run()).mp4"></video>')
    expect(markdown).not.toMatch(/(?<!\\)<img|(?<!\\)\]\(javascript/)
  })

  it('其他影音平台維持原樣', async () => {
    const vimeo = '<iframe src="https://player.vimeo.com/video/12345"></iframe>'
    expect(await convert(vimeo)).toBe(vimeo)
  })
})
