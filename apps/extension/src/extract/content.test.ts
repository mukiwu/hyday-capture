import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRawClipping } from '@hyday-capture/organize-engine'
import { extractFromPage, packageExtension, removePackage, type Packaged } from './packagedContentScript'

let packaged: Packaged
beforeAll(async () => {
  packaged = await packageExtension()
}, 60_000)
afterAll(() => removePackage(packaged))

const VIDEO_ID = 'aR97E7aKEgg'
const script = (name: string, value: unknown) => `<script>var ${name} = ${JSON.stringify(value)};</script>`

function youtubePage(): string {
  const chapter = (title: string, ms: number) => ({
    chapterRenderer: { title: { simpleText: title }, timeRangeStartMillis: ms },
  })
  return `<html><head><title>示範影片 - YouTube</title></head><body>
    ${script('ytInitialPlayerResponse', {
      videoDetails: { videoId: VIDEO_ID, title: '示範影片', author: '示範頻道', shortDescription: '示範描述' },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=demo', languageCode: 'zh-TW' }],
        },
      },
    })}
    ${script('ytInitialData', {
      currentVideoEndpoint: { watchEndpoint: { videoId: VIDEO_ID } },
      playerOverlays: { playerOverlayRenderer: { decoratedPlayerBarRenderer: { decoratedPlayerBarRenderer: {
        playerBar: { multiMarkersPlayerBarRenderer: { markersMap: [
          { value: { chapters: [chapter('開場', 0), chapter('重點整理', 90_000)] } },
        ] } },
      } } } },
    })}
    <p>推薦影片與留言</p></body></html>`
}

describe('打包後的 content script', () => {
  it('YouTube 影片有章節時，筆記帶章節大綱', async () => {
    const response = await extractFromPage(packaged, {
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      html: youtubePage(),
      fetch: async (url) =>
        url.includes('/api/timedtext')
          ? new Response(
              '<transcript><text start="0" dur="5">第一句。</text><text start="90" dur="5">第二句。</text></transcript>',
            )
          : new Response('{}', { status: 500 }),
    })

    if (!response.ok) throw new Error(response.error)
    const { markdown } = buildRawClipping({ extracted: response.data, now: new Date(2026, 0, 1) })
    expect(markdown).toContain(
      '## 章節\n\n' +
        `- [0:00](https://www.youtube.com/watch?v=${VIDEO_ID}&t=0) 開場\n` +
        `- [1:30](https://www.youtube.com/watch?v=${VIDEO_ID}&t=90) 重點整理`,
    )
  })

  it('X 頁面讀不到貼文時，不把貼文網址送到第三方 fxtwitter', async () => {
    const requested: string[] = []
    const response = await extractFromPage(packaged, {
      url: 'https://x.com/example/status/1234567890123456789',
      html: '<html><head><title>X</title></head><body></body></html>',
      fetch: async (url) => {
        requested.push(new URL(url).hostname)
        return Response.json({
          author_name: '示範帳號',
          author_url: 'https://twitter.com/example',
          html: '<blockquote><p>示範貼文內容</p></blockquote>',
          tweet: { text: '第三方回覆的內容', author: { screen_name: 'example' } },
        })
      },
    })

    expect(requested).toEqual(['publish.twitter.com'])
    expect(response).toMatchObject({ ok: true, data: { contentMarkdown: '示範貼文內容' } })
  })
})
