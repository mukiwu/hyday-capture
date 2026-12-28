import { describe, expect, it } from 'vitest'
import { convertVideoEmbedsToMarkdown } from './videoEmbeds'

describe('convertVideoEmbedsToMarkdown', () => {
  it('把 HTTPS MP4 video src 改成 Hyday 影片 Markdown', () => {
    expect(
      convertVideoEmbedsToMarkdown('<video controls src="https://example.com/path/xxx.mp4"></video>'),
    ).toBe('[xxx.mp4](https://example.com/path/xxx.mp4)')
  })

  it('檔名的特殊字元不會變成標籤或提早結束連結', () => {
    const label = (name: string) =>
      convertVideoEmbedsToMarkdown(`<video src="https://example.com/${name}.mp4"></video>`).split('](https://example.com/')[0]
    expect(label('%3Cimg%20src%3Dx%3E')).toBe('[\\<img src=x>.mp4')
    expect(label('x%5C%5D(javascript:run())')).toBe('[x\\\\\\](javascript:run()).mp4')
    expect(label('a%0A%0Ab')).toBe('[a b.mp4')
  })

  it('從所有 source 候選中選第一個 HTTPS MP4，並保留網址參數', () => {
    expect(
      convertVideoEmbedsToMarkdown(
        '<video src="blob:https://example.com/id"><source src="https://cdn.example.com/movie.webm"><source type="video/mp4" src="https://cdn.example.com/a%20b.mp4?token=1&amp;x=2"></video>',
      ),
    ).toBe('[a b.mp4](https://cdn.example.com/a%20b.mp4?token=1&x=2)')
  })

  it('依文章網址解析相對與 protocol-relative MP4 網址', () => {
    const sourceUrl = 'https://www.example.com/posts/article'
    const input = [
      '<video src="../media/demo.mp4"></video>',
      '<embed src="//cdn.example.com/video/clip.mp4">',
    ].join('\n')
    expect(convertVideoEmbedsToMarkdown(input, sourceUrl)).toBe(
      '[demo.mp4](https://www.example.com/media/demo.mp4)\n[clip.mp4](https://cdn.example.com/video/clip.mp4)',
    )
  })

  it('支援直接指向 HTTPS MP4 的 iframe、embed 與 object', () => {
    const input = [
      '<iframe src="https://cdn.example.com/one.mp4"></iframe>',
      '<embed src="https://cdn.example.com/two.mp4">',
      '<object data="https://cdn.example.com/three.mp4"></object>',
    ].join('\n')
    expect(convertVideoEmbedsToMarkdown(input)).toBe(
      '[one.mp4](https://cdn.example.com/one.mp4)\n' +
        '[two.mp4](https://cdn.example.com/two.mp4)\n' +
        '[three.mp4](https://cdn.example.com/three.mp4)',
    )
  })

  it('把 YouTube iframe 改成 Hyday 能辨識的 canonical 裸網址', () => {
    expect(
      convertVideoEmbedsToMarkdown(
        '<iframe src="https://www.youtube.com/embed/aR97E7aKEgg?start=65&amp;rel=0" allowfullscreen></iframe>',
      ),
    ).toBe('https://www.youtube.com/watch?v=aR97E7aKEgg&t=65')
  })

  it('抽取器換成圖片語法的 YouTube 內嵌影片，還原成單獨一行的 canonical 裸網址', () => {
    expect(
      convertVideoEmbedsToMarkdown(
        '前文\n\n![](https://www.youtube.com/watch?v=aR97E7aKEgg)\n\n中段 ![示範](https://youtu.be/aR97E7aKEgg?t=65 "標題") 後文',
      ),
    ).toBe(
      '前文\n\nhttps://www.youtube.com/watch?v=aR97E7aKEgg\n\n中段 \nhttps://www.youtube.com/watch?v=aR97E7aKEgg&t=65\n 後文',
    )
  })

  it('表格裡的內嵌影片只換成網址，不加換行打斷表格', () => {
    expect(
      convertVideoEmbedsToMarkdown('| 影片 | 說明 |\n| --- | --- |\n| ![](https://youtu.be/aR97E7aKEgg) | 示範 |'),
    ).toBe('| 影片 | 說明 |\n| --- | --- |\n| https://www.youtube.com/watch?v=aR97E7aKEgg | 示範 |')
  })

  it('不改寫行內程式碼裡的圖片語法範例', () => {
    const input = '寫法是 `![](https://www.youtube.com/watch?v=aR97E7aKEgg)` 這樣'
    expect(convertVideoEmbedsToMarkdown(input)).toBe(input)
  })

  it('一般圖片與 YouTube 縮圖維持圖片語法', () => {
    const input = '![圖](https://example.com/a.png)\n![縮圖](https://i.ytimg.com/vi/aR97E7aKEgg/hq720.jpg)'
    expect(convertVideoEmbedsToMarkdown(input)).toBe(input)
  })

  it('HTTP、非 MP4 與只有 type 提示的來源維持原 HTML', () => {
    const input = [
      '<video src="http://cdn.example.com/insecure.mp4"></video>',
      '<video src="https://cdn.example.com/movie.m4v"></video>',
      '<video src="https://cdn.example.com/movie.webm"></video>',
      '<video src="https://cdn.example.com/movie.ogv"></video>',
      '<video src="https://cdn.example.com/movie.ogg"></video>',
      '<video src="https://cdn.example.com/movie.mov"></video>',
      '<video src="https://cdn.example.com/movie.m3u8"></video>',
      '<embed type="video/mp4" src="https://media.example.com/download/lesson">',
    ].join('\n')
    expect(convertVideoEmbedsToMarkdown(input)).toBe(input)
  })

  it('Vimeo 與僅帶影片提示的 iframe 維持原 HTML', () => {
    const input = [
      '<iframe src="https://player.vimeo.com/video/12345" allowfullscreen></iframe>',
      '<iframe title="教學影片" src="https://media.example.com/embed/lesson"></iframe>',
    ].join('\n')
    expect(convertVideoEmbedsToMarkdown(input)).toBe(input)
  })

  it('讓轉換結果單獨佔一行', () => {
    expect(
      convertVideoEmbedsToMarkdown(
        '前文 <video src="https://cdn.example.com/demo.mp4"></video> 後文',
      ),
    ).toBe('前文 \n[demo.mp4](https://cdn.example.com/demo.mp4)\n 後文')
  })

  it('不改寫程式碼圍籬裡的 HTML 範例', () => {
    const input = '```html\n<video src="https://example.com/demo.mp4"></video>\n```'
    expect(convertVideoEmbedsToMarkdown(input)).toBe(input)
  })
})
