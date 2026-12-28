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

function youtubePage({ captions = true } = {}): string {
  const chapter = (title: string, ms: number) => ({
    chapterRenderer: { title: { simpleText: title }, timeRangeStartMillis: ms },
  })
  return `<html><head><title>示範影片 - YouTube</title></head><body>
    ${script('ytInitialPlayerResponse', {
      videoDetails: { videoId: VIDEO_ID, title: '示範影片', author: '示範頻道', shortDescription: '示範描述' },
      captions: captions && {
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
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}&pp=tracking`,
      html: youtubePage(),
      fetch: async (url) =>
        url.includes('/api/timedtext')
          ? new Response(
              '<transcript><text start="0" dur="5">第一句。</text><text start="90" dur="5">第二句。</text></transcript>',
            )
          : new Response('{}', { status: 500 }),
    })

    if (!response.ok) throw new Error(response.error)
    expect(response.data.contentMarkdown).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}`)
    const { markdown } = buildRawClipping({ extracted: response.data, now: new Date(2026, 0, 1) })
    expect(markdown).toContain(
      '## 章節\n\n' +
        `- [0:00](https://www.youtube.com/watch?v=${VIDEO_ID}&t=0) 開場\n` +
        `- [1:30](https://www.youtube.com/watch?v=${VIDEO_ID}&t=90) 重點整理`,
    )
  })

  it.each([
    ['提供格式時保留條列與粗體', '<ul><li><strong>重點</strong>說明</li></ul>', /^- +\*\*重點\*\*說明$/],
    ['沒有提供格式時改讀頁面文字', '<span></span>', /^示範段落/],
  ])('Notion 頁面%s，標題取網頁標題', async (_name, copied, expected) => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.notion.so/demo-1',
      html: `<html><head><title>示範筆記 | Notion</title><meta property="og:title" content="全站標題"></head>
        <body><div class="notion-page-content"><p>${'示範段落的文字。'.repeat(20)}</p></div></body></html>`,
      fetch: async () => new Response(''),
      prepare: (window) =>
        window.document.addEventListener('copy', (event) =>
          (event as unknown as ClipboardEvent).clipboardData?.setData('text/html', copied),
        ),
    })
    expect(response).toMatchObject({
      ok: true,
      data: { title: '示範筆記', contentMarkdown: expect.stringMatching(expected) },
    })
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

  describe('X 貼文', () => {
    const tweet = (author: string, id: string, text: string) =>
      `<div data-testid="cellInnerDiv"><article data-testid="tweet"><div data-testid="User-Name"><a href="/${author}">${author}</a><a href="/${author}">@${author}</a>
        <a href="/${author}/status/${id}"><time datetime="2026-12-28T00:00:00.000Z">12月28日</time></a></div><div data-testid="tweetText"><span>${text}</span></div></article></div>`
    const capture = async (path: string, ...tweets: string[]) => {
      const response = await extractFromPage(packaged, {
        url: `https://x.com/${path}`,
        html: `<html><head><title>X</title></head><body><main><section>${tweets.join('')}</section></main></body></html>`,
        fetch: async () => new Response('{}', { status: 500 }),
      })
      if (!response.ok) throw new Error(response.error)
      return response.data
    }

    it('保留原作者接續的串文，不存別人的留言', async () => {
      const thread = [tweet('demo', '1', '第一則'), tweet('demo', '2', '接續的第二則'), tweet('visitor', '3', '訪客的留言')]
      for (const path of ['demo/status/1', 'Demo/status/1?s=20', 'demo/status/2']) {
        const { contentMarkdown, author } = await capture(path, ...thread)
        expect(contentMarkdown, path).toMatch(/第一則[\s\S]*接續的第二則/)
        expect(contentMarkdown, path).not.toContain('訪客')
        expect(author, path).toContain('demo')
      }
    })

    it.each([
      ['引用了', '<div data-slot="embedded-tweet-frame"><a href="/visitor">visitor</a><a href="/visitor/status/9">舊貼文</a><div dir="auto" lang="zh">被引用的內容</div></div>'],
      ['內文連到', '<div dir="auto" lang="zh"><a href="https://x.com/visitor/status/9">舊貼文</a></div>'],
    ])('改版後的頁面：上一則%s回覆者的其他貼文時，仍不漏掉正在看的回覆', async (_name, link) => {
      const item = (author: string, id: string, text: string, rest = '') =>
        `<li><article><a href="/${author}">${author}</a><a href="/${author}/status/${id}">1 小時</a><div dir="auto" lang="zh">${text}</div>${rest}</article></li>`
      const { contentMarkdown } = await capture(
        'visitor/status/3',
        `<ul>${item('demo', '1', '原貼文', link)}${item('visitor', '3', '正在看的回覆')}</ul>`,
      )
      expect(contentMarkdown).toContain('正在看的回覆')
    })

    it('正在看的是一則回覆時，不漏掉那一則', async () => {
      const { contentMarkdown } = await capture('visitor/status/3', tweet('demo', '1', '原貼文'), tweet('visitor', '3', '正在看的回覆'))
      expect(contentMarkdown).toContain('正在看的回覆')
    })
  })

  it('YouTube 影片沒有字幕時，不把頁面上的其他內容當成逐字稿', async () => {
    const response = await extractFromPage(packaged, {
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      html: youtubePage({ captions: false }),
      fetch: async () => new Response('{}', { status: 500 }),
    })
    if (!response.ok) throw new Error(response.error)
    expect(response.data.transcriptMarkdown).toBeUndefined()
  })

  it('擷取途中自動播放下一支影片時，仍存開始擷取的那一支', async () => {
    let page: { happyDOM: { setURL(url: string): void } } | undefined
    const response = await extractFromPage(packaged, {
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      html: '<html><head><title>第一支影片 - YouTube</title></head><body></body></html>',
      fetch: async () => {
        page?.happyDOM.setURL('https://www.youtube.com/watch?v=aircAruvnKk')
        return new Response('{}')
      },
      prepare: (window) => (page = window),
    })
    expect(response).toMatchObject({
      ok: true,
      data: {
        url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
        title: '第一支影片',
        contentMarkdown: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      },
    })
  })

  it('不是 X 的網站讀不到正文時，不把網址送到 X', async () => {
    const requested: string[] = []
    await extractFromPage(packaged, {
      url: 'https://www.dropbox.com/article/1234567890?token=demo',
      html: '<html><head><title>空白頁</title></head><body></body></html>',
      fetch: async (url) => {
        requested.push(new URL(url).hostname)
        return new Response('{}', { status: 500 })
      },
    })
    expect(requested).toEqual([])
  })

  it('文章內嵌的 YouTube 影片以單獨一行的網址保留', async () => {
    const paragraph = '<p>這是示範文章的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)
    const response = await extractFromPage(packaged, {
      url: 'https://example.com/post',
      html: `<html><head><title>示範文章</title></head><body><article><h1>示範文章</h1>${paragraph}
        <iframe src="https://www.youtube.com/embed/${VIDEO_ID}"></iframe>${paragraph}</article></body></html>`,
      fetch: async () => new Response(''),
    })
    if (!response.ok) throw new Error(response.error)
    expect(response.data.contentMarkdown.split('\n')).toContain(`https://www.youtube.com/watch?v=${VIDEO_ID}`)
    expect(response.data.contentMarkdown).not.toContain('![')
  })

  const reelStory = (fields: object) => ({ attachments: [{ media: { id: '42' } }], ...fields })
  const json = (value: unknown) => `<script type="application/json">${JSON.stringify(value)}</script>`
  const reelCard = `<div><a href="/demo" aria-label="示範作者, see owner profile">示範作者</a>
    <span dir="auto">畫面卡片上的說明</span></div>`

  it('Reel 的資料分散在好幾份 script 時，合併出說明、作者與日期', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/reel/42',
      html: `<html><body>${json(reelStory({ actors: [{ name: '示範作者' }] }))}
        ${json(reelStory({ message: { text: '示範說明' }, creation_time: 1767225600 }))}${reelCard}</body></html>`,
      fetch: async () => new Response('<video></video>'),
    })
    expect(response).toMatchObject({
      ok: true,
      data: {
        title: '示範說明',
        author: '示範作者',
        published: '2026-01-01T00:00:00.000Z',
        contentMarkdown: 'https://www.facebook.com/reel/42\n\n示範說明',
      },
    })
  })

  it('Reel 的 script 沒有內容時，改讀畫面上的卡片', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/reel/42',
      html: `<html><body>${json({ id: '42', creation_story: {} })}${reelCard}</body></html>`,
      fetch: async () => new Response('<video></video>'),
    })
    expect(response).toMatchObject({ ok: true, data: { author: '示範作者', title: '畫面卡片上的說明' } })
  })

  it.each([
    ['播放清單', '<iframe src="https://www.youtube.com/embed/videoseries?list=PLdemo"></iframe>'],
    ['以參數指定的播放清單', '<iframe src="https://www.youtube-nocookie.com/embed?listType=playlist&amp;list=PLdemo"></iframe>'],
    ['頻道直播', '<iframe src="https://www.youtube.com/embed/live_stream?channel=UCdemo"></iframe>'],
    [
      '延遲載入的播放清單',
      '<iframe src="about:blank" data-src="https://www.youtube.com/embed/videoseries?list=PLdemo"></iframe>',
    ],
    ['以 lite-youtube 元件嵌入的播放清單', '<lite-youtube videoid="videoseries" params="list=PLdemo"></lite-youtube>'],
  ])('文章內嵌%s時照常擷取文章，只略過那個嵌入', async (_name, embed) => {
    const paragraph = '<p>這是示範文章的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)
    const response = await extractFromPage(packaged, {
      url: 'https://example.com/post',
      html: `<html><head><title>示範文章</title></head><body><article><h1>示範文章</h1>${paragraph}
        ${embed}<p>中段文字</p>
        <iframe src="https://www.youtube.com/embed/${VIDEO_ID}?list=PLdemo"></iframe>${paragraph}</article></body></html>`,
      fetch: async () => new Response(''),
    })
    if (!response.ok) throw new Error(response.error)
    const markdown = response.data.contentMarkdown
    expect(markdown).toContain('中段文字')
    expect(markdown.match(/https?:\S+/g)).toEqual([`https://www.youtube.com/watch?v=${VIDEO_ID}`])
    expect(markdown).not.toMatch(/!\[|<iframe/)
  })

  it('論壇主題由站台專用擷取器處理時，同樣略過內嵌的播放清單', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://forum.example.com/t/demo/123',
      html: `<html><head><title>示範主題</title><meta name="generator" content="Discourse 3.0"></head><body>
        <div class="topic-post" data-post-number="1"><article data-post-id="1"><div class="names"><a>示範作者</a></div>
        <div class="cooked"><p>主題內文</p><iframe src="https://www.youtube.com/embed/videoseries?list=PLdemo"></iframe></div></article></div></body></html>`,
      fetch: async () => new Response(''),
    })
    if (!response.ok) throw new Error(response.error)
    expect(response.data.contentMarkdown).toContain('主題內文')
    expect(response.data.contentMarkdown).not.toMatch(/youtube|!\[|<iframe/)
  })

  describe('頁面上有使用者可以編輯的內容', () => {
    const TEXT = '第一行\n\n第二行<br>第三行<img src="https://example.com/a.png" srcset="https://example.com/a.png 1x">'
    const LAZY = '<p><img alt="圖" src="data:image/gif;base64,R0lGOD"><noscript><img alt="圖" src="https://example.com/a.png"></noscript></p>'
    const PRE = 'style="white-space: pre-wrap;"'
    const paragraph = '<p>這是示範文章的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)

    it.each([
      ['contenteditable', `<div id="editor" contenteditable="true" ${PRE}>${TEXT}${LAZY}</div>`],
      ['空的 contenteditable', `<div id="editor" contenteditable ${PRE}>${TEXT}</div>`],
      ['plaintext-only', `<div id="editor" contenteditable="plaintext-only" ${PRE}>${TEXT}</div>`],
      ['編輯器裡不可編輯的部分', `<div id="editor" contenteditable="true"><div contenteditable="false" ${PRE}>${TEXT}</div></div>`],
      ['textarea', `<textarea id="editor" ${PRE}>第一行\n\n第二行</textarea>`],
      ['role=textbox', `<div id="editor" role="textbox" ${PRE}>${TEXT}</div>`],
      ['designMode', `<div id="editor" ${PRE}>${TEXT}</div>`],
      [
        '編輯器本身就是貼文',
        `<article id="editor" contenteditable="true" ${PRE}><a href="/post">1 分鐘</a>${TEXT}${'夠長的貼文內容。'.repeat(20)}</article>`,
      ],
    ])('%s：擷取整頁或選取內容時完全不改動', async (name, editor) => {
      for (const type of ['HYDAY_EXTRACT', 'HYDAY_EXTRACT_SELECTION'] as const) {
        const changes: string[] = []
        const response = await extractFromPage(packaged, {
          url: 'https://example.com/post',
          html: `<html><head><title>示範文章</title></head><body><main><div id="text">${paragraph}</div>${editor}</main></body></html>`,
          fetch: async () => new Response(''),
          message: { type },
          prepare: (window) => {
            if (name === 'designMode') Object.assign(window.document, { designMode: 'on' })
            new window.MutationObserver((records) => {
              for (const record of records) changes.push(`${record.type} ${record.attributeName ?? ''}`)
            }).observe(window.document.getElementById('editor')!, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            })
            window.getSelection()!.selectAllChildren(window.document.getElementById('text')!)
          },
        })
        expect(response.ok).toBe(true)
        expect(changes, type).toEqual([])
      }
    })

    it.each([
      ['編輯器在文章裡', (editor: string) => `<article>${editor}</article>`],
      ['文章在編輯器裡', (editor: string) => `<div contenteditable="true"><article>${editor}</article></div>`],
    ])('Medium 的草稿完全不改動：%s', async (_name, wrap) => {
      const draft = '<div contenteditable="true"><p>Share</p><p>Dec 28, 2026</p><div><a href="https://medium.com/plans">方案</a></div><p>草稿內容</p></div>'
      const body = `<main>${wrap(draft)}${paragraph}</main>`
      const changes: string[] = []
      const response = await extractFromPage(packaged, {
        url: 'https://medium.com/p/demo/edit',
        html: `<html><head><title>草稿</title><meta property="og:site_name" content="Medium"></head><body>${body}</body></html>`,
        fetch: async () => new Response(''),
        prepare: (window) => {
          const editor = window.document.querySelector('[contenteditable]')!
          new window.MutationObserver(() => changes.push(editor.innerHTML)).observe(editor, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          })
        },
      })
      expect(response.ok).toBe(true)
      expect(changes).toEqual([])
    })

    it('已發佈的 Medium 文章由專用擷取器處理，頁面上的文字不消失', async () => {
      const changes: string[] = []
      const response = await extractFromPage(packaged, {
        url: 'https://medium.com/@demo/post-1',
        html: `<html><head><title>網頁標題 | Medium</title><meta property="og:site_name" content="Medium"></head><body>
          <article><h1 data-testid="storyTitle">文章標題</h1><a data-testid="authorName">示範作者</a><p>Listen</p>${paragraph}</article></body></html>`,
        fetch: async () => new Response(''),
        prepare: (window) =>
          new window.MutationObserver((records) => changes.push(...records.map(({ type }) => type))).observe(
            window.document.body,
            { subtree: true, childList: true, attributes: true, characterData: true },
          ),
      })
      expect(response).toMatchObject({ ok: true, data: { title: '文章標題', author: '示範作者' } })
      expect(JSON.stringify(response)).not.toContain('Listen')
      expect(changes).toEqual([])
    })

    it('唯讀的 role=textbox 不是編輯器，分段照常', async () => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/post',
        html: `<html><head><title>示範文章</title></head><body><article>${paragraph}
          <div role="textbox" contenteditable="false" ${PRE}>甲段\n\n乙段</div></article></body></html>`,
        fetch: async () => new Response(''),
      })
      expect(response).toMatchObject({ ok: true, data: { contentMarkdown: expect.stringContaining('甲段\n\n乙段') } })
    })

    it('一般內容的分段不受影響', async () => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/post',
        html: `<html><head><title>示範文章</title></head><body><article>${paragraph}<div ${PRE}>甲段\n\n乙段</div><p>丙<br>丁</p></article>
          <div contenteditable="true" ${PRE}>草稿一\n\n草稿二</div></body></html>`,
        fetch: async () => new Response(''),
      })
      expect(response).toMatchObject({ ok: true, data: { contentMarkdown: expect.stringMatching(/甲段\n\n乙段\n\n丙\n\n丁/) } })
    })
  })

  it('文章裡有網址無效的嵌入時，照常擷取文章', async () => {
    const paragraph = '<p>這是示範文章的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)
    const response = await extractFromPage(packaged, {
      url: 'https://example.com/post',
      html: `<html><head><title>示範文章</title></head><body><article><h1>示範文章</h1>${paragraph}
        <iframe src="https://"></iframe><iframe src="//www.youtube.com/embed/videoseries?list=PLdemo"></iframe>${paragraph}</article></body></html>`,
      fetch: async () => new Response(''),
    })
    if (!response.ok) throw new Error(response.error)
    expect(response.data.contentMarkdown).toContain('這是示範文章的段落')
    expect(response.data.contentMarkdown).not.toContain('videoseries')
  })
})
