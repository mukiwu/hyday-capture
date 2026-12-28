import { describe, expect, it } from 'vitest'
import { bareYouTubeLinks, mp4Video } from './videoEmbeds'

const PAGE = 'https://www.example.com/posts/article'

describe('mp4Video', () => {
  it('從候選中選第一個 HTTPS MP4，保留網址參數，檔名還原成可讀文字', () => {
    expect(
      mp4Video([null, 'blob:https://example.com/id', 'https://cdn.example.com/movie.webm', 'https://cdn.example.com/a%20b.mp4?token=1&x=2'], PAGE),
    ).toEqual({ url: 'https://cdn.example.com/a%20b.mp4?token=1&x=2', name: 'a b.mp4' })
  })

  it('依文章網址解析相對與省略協定的網址', () => {
    expect(mp4Video(['../media/demo.mp4'], PAGE)?.url).toBe('https://www.example.com/media/demo.mp4')
    expect(mp4Video(['//cdn.example.com/clip.mp4'], PAGE)?.url).toBe('https://cdn.example.com/clip.mp4')
  })

  it('HTTP 與其他格式不算可播放的影片', () => {
    for (const src of ['http://cdn.example.com/a.mp4', 'https://cdn.example.com/a.m4v', 'https://cdn.example.com/a.m3u8', 'https://cdn.example.com/lesson']) {
      expect(mp4Video([src], PAGE), src).toBeUndefined()
    }
  })
})

describe('bareYouTubeLinks', () => {
  it('自成一行的內嵌影片換成裸網址，保留開始時間', () => {
    expect(bareYouTubeLinks('前文\n\n![](https://youtu.be/aR97E7aKEgg?t=65)\n\n後文')).toBe(
      '前文\n\nhttps://www.youtube.com/watch?v=aR97E7aKEgg&t=65\n\n後文',
    )
  })

  it('一般圖片、影片縮圖、程式碼與一行之中的語法維持原樣', () => {
    for (const markdown of [
      '![圖](https://example.com/a.png)',
      '![縮圖](https://i.ytimg.com/vi/aR97E7aKEgg/hq720.jpg)',
      '寫法是 `![](https://www.youtube.com/watch?v=aR97E7aKEgg)` 這樣',
      '```\n![](https://www.youtube.com/watch?v=aR97E7aKEgg)\n```',
    ]) {
      expect(bareYouTubeLinks(markdown)).toBe(markdown)
    }
  })
})
