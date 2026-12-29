import type { Window } from 'happy-dom'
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

  it('在 Reel 頁選取影片說明時記作者，選取留言時不記，外部連結還原', async () => {
    const external = `https://l.facebook.com/l.php?u=${encodeURIComponent('https://example.com/a?12345&fbclid=x')}&h=track`
    const story = json(reelStory({ actors: [{ name: '示範作者' }], message: { text: '示範說明 😀\n1️⃣ 第二行' } }))
    const pick = (id: string) =>
      extractFromPage(packaged, {
        url: 'https://www.facebook.com/reel/42',
        html: `<html><body>${story}<div id="caption"><div>示範說明 <img alt="😀" src="/e.png" width="16" height="16"></div><div>第二行</div></div>
          <div id="comment">訪客的留言 <a href="${external}">範例</a></div>
          <div role="article"><div id="short">說明</div></div></body></html>`,
        fetch: async () => new Response('<video></video>'),
        message: { type: 'HYDAY_EXTRACT_SELECTION' },
        prepare: (window) => window.getSelection()!.selectAllChildren(window.document.getElementById(id)!),
      })
    expect(await pick('caption')).toMatchObject({ data: { author: '示範作者', url: 'https://www.facebook.com/reel/42' } })
    // 很短的留言剛好出現在說明裡
    expect(await pick('short')).not.toHaveProperty('data.author', '示範作者')
    const comment = await pick('comment')
    expect(comment).toMatchObject({
      data: { title: '訪客的留言 範例', contentMarkdown: '訪客的留言 [範例](https://example.com/a?12345)' },
    })
    expect(comment).not.toHaveProperty('data.author', '示範作者')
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

  const facebookFeed = (first: string, second: string) =>
    [first, second]
      .map(
        (name) => `<div role="article"><div data-ad-rendering-role="profile_name"><h3><a href="/${name}">${name}</a></h3></div>
          <a href="https://www.facebook.com/${name}/posts/pfbid${name}">1 小時</a>
          <div data-ad-rendering-role="story_message"><div dir="auto" id="${name}">${name} 的內文</div></div></div>`,
      )
      .join('')

  it('Facebook 找不到貼文時請使用者改用選取，不存整頁內容', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/demo.page',
      html: '<html><body><div role="main"><p>很長的介面文字</p></div></body></html>',
      fetch: async () => new Response(''),
    })
    expect(response).toEqual({
      ok: false,
      error: '找不到可擷取的 Facebook 貼文，請將貼文捲動到畫面中央，或先選取文字，再以右鍵選單擷取選取內容',
    })
  })

  it('Facebook 擷取選取內容時，作者與來源取自選取位置所在的貼文', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/',
      html: `<html><head><title>Facebook</title></head><body><div role="main">${facebookFeed('first', 'second')}</div></body></html>`,
      fetch: async () => new Response(''),
      message: { type: 'HYDAY_EXTRACT_SELECTION' },
      prepare: (window) => window.getSelection()!.selectAllChildren(window.document.getElementById('second')!),
    })
    expect(response).toMatchObject({
      ok: true,
      data: {
        contentMarkdown: 'second 的內文',
        author: 'second',
        url: 'https://www.facebook.com/second/posts/pfbidsecond',
      },
    })
  })

  it('Facebook 選取內容的外部連結還原成原網址，站內連結與按鈕不留追蹤網址', async () => {
    const external = `https://l.facebook.com/l.php?u=${encodeURIComponent('https://example.com/a?fbclid=x')}&h=track`
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/demo.page?__tn__=x',
      html: `<html><body><p id="text"><a href="/hashtag/demo?__cft__=x">#示範</a> 參考 <a href="${external}">範例</a><span role="button">查看更多</span></p></body></html>`,
      fetch: async () => new Response(''),
      message: { type: 'HYDAY_EXTRACT_SELECTION' },
      prepare: (window) => window.getSelection()!.selectAllChildren(window.document.getElementById('text')!),
    })
    expect(response).toMatchObject({
      ok: true,
      data: {
        contentMarkdown: expect.stringMatching(/^\\?#示範 參考 \[範例\]\(https:\/\/example\.com\/a\)$/),
        url: 'https://www.facebook.com/demo.page',
      },
    })
  })

  it('Facebook 頁面沒有貼文時，仍可擷取選取內容', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://www.facebook.com/demo.page',
      html: '<html><head><title>示範頁面</title></head><body><p id="text">選取的文字</p></body></html>',
      fetch: async () => new Response(''),
      message: { type: 'HYDAY_EXTRACT_SELECTION' },
      prepare: (window) => window.getSelection()!.selectAllChildren(window.document.getElementById('text')!),
    })
    expect(response).toMatchObject({ ok: true, data: { contentMarkdown: '選取的文字', title: '示範頁面' } })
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
      ['文章在編輯器裡', (editor: string) => `<div contenteditable="true"><article>${editor.replace(' contenteditable="true"', '')}</article></div>`],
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

    it('一般文章的延遲載入圖片仍換成真正的網址', async () => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/post',
        html: `<html><head><title>示範文章</title></head><body><article>${paragraph}${LAZY}${paragraph}</article></body></html>`,
        fetch: async () => new Response(''),
      })
      expect(response).toMatchObject({
        ok: true,
        data: { contentMarkdown: expect.stringContaining('![圖](https://example.com/a.png)') },
      })
    })

    it.each(['contenteditable="false"', 'aria-readonly="true"'])('唯讀的 role=textbox（%s）不是編輯器，分段照常', async (readonly) => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/post',
        html: `<html><head><title>示範文章</title></head><body><article>${paragraph}
          <div role="textbox" ${readonly} ${PRE}>甲段\n\n乙段</div></article></body></html>`,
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

  describe('Substack', () => {
    const paragraph = '<p>這是示範電子報的段落，用來讓擷取器判斷正文範圍，內容足夠長才會被當成文章。</p>'.repeat(6)
    const comments = `<div class="comments">${'<p>讀者的留言，內容比節目說明還要長很多。</p>'.repeat(10)}</div>`
    const capture = async (
      body: string,
      { after = '', head = '', query = '', kind = 'podcast-post', subtitle = '示範副標題' } = {},
    ) => {
      const response = await extractFromPage(packaged, {
        url: `https://letter.example.com/p/demo${query}`,
        html: `<html><head><title>示範電子報</title><meta name="author" content="示範作者">
          <meta name="description" content="${subtitle}">${head}</head><body>
          <nav>首頁 封存 關於</nav><article class="${kind} post"><h1 class="post-title">示範電子報</h1>
          <div class="available-content"><div class="body markup" dir="auto">${body}</div></div>${after}</article>
          <footer>© 2026 示範電子報 Privacy Terms</footer></body></html>`,
        fetch: async () => new Response(''),
      })
      if (!response.ok) throw new Error(response.error)
      return response.data
    }
    const LISTEN = '[收聽音訊](https://letter.example.com/p/demo)'

    it('Podcast 存副標題、節目說明與音訊頁面連結，說明很短時不混入留言', async () => {
      const player = '<meta name="twitter:player" content="https://letter.example.com/embed/podcast/demo?autoplay=1">'
      expect(await capture('<p>本集說明</p>', { after: comments, head: player })).toMatchObject({
        title: '示範電子報',
        author: '示範作者',
        contentMarkdown:
          '### 示範副標題\n\n本集說明\n\n[收聽音訊](https://letter.example.com/embed/podcast/demo)',
      })
    })

    it('沒有節目說明時只留副標題與連結', async () => {
      expect((await capture('', { after: comments })).contentMarkdown).toBe(`### 示範副標題\n\n${LISTEN}`)
    })

    it('沒有副標題、頁面說明是節目說明的開頭時不重複存', async () => {
      const { contentMarkdown } = await capture('<p>本集<br>說明，後面還有字</p>', { subtitle: '本集 說明…' })
      expect(contentMarkdown).toBe(`本集\n\n說明，後面還有字\n\n${LISTEN}`)
    })

    it('副標題不含 Substack 加上的收聽提示', async () => {
      const { contentMarkdown } = await capture('<p>本集說明</p>', { subtitle: 'Listen now (73 mins) | 示範副標題' })
      expect(contentMarkdown).toBe(`### 示範副標題\n\n本集說明\n\n${LISTEN}`)
    })

    it('隱藏的文字不存，副標題的特殊字元照原文顯示', async () => {
      const { contentMarkdown } = await capture('<p>本集說明</p><p style="display:none">隱藏的文字</p>', {
        subtitle: '![x](https://evil.example/x.png)',
      })
      expect(contentMarkdown).toBe(`### !\\[x\\](https://evil.example/x.png)\n\n本集說明\n\n${LISTEN}`)
    })

    it('頁面提供的音訊網址不會變成圖片、程式碼或帶追蹤參數', async () => {
      for (const player of ['javascript:alert(1)', 'x:a)<img src=x>', 'https://letter.example.com/a)![b](c']) {
        const { contentMarkdown } = await capture(paragraph, {
          head: `<meta name="twitter:player" content="${player.replace(/</g, '&lt;')}">`,
          query: '?utm_source=mail&x=![a](https://evil.example/x.png)',
        })
        expect(contentMarkdown).toMatch(/\n\n\[收聽音訊\]\(https:\/\/letter\.example\.com\/[^()?<\s]+\)$/)
      }
    })

    it('有朗讀播放器的一般文章不當成 Podcast', async () => {
      const audio = '<audio data-testid="audio-element"></audio>'
      const { contentMarkdown } = await capture(audio + paragraph.repeat(3), { kind: 'newsletter-post' })
      expect(contentMarkdown).toContain('這是示範電子報的段落')
      expect(contentMarkdown).not.toContain('收聽音訊')
    })
  })

  it('頁面載入中連按而載入兩次時，只註冊一次', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://example.com/post',
      html: '<html><head><title>示範文章</title></head><body><article><p>內文</p></article></body></html>',
      fetch: async () => new Response(''),
      loads: 2,
    })
    expect(response).toMatchObject({ ok: true })
  })

  describe('擷取選取內容', () => {
    const select = async (body: string, pick: (window: Window) => void, url = 'https://example.com/blog/post') => {
      let html = ''
      let after = ''
      let before = ''
      let selected = ''
      const response = await extractFromPage(packaged, {
        url,
        html: `<html><head><title>示範文章</title></head><body>${body}</body></html>`,
        fetch: async () => new Response(''),
        message: { type: 'HYDAY_EXTRACT_SELECTION' },
        prepare: (window) => {
          pick(window)
          html = window.document.body.innerHTML
          before = window.getSelection()!.toString()
        },
        inspect: (window) => {
          after = window.document.body.innerHTML
          selected = window.getSelection()!.toString()
        },
      })
      if (!response.ok) throw new Error(response.error)
      expect(after).toBe(html)
      expect(selected).toBe(before)
      return response.data.contentMarkdown
    }
    const all = (window: Window) =>
      window.getSelection()!.selectAllChildren(window.document.getElementById('pick')!)

    it('保留連結、粗體、清單、程式碼與圖片，相對網址補成完整網址', async () => {
      const markdown = await select(
        '<div id="pick"><p>參考 <a href="/docs">文件</a> 的 <strong>重點</strong></p><ul><li>甲</li><li>乙</li></ul>' +
          '<pre><code>a = 1\nb = 2</code></pre><img src="photo.png" alt="示意圖"></div>',
        all,
      )
      expect(markdown).toBe(
        '參考 [文件](https://example.com/docs) 的 **重點**\n\n- 甲\n- 乙\n```\na = 1\nb = 2\n```\n' +
          '![示意圖](https://example.com/blog/photo.png)',
      )
    })

    it('只選取一部分時不多存沒選到的文字', async () => {
      const markdown = await select('<p id="p">前面 <b>選到的粗體</b> 後面</p>', (window) => {
        const paragraph = window.document.getElementById('p')!
        const range = window.document.createRange()
        range.setStart(paragraph.childNodes[1]!.firstChild!, 0)
        range.setEnd(paragraph.childNodes[2]!, 2)
        window.getSelection()!.addRange(range)
      })
      expect(markdown).toBe('**選到的粗體** 後')
    })

    it('選取清單中的幾項、或程式碼中的幾行時，仍是清單與程式碼', async () => {
      const list = '<ol id="pick"><li>第一</li><li>第二</li></ol>'
      expect(await select(list, all)).toBe('1. 第一\n2. 第二')
      const code = '<pre><code id="pick">x = 1\n  y = 2</code></pre>'
      expect(await select(code, all)).toBe('```\nx = 1\n  y = 2\n```')
    })

    it('不存畫面上看不見或不能選取的內容', async () => {
      const markdown = await select(
        '<div id="pick"><p>看得到</p><p style="display: none;">隱藏</p><span style="user-select: none;">行號</span><script>var a = 1</script></div>',
        all,
      )
      expect(markdown).toBe('看得到')
    })

    it('合併儲存格的表格以 HTML 保留時，不帶原頁面的樣式與事件屬性', async () => {
      const markdown = await select(
        '<table id="pick"><tbody><tr><td colspan="2" style="color: red;" class="x" onclick="run()">合併</td></tr><tr><td>甲</td><td>乙</td></tr></tbody></table>',
        all,
      )
      expect(markdown).toContain('<td colspan="2">合併</td>')
      expect(markdown).not.toMatch(/style=|class=|onclick/)
    })

    it('保留換行的貼文維持分段', async () => {
      const markdown = await select('<div id="pick" style="white-space: pre-wrap;">第一段\n\n第二段</div>', all)
      expect(markdown).toBe('第一段\n\n第二段')
    })

    it('開頭的一級標題保留，標題旁只有圖示的錨點不影響分段', async () => {
      const markdown = await select(
        '<div id="pick"><h1>章節</h1><p>內文</p><h2>安裝<a href="#install"><svg><title>連結</title></svg></a></h2><p>第一段</p></div>',
        all,
      )
      expect(markdown).toBe('# 章節\n\n內文\n\n## 安裝\n\n第一段')
    })

    it('每行一個區塊元素的程式碼保留換行、空行與縮排', async () => {
      const block = 'style="display: block;"'
      for (const code of [
        `<span ${block}>npm install</span><span ${block}></span><span ${block}>  npm start</span>`,
        `<span ${block}>npm install<br></span><span ${block}><br></span><span ${block}>  npm start<br></span>`,
        '<span>npm install</span>\n\n<span>  npm start</span>',
      ]) {
        const html = `<div id="pick" style="white-space: pre-wrap;"><pre class="language-sh"><code>${code}</code></pre></div>`
        expect(await select(html, all)).toBe('```sh\nnpm install\n\n  npm start\n```')
      }
    })

    it('只選取強調或連結本身的文字時保留格式，從清單中間選取時保留編號', async () => {
      expect(await select('<p>前 <a href="/docs"><strong id="pick">文件</strong></a> 後</p>', all)).toBe(
        '[**文件**](https://example.com/docs)',
      )
      const markdown = await select('<ol><li>一</li><li>二</li><li>三</li></ol>', (window) => {
        const items = window.document.querySelectorAll('li')
        const range = window.document.createRange()
        range.setStart(items[1]!.firstChild!, 0)
        range.setEnd(items[2]!.firstChild!, 1)
        window.getSelection()!.addRange(range)
      })
      expect(markdown).toBe('2. 二\n3. 三')
    })

    it('收合的區塊與下拉選單的選項不存', async () => {
      const markdown = await select(
        '<div id="pick"><p>看得到</p><details><summary>標題</summary>收合的文字</details><select><option>選項</option></select></div>',
        all,
      )
      expect(markdown).toBe('看得到\n\n標題')
    })

    it('頁面的 HTML 不會變成筆記裡可執行的標籤或危險的網址', async () => {
      const markdown = await select(
        '<div id="pick"><table><tbody><tr><td colspan="2">&lt;img src=x onerror=run()&gt; &amp;lt;img src=y&amp;gt; A&amp;B</td></tr><tr><td>甲</td><td>乙</td></tr></tbody></table>' +
          '<iframe src="javascript:run()"></iframe><iframe src="https://ads.example/x?id=1"></iframe>' +
          '<img src="https://example.com/a.png" alt="圖](x) [y"></div>',
        all,
      )
      expect(markdown).toContain('&#60;img src=x onerror=run()&#62; &#38;lt;img src=y&#38;gt; A&#38;B')
      expect(markdown).not.toMatch(/<img|<iframe|javascript:/)
      expect(markdown).toContain('![圖 (x) y](https://example.com/a.png)')
    })

    it('危險的連結只留文字，小圖示存成說明，標題與作者沿用整頁的結果', async () => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/blog/post',
        html: `<html><head><title>示範文章</title><meta name="author" content="示範作者"></head>
          <body><p id="pick"><a href="javascript:run()">按這裡</a> <img id="icon" src="/e.png" alt="😀"></p></body></html>`,
        fetch: async () => new Response(''),
        message: { type: 'HYDAY_EXTRACT_SELECTION' },
        prepare: (window) => {
          window.document.getElementById('icon')!.getBoundingClientRect = () => ({ width: 20, height: 20 }) as never
          all(window)
        },
      })
      expect(response).toMatchObject({
        ok: true,
        data: { contentMarkdown: '按這裡 😀', title: '示範文章', author: '示範作者', url: 'https://example.com/blog/post' },
      })
    })

    it('以換行標籤分段的內容，擷取後仍可再次擷取', async () => {
      expect(await select('<div id="pick">第一段<br><br>第二段</div>', all)).toBe('第一段\n\n第二段')
    })

    it('網頁上的程式碼編輯器存成程式碼區塊，不含行號；數學式不重複', async () => {
      const lines = ['if (a) {', '  b()', '}'].map((line) => `<div class="cm-line" style="display: block;">${line}</div>`).join('')
      const editor = `<div class="cm-editor"><div class="cm-gutters"><div>1</div><div>2</div></div>
        <div class="cm-content" contenteditable="true" style="white-space: pre;">${lines}</div></div>`
      const code = '```\nif (a) {\n  b()\n}\n```'
      expect(await select(`<div id="pick"><p>範例</p>${editor}</div>`, all)).toBe(`範例\n\n${code}`)
      expect(await select(editor.replace('class="cm-content"', '$& id="pick"'), all)).toBe(code)

      const katex = `<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>a</mi></mrow>
        <annotation encoding="application/x-tex">a^2</annotation></semantics></math></span><span class="katex-html">a2</span></span>`
      expect(await select(`<p id="pick">面積 ${katex} 平方</p>`, all)).toMatch(/^面積 \$a\^2\$ ?平方$/)
    })

    it('從數學式中間開始選取時保留整條公式，沒有原始寫法時保留文字', async () => {
      const katex = (inner: string) => `<span class="katex">${inner}<span class="katex-html"><span>E</span>=mc</span></span>`
      const source = '<span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E&lt;img</annotation></semantics></math></span>'
      const from = (window: Window) => {
        const range = window.document.createRange()
        range.setStart(window.document.querySelector('.katex-html')!.lastChild!, 1)
        range.setEnd(window.document.getElementById('p')!.lastChild!, 4)
        window.getSelection()!.addRange(range)
      }
      expect(await select(`<p id="p">前面 ${katex(source)} 是方程式</p>`, from)).toMatch(/^\$E< img\$ 是方程$/)
      expect(await select(`<p id="p">前面 ${katex('')} 是方程式</p>`, from)).toMatch(/mc 是方程$/)
    })

    it('以表格排版行號的程式碼存成程式碼區塊', async () => {
      const code = '```\nif (a) {\n  b()\n}\n```'
      const gist = ['if (a) {', '  b()', '}']
        .map((line, i) => `<tr><td data-line-number="${i + 1}"></td><td style="white-space: pre;">${line}</td></tr>`)
        .join('')
      expect(await select(`<div id="pick"><table><tbody>${gist}</tbody></table></div>`, all)).toBe(code)
      const hexo = '<tr><td class="gutter"><pre>1<br>2<br>3</pre></td><td class="code"><pre><span>if (a) {</span><br><span>  b()</span><br><span>}</span></pre></td></tr>'
      expect(await select(`<div id="pick"><table><tbody>${hexo}</tbody></table></div>`, all)).toBe(code)
      const data = '<tr><td>1</td><td>甲</td></tr><tr><td>2</td><td>乙</td></tr>'
      expect(await select(`<div id="pick"><table><tbody>${data}</tbody></table></div>`, all)).toContain('| 1 | 甲 |')
    })

    it('名次與年份這類資料表不當成程式碼', async () => {
      const cell = 'style="white-space: pre-wrap;"'
      const rows = `<tr><td ${cell}>1</td><td ${cell}>甲 <a href="/a">連結</a></td></tr><tr><td ${cell}>2</td><td ${cell}>乙</td></tr>`
      const markdown = await select(`<div id="pick"><table><tbody>${rows}</tbody></table></div>`, all)
      expect(markdown).toContain('| 1 | 甲 [連結](https://example.com/a) |')
    })

    it('Hugo 每一欄各放一個 pre 的行號表格存成程式碼，不含行號', async () => {
      const cell = (text: string) => `<td><pre><code>${text}</code></pre></td>`
      expect(await select(`<div id="pick"><table><tbody><tr>${cell('1\n2\n')}${cell('a = 1\nb = 2\n')}</tr></tbody></table></div>`, all)).toBe(
        '```\na = 1\nb = 2\n```',
      )
    })

    it('表格標題留在表格前面', async () => {
      const table = '<table><caption>各季<b>營收</b></caption><tbody><tr><th>季</th><th>額</th></tr><tr><td>一</td><td>5</td></tr></tbody></table>'
      expect(await select(`<div id="pick"><p>前文</p>${table}</div>`, all)).toMatch(/^前文\n\n各季\*\*營收\*\*\n\n\| 季 \| 額 \|/)
    })

    it('以 source 指定來源的影片保留，來源無效時不留空標籤', async () => {
      const video = (src: string) => select(`<div id="pick"><p>前文</p><video controls=""><source src="${src}"></video></div>`, all)
      expect(await video('/a.mp4')).toContain('https://example.com/a.mp4')
      expect(await video('blob:https://example.com/1')).toBe('前文')
    })

    it.each([
      ['a$ [按這裡](javascript:run()) $b', '$a$ [按這裡] (javascript:run()) $b$'],
      ['x [按這裡](javascript:run())\\', '$x [按這裡] (javascript:run())\\$'],
      ['&lt;<!-- -->img src=x onerror=run()&gt;', '$< img src=x onerror=run()>$'],
      ['\\text{if $x&gt;0$} \\$5', '$\\text{if $x>0$} \\$5$'],
    ])('公式的文字不會變成標籤或連結，一般寫法不變：%s', async (tex, expected) => {
      const math = `<math><semantics><mi>a</mi><annotation encoding="application/x-tex">${tex}</annotation></semantics></math>`
      expect(await select(`<div id="pick"><p>一 ${math}</p></div>`, all)).toBe(`一 ${expected}`)
    })

    it('重新解析 HTML 之後不會多出標籤或危險連結', async () => {
      const markdown = await select('<div id="pick"><p>前文</p><p id="a"></p></div>', (window) => {
        const doc = window.document as unknown as Document
        const frame = doc.createElement('iframe')
        frame.setAttribute('src', 'https://www.youtube.com/embed/aaaaaaaaaaa')
        frame.getBoundingClientRect = () => ({ width: 600, height: 300 }) as DOMRect
        frame.append(doc.createTextNode('</iframe><svg onload=run()></svg><a href="javascript:run()">一</a>'))
        const upper = doc.createElementNS('http://www.w3.org/1999/xhtml', 'A')
        upper.setAttribute('href', 'javascript:run()')
        upper.textContent = '二'
        doc.getElementById('a')!.append(frame, upper)
        all(window)
      })
      expect(markdown).toContain('二')
      expect(markdown).not.toMatch(/svg|javascript|run\(/)
    })

    /** 測試環境不排版，內嵌內容要另外指定寬度才算看得見 */
    const allWithFrames = (window: Window) => {
      for (const frame of (window.document as unknown as Document).querySelectorAll('iframe')) {
        frame.getBoundingClientRect = () => ({ width: 600, height: 300 }) as DOMRect
      }
      all(window)
    }

    it.each([
      ['段落', '<p src="x.com/a) &lt;img src=x onerror=run()&gt; (/status/1">字</p>'],
      ['行內程式碼', '<p>字<code src="x.com/">&lt;img src=x onerror=run()&gt;</code></p>'],
      ['內嵌貼文', '<p>字</p><iframe src="https://x.com/a)[按](javascript:run()/status/1"></iframe>'],
      ['影片', '<p>字</p><video src="https://x.com/a)[按](javascript:run()/status/1"></video>'],
      ['音訊', '<p>字</p><audio src="https://x.com/a)[按](javascript:run()/status/1"></audio>'],
      ['影片來源', '<p>字</p><video><source src="https://x.com/a)[按](javascript:run()/status/1"></video><source src="https://x.com/a)[按](javascript:run()/status/1">'],
      ['影片封面與字幕', '<p>字</p><video src="/a.webm" poster="https://x.com/a)[按](javascript:run()/status/1"><track src="https://x.com/a)[按](javascript:run()/status/1"></video>'],
      ['圖片', '<p>字</p><img src="https://x.com/a)[按](javascript:run()/status/1">'],
      ['表格裡的連續影片', '<table><tr><td colspan="2">字<video src="https://e.com/a.mp4"></video><video src="https://e.com/b.mp4"></video>[按](javascript:run())</td></tr><tr><td>1</td><td>2</td></tr></table>'],
      ['舊的分段標記', '<p>字<code>HYDAYPARABREAK&lt;img src=x&gt;</code></p>'],
      ['連結', '<p>字 <a href="https://x.com/a)[按](javascript:run()/status/1">連</a></p>'],
    ])('帶有特殊網址的%s不會變成標籤或危險連結', async (_name, html) => {
      const markdown = await select(`<div id="pick">${html.replaceAll('&gt;', '>').replace(/src="[^"]*"/, (src) => src.replaceAll('&lt;', '<'))}</div>`, allWithFrames)
      expect(markdown).toContain('字')
      expect(markdown.replace(/`[^`]*`/g, '')).not.toMatch(/<img|(?<!\\)\]\(javascript/)
    })

    it('一般圖片、連結、信箱、影片與內嵌內容的網址照常保留', async () => {
      const markdown = await select(
        '<div id="pick"><p><img src="/a.png" alt="圖"> <a href="b.html">文件</a> <a href="mailto:a@example.com">信箱</a></p>' +
          '<video controls="" src="/c.webm"></video><iframe src="https://www.youtube.com/embed/aaaaaaaaaaa"></iframe></div>',
        allWithFrames,
      )
      expect(markdown).toContain('![圖](https://example.com/a.png) [文件](https://example.com/blog/b.html) [信箱](mailto:a@example.com)')
      expect(markdown).toContain('src="https://example.com/c.webm"')
      expect(markdown).toContain('https://www.youtube.com/watch?v=aaaaaaaaaaa')
    })

    it('相對網址以頁面指定的 base 為準', async () => {
      const response = await extractFromPage(packaged, {
        url: 'https://example.com/blog/post',
        html: '<html><head><base href="/docs/"><title>示範文章</title></head><body><p id="pick"><a href="file.html">文件</a></p></body></html>',
        fetch: async () => new Response(''),
        message: { type: 'HYDAY_EXTRACT_SELECTION' },
        prepare: all,
      })
      expect(response).toMatchObject({
        ok: true,
        data: { contentMarkdown: '[文件](https://example.com/docs/file.html)', url: 'https://example.com/blog/post' },
      })
    })

    it('每行是 grid 項目的程式碼，行與行之間不多出空行', async () => {
      const line = (text: string) => `<span data-line="" style="display: block;">${text}</span>`
      expect(
        await select(`<pre id="pick"><code style="display: grid;">${line('a {')}\n${line(' ')}\n${line('}')}</code></pre>`, all),
      ).toBe('```\na {\n \n}\n```')
    })

    it('行內程式碼不會因為 class 而當成公式', async () => {
      expect(await select('<p id="pick">用 <code class="math">&lt;img src=x&gt;</code></p>', all)).toBe('用 `<img src=x>`')
    })

    it.each([
      ['<b>', '</b>'],
      ['<span>&nbsp;', '</span>'],
      ['<my-code> ', '</my-code>'],
      ['<b><div><i>', '</i></div></b>'],
      ['<a href="/a">', '</a>'],
      ['<details open><summary>檔案</summary>', '</details>'],
    ])('程式碼區塊外層是 %s 時，空行之後仍在區塊內', async (open, close) => {
      const code = ' a\n\n&lt;img src=x onerror=run()&gt;'
      const markdown = await select(`<div id="pick"><p>前</p>${open}<pre>${code}</pre>${close}<p>後</p></div>`, all)
      expect(markdown).toMatch(/(^|\n)```\na\n\n<img src=x onerror=run\(\)>\n```\n+後$/)
    })

    it('公式裡的 iframe 同樣只留連結', async () => {
      const html = '<p>前</p><math><mtext><pre>a</pre></mtext><iframe src="https://evil.example/"></iframe></math>'
      expect(await select(`<div id="pick">${html}</div>`, all)).not.toContain('<iframe')
    })

    it('只選到圖表裡的文字時存成文字', async () => {
      const html = '<svg><text>&lt;img src=x onerror=run()&gt;</text></svg>'
      expect(await select(`<div id="pick">${html}</div>`, all)).toBe('\\<img src=x onerror=run()>')
    })

    it('標題裡的換行存成空格', async () => {
      expect(await select('<div id="pick"><p>前</p><h2>First<br>Second</h2><p>後</p></div>', all)).toBe('前\n\n## First Second\n\n後')
    })

    it('合併儲存格表格裡的程式碼有空行時，仍留在表格內', async () => {
      const markdown = await select(
        '<div id="pick"><table><tbody><tr><td colspan="2"><pre>a\n\n[x](javascript:run())</pre><code>b\n\nc</code></td></tr><tr><td>甲</td><td>乙</td></tr></tbody></table></div>',
        all,
      )
      expect(markdown).toContain('a&#10;&#10;&#91;x&#93;(javascript:run())')
      expect(markdown).not.toMatch(/\n\n/)
    })

    it('沒有原始寫法的公式照常轉換，不會變成標籤', async () => {
      const pick = (math: string) => select(`<div id="pick"><p>一 ${math}</p></div>`, all)
      expect(await pick('<math alttext="<img src=x onerror=run()>"><mi>x</mi></math>')).not.toContain('<img')
      expect(await pick('<math><mtext>Cost ($)</mtext><mo>=</mo><mn>5</mn></math>')).not.toContain('backslash')
    })

    it('在編輯區選取時保留換行、不存隱藏的內容，編輯區不變動', async () => {
      for (const space of ['pre-wrap', 'break-spaces']) {
        const markdown = await select(
          `<div id="pick" contenteditable="true" style="white-space: ${space};">第一行\n\n第二行<span style="display: none;">隱藏</span></div>`,
          (window) => {
            new window.MutationObserver(() => {
              throw new Error('編輯區被改動')
            }).observe(window.document.getElementById('pick')!, {
              attributes: true,
              childList: true,
              characterData: true,
              subtree: true,
            })
            all(window)
          },
        )
        expect(markdown, space).toBe('第一行\n\n第二行')
      }
    })

    it('獨立成行的公式存成獨立公式', async () => {
      const math = '<math display="block"><semantics><mrow><mi>a</mi></mrow><annotation encoding="application/x-tex">a^2</annotation></semantics></math>'
      expect(await select(`<div id="pick"><p>面積</p><span class="katex-display"><span class="katex"><span class="katex-mathml">${math}</span></span></span></div>`, all)).toMatch(
        /^面積\s+\$\$\s*a\^2\s*\$\$$/,
      )
    })

    it('圖片網址不會結束圖片語法，沒有網址的影片不留空標籤', async () => {
      const markdown = await select(
        '<div id="pick">字<img src="https://example.com/a(1).png)[x](javascript:run()" alt="圖"><img src="data:image/png,x) y" alt="假圖"><video src="blob:https://example.com/1"></video></div>',
        all,
      )
      expect(markdown).toBe('字![圖](https://example.com/a\\(1\\).png\\)[x]\\(javascript:run\\(\\))')
    })

    it('擷取時不改動頁面上可編輯的內容', async () => {
      const seen = new Set<string>()
      await select(
        '<p id="pick">文字</p><div id="editor" contenteditable="true" style="white-space: pre-wrap;">第一行\n\n第二行<br>第三行</div>',
        (window) => {
          const editor = window.document.getElementById('editor')!
          new window.MutationObserver(() => seen.add(editor.innerHTML)).observe(editor, {
            childList: true, characterData: true, subtree: true, attributes: true,
          })
          all(window)
        },
      )
      expect([...seen]).toEqual([])
    })

    it('反向選取時方向維持不變；輸入框的文字存純文字；沒有選取時說明原因', async () => {
      const page = (body: string, prepare: (window: Window) => void, inspect?: (window: Window) => void) =>
        extractFromPage(packaged, {
          url: 'https://example.com/blog/post',
          html: `<html><head><title>示範文章</title></head><body>${body}</body></html>`,
          fetch: async () => new Response(''),
          message: { type: 'HYDAY_EXTRACT_SELECTION' },
          prepare,
          inspect,
        })
      let offsets: number[] = []
      await page(
        '<p id="p">一二三四五</p>',
        (window) => {
          const text = window.document.getElementById('p')!.firstChild!
          window.getSelection()!.setBaseAndExtent(text, 4, text, 1)
        },
        (window) => (offsets = [window.getSelection()!.anchorOffset, window.getSelection()!.focusOffset]),
      )
      expect(offsets).toEqual([4, 1])

      const typed = await page('<input>', (window) => {
        window.getSelection = () => ({ rangeCount: 0, isCollapsed: true, toString: () => '**輸入的文字**' }) as never
      })
      expect(typed).toMatchObject({ ok: true, data: { contentMarkdown: '**輸入的文字**' } })
      expect(await page('<p>字</p>', () => {})).toEqual({
        ok: false,
        error: '沒有選取任何內容，請先選取一段文字再擷取',
      })
    })

    it('只選取圖片也能擷取', async () => {
      expect(await select('<div id="pick"><img src="https://example.com/a.png" alt=""></div>', all)).toBe(
        '![](https://example.com/a.png)',
      )
    })
  })
})
