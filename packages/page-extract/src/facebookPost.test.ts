// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.facebook.com/demo.page"}
import { beforeEach, describe, expect, it } from 'vitest'
import { extractFacebookPost, isFacebookPostPage, readSelectedPost } from './facebookPost'

const PAGE = 'https://www.facebook.com/demo.page'
const POST = `${PAGE}/posts/pfbidDemoA`

type Post = {
  author?: string
  link?: string
  message?: string
  images?: string
  rest?: string
}

function post({ author = '示範作者', link = POST, message = '', images = '', rest = '' }: Post): string {
  return `<div role="article">
    <div data-ad-rendering-role="profile_name"><h3><a href="/demo.page">${author}</a> <span>已驗證</span></h3></div>
    <a href="${link}?__cft__=track">3 小時</a>
    ${message && `<div data-ad-rendering-role="story_message">${message}</div>`}
    ${images}${rest}
    <div role="button">讚</div><div role="button">分享</div></div>`
}
const setUrl = (url: string) =>
  (globalThis as unknown as { jsdom: { reconfigure(settings: { url: string }): void } }).jsdom.reconfigure({ url })
/** 分享貼文：外層是分享者，後面接原貼文的作者、時間與內文 */
const share = ({ link = POST, note = '', target = `${PAGE}/posts/pfbidOriginal`, images = '' }) => post({
  author: '分享者',
  link,
  message: note && `<div dir="auto">${note}</div>`,
  images,
  rest: `<div data-ad-rendering-role="profile_name"><h4><a href="/original">原作者</a></h4></div>
    <a href="${target}">2 天</a><div data-ad-rendering-role="story_message"><div dir="auto">原貼文內容</div></div>`,
})
const comment = (text: string) =>
  `<div role="article" aria-label="示範訪客的留言"><a href="${POST}?comment_id=1">1 分鐘</a><div dir="auto">${text}</div></div>`

function render(html: string): void {
  document.body.innerHTML = html
  // jsdom 不載入圖片也不排版，由屬性提供尺寸與位置
  for (const img of document.querySelectorAll('img')) {
    const width = Number(img.getAttribute('data-width') ?? 0)
    Object.defineProperty(img, 'naturalWidth', { value: width })
    const shown = Number(img.getAttribute('data-shown') ?? img.getAttribute('width') ?? width)
    img.getBoundingClientRect = () => ({ width: shown }) as DOMRect
  }
  // 沒有另外指定位置的貼文涵蓋整個畫面
  for (const el of document.querySelectorAll<HTMLElement>('[role="article"]')) {
    el.getBoundingClientRect = () => ({ top: 0, bottom: window.innerHeight }) as DOMRect
  }
  for (const el of document.querySelectorAll<HTMLElement>('*')) {
    const rects = el.closest('[hidden]') ? [] : [{}]
    el.getClientRects = () => rects as unknown as DOMRectList
  }
}

/** 從一個節點的開頭選到另一個節點的結尾 */
function select(from: Element, to: Element = from) {
  const range = document.createRange()
  range.setStart(from, 0)
  range.setEnd(to, to.childNodes.length)
  return [range, range.toString()] as const
}
const messages = () => Array.from(document.querySelectorAll('[data-ad-rendering-role="story_message"] div'))

beforeEach(() => {
  setUrl(PAGE)
  document.body.innerHTML = ''
})

describe('isFacebookPostPage', () => {
  it('動態牆、粉絲專頁、社團與單篇貼文都走貼文擷取', () => {
    for (const url of [
      'https://www.facebook.com/',
      PAGE,
      POST,
      'https://www.facebook.com/groups/123/posts/456/',
      'https://www.facebook.com/permalink.php?story_fbid=1&id=2',
      'https://zh-tw.facebook.com/demo.page',
      'https://www.facebook.com/events/1/permalink/2/',
    ]) {
      expect(isFacebookPostPage(url), url).toBe(true)
    }
  })

  it('說明中心等文章型頁面與其他網站照一般網頁擷取', () => {
    for (const url of [
      'https://www.facebook.com/help/123',
      'https://www.facebook.com/privacy/policy/',
      'https://www.facebook.com/events/1/',
      'https://developers.facebook.com/docs/',
      'https://notfacebook.com/',
    ]) {
      expect(isFacebookPostPage(url), url).toBe(false)
    }
  })
})

describe('extractFacebookPost', () => {
  it('每行一個區塊的內文逐行保留，空行、清單符號、編號與標籤都照原文顯示', async () => {
    const lines = ['開場白 😀', '<br>', '- 項目甲', '1. 第一步', '#標籤 接著說明', '最後一行']
    render(`<div role="main">${post({ message: lines.map((line) => `<div dir="auto">${line}</div>`).join('') })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe(
      ['開場白 😀', '\\- 項目甲', '1\\. 第一步', '\\#標籤 接著說明', '最後一行'].join('\n\n'),
    )
  })

  it('單篇貼文只留貼文文字與圖片，不含留言、介面文字與頭像', async () => {
    render(`<div role="main">${post({
      message: '<div dir="auto">第一行</div><div dir="auto">第二行 <img alt="😀" src="https://static.example/e.png"></div>',
      images: `<img src="https://cdn.example/avatar.jpg" data-width="40">
        <a href="/photo/?fbid=1"><img src="https://cdn.example/photo.jpg?a=1&amp;b=2" data-width="1080" alt="可能是風景"></a>`,
      rest: comment('這是留言'),
    })}</div>`)

    expect(await extractFacebookPost(document, `${POST}?__cft__=track`)).toEqual({
      url: POST,
      title: '第一行',
      author: '示範作者',
      contentMarkdown: '第一行\n\n第二行 😀\n\n![](https://cdn.example/photo.jpg?a=1&b=2)',
    })
  })

  it('時間連結指向照片時，來源記照片網址並去掉追蹤參數', async () => {
    render(`<div role="main">${post({ link: 'https://www.facebook.com/photo/', message: '照片說明' }).replace('/photo/?', '/photo/?fbid=9&')}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toMatchObject({ url: 'https://www.facebook.com/photo/?fbid=9' })
  })

  it('舊式社團網址與從通知開啟的視窗，都只存編號相符的那一篇', async () => {
    const link = 'https://www.facebook.com/groups/demo/posts/111/'
    render(`<div role="dialog" aria-modal="true">${post({ link, message: '社團貼文' })}</div>`)
    for (const param of ['view=permalink&id=', 'multi_permalinks=']) {
      const page = `https://www.facebook.com/groups/demo/?${param}`
      expect((await extractFacebookPost(document, `${page}111`))?.contentMarkdown, param).toBe('社團貼文')
      expect(await extractFacebookPost(document, `${page}222`), param).toBeUndefined()
    }
  })

  it('彈出視窗開著時只看視窗裡的貼文，不拿背景的貼文', async () => {
    render(`<div role="main">${post({ author: '背景作者', message: '背景貼文' })}</div>
      <div role="dialog" aria-modal="true">${post({ message: '視窗貼文' })}</div>`)
    expect(await extractFacebookPost(document, POST)).toMatchObject({
      author: '示範作者',
      contentMarkdown: '視窗貼文',
    })
  })

  it('從動態牆開啟的彈出視窗還在載入時，不存背景的貼文', async () => {
    render(`<div role="main">${post({ author: '背景作者', message: '背景貼文' })}</div>
      <div role="dialog" aria-modal="true">載入中</div>`)
    expect(await extractFacebookPost(document, 'https://www.facebook.com/')).toBeUndefined()
  })

  it('通知清單這類沒有擋住頁面的視窗開著時，仍擷取頁面上的貼文', async () => {
    render(`<div role="main">${post({ message: '頁面貼文' })}</div><div role="dialog">通知</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('頁面貼文')
  })

  it('別篇貼文的內文、標題或分享卡片連到目標貼文時，不誤認成目標', async () => {
    const other = post({
      author: '其他作者',
      link: `${PAGE}/posts/pfbidOther`,
      message: `<div dir="auto">推薦 <a href="${POST}">這篇</a></div>`,
      rest: `<a href="${POST}">分享卡片</a>`,
    }).replace('<span>已驗證</span>', `分享了<a href="${POST}">貼文</a>`)
    render(`<div role="main">${other}${post({ message: '目標貼文' })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('目標貼文')
  })

  it('時間連結尚未載入網址的貼文，不誤認成目前網址的貼文', async () => {
    setUrl(POST)
    const pending = post({ author: '其他作者', message: '其他貼文' }).replace(`${POST}?__cft__=track`, '#')
    render(`<div role="main">${pending}${post({ message: '目標貼文' })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('目標貼文')
    render(`<div role="main">${pending}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
    render(`<div role="main">${pending.replace('href="#"', 'href="?__cft__=x#y"')}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
  })

  it('沒有時間連結的貼文，不用分享卡片的網址認定身分', async () => {
    const shared = post({ author: '其他作者', message: '其他貼文', rest: `<a href="${POST}">分享卡片</a>` })
    render(`<div role="main">${shared.replace(`${POST}?__cft__=track`, '/demo.page')}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
  })

  it('分享貼文不存，無論自己有沒有寫文字、原貼文有沒有文字', async () => {
    const photo = '<a href="/photo/1"><img src="https://cdn.example/1.jpg" data-width="800"></a>'
    const original = /<div data-ad-rendering-role="story_message"><div dir="auto">原貼文內容<\/div><\/div>/
    for (const html of [
      share({ note: '我的想法' }),
      share({}),
      share({ images: photo }).replace(original, ''),
      share({ note: '我的想法', images: photo }).replace(original, ''),
    ]) {
      render(`<div role="main">${html}</div>`)
      expect(await extractFacebookPost(document, POST)).toBeUndefined()
      expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    }
  })

  it('分享貼文的時間連結尚未載入時，不用原貼文的網址認定身分', async () => {
    setUrl(POST)
    const photo = '<a href="/photo/1"><img src="https://cdn.example/1.jpg" data-width="800"></a>'
    render(`<div role="main">${share({ target: POST, images: photo }).replace(`${POST}?__cft__=track`, '#')}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
    const bare = post({ images: photo, rest: `<a href="${POST}">分享卡片</a>` })
    for (const pending of ['href="#"', 'role="link"', 'href="/reel/777"']) {
      render(`<div role="main">${bare.replace(`href="${POST}?__cft__=track"`, pending)}</div>`)
      expect(await extractFacebookPost(document, POST), pending).toBeUndefined()
    }
  })

  it('彈出視窗裡的貼文無法核對網址、或是別篇時不存', async () => {
    const card = post({ message: '視窗貼文' })
    for (const link of ['#', '/reel/777', `${PAGE}/posts/pfbidOther`]) {
      render(`<div role="dialog" aria-modal="true">${card.replace(`${POST}?__cft__=track`, link)}</div>`)
      expect(await extractFacebookPost(document, POST), link).toBeUndefined()
    }
  })

  it('疊了多層彈出視窗時，只看最上層', async () => {
    render(`<div role="dialog" aria-modal="true">${post({ message: '下層貼文' })}</div>
      <div role="dialog" aria-modal="true">${post({ message: '上層貼文' })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('上層貼文')
  })

  it('沒有文字、讀不到標頭或時間連結的貼文不存', async () => {
    const photo = '<img src="https://cdn.example/1.jpg" data-width="800">'
    const withText = post({ message: '貼文', images: photo })
    for (const html of [
      post({ images: photo }),
      post({ images: photo, rest: '<div dir="auto">2 天 公開</div>' }),
      withText.replace('data-ad-rendering-role="profile_name"', ''),
      withText.replace(/<a href="[^"]*track">3 小時<\/a>/, ''),
      // 有兩段內文但讀不到原作者，可能是分享
      post({ message: '貼文', rest: '<div data-ad-rendering-role="story_message">另一段</div>' }),
    ]) {
      render(`<div role="main">${html}</div>`)
      expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    }
  })

  it('中央的貼文不能存時，不改存旁邊的貼文', async () => {
    const middle = window.innerHeight / 2
    render(`<div role="main"><div>${share({ note: '中央的分享' })}</div><div>${post({ message: '旁邊的貼文' })}</div></div>`)
    const [center, next] = document.querySelectorAll<HTMLElement>('[role="article"]')
    center!.getBoundingClientRect = () => ({ top: middle - 10, bottom: middle + 10, height: 1 }) as DOMRect
    next!.getBoundingClientRect = () => ({ top: middle + 20, bottom: middle + 90, height: 1 }) as DOMRect
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
  })

  describe('單篇社團貼文', () => {
    const GROUP = 'https://www.facebook.com/groups/demo'
    const groupPost = (member: string) => `<div role="dialog" aria-modal="true"><div role="article">
      <a href="/groups/demo/"><img src="https://cdn.example/g.jpg"></a><a href="/groups/demo/user/7/"><img src="https://cdn.example/u.jpg"></a>
      <div data-ad-rendering-role="profile_name"><h3><a href="/groups/demo/?__tn__=x">示範社團</a></h3></div>
      ${member}<a href="/groups/demo/?multi_permalinks=456&amp;__tn__=x">3 小時</a>
      <div data-ad-rendering-role="story_message"><div dir="auto">社團貼文</div></div></div></div>`

    it('以參數裡的編號核對貼文，作者是成員而不是社團', async () => {
      render(groupPost('<a href="/groups/demo/user/7/?__tn__=x">示範成員</a>'))
      expect(await extractFacebookPost(document, `${GROUP}/posts/456/`)).toMatchObject({
        url: `${GROUP}/posts/456`,
        author: '示範成員',
        contentMarkdown: '社團貼文',
      })
      expect(await extractFacebookPost(document, `${GROUP}/posts/999/`)).toBeUndefined()
      expect(await readSelectedPost(...select(messages()[0]!), PAGE)).toMatchObject({ url: `${GROUP}/posts/456`, author: '示範成員' })
    })

    it('找不到作者時存內文、作者留空，不把社團名稱、匿名稱呼或內文標註的成員當成作者', async () => {
      render(groupPost('<span>匿名成員</span>').replace('社團貼文', '社團貼文 <a href="/groups/demo/user/9/">被標註的成員</a>'))
      const saved = await extractFacebookPost(document, `${GROUP}/posts/456/`)
      expect(saved).toMatchObject({ url: `${GROUP}/posts/456`, title: '社團貼文 被標註的成員' })
      expect(saved?.contentMarkdown).toContain('社團貼文')
      expect(saved).not.toHaveProperty('author')
      // 未登入時，成員的名稱連到個人頁
      render(groupPost('<a href="https://www.facebook.com/demo.member">示範成員</a>'))
      expect(await extractFacebookPost(document, `${GROUP}/posts/456/`)).not.toHaveProperty('author')
      expect(await extractFacebookPost(document, `${GROUP}/posts/999/`)).toBeUndefined()
      render(groupPost('<span>匿名成員</span>').replace('社團貼文', '社團貼文 <a href="/groups/demo/user/9/">被標註的成員</a>'))
      const [message] = document.querySelectorAll('[data-ad-rendering-role="story_message"]')
      expect(await readSelectedPost(...select(message!), GROUP)).not.toHaveProperty('author')
    })
  })

  it('照片頁的留言不當成貼文', async () => {
    render(`<div role="main"><div role="article"><a href="/visitor?comment_id=9">示範訪客</a><div dir="auto">留言</div>
      <a href="/photo/?fbid=1&amp;comment_id=9">1 分鐘</a></div></div>`)
    expect(await extractFacebookPost(document, 'https://www.facebook.com/photo/?fbid=1')).toBeUndefined()
  })

  it('外部連結預覽的縮圖不存', async () => {
    const card = `<a href="https://l.facebook.com/l.php?u=${encodeURIComponent('https://example.com/')}">
      <img src="https://cdn.example/preview.jpg" data-width="600"></a>`
    render(`<div role="main">${post({ message: '分享文章', images: card })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('分享文章')
  })

  it('留言裡的影片、相簿張數與按鈕不影響貼文', async () => {
    const reply = comment('留言').replace('</div></div>', `</div><a href="/reel/555">影片</a><a href="/photo/9"><div>+4</div></a>
      <div role="button" id="reply">查看更多</div></div>`)
    const photo = '<img src="https://cdn.example/1.jpg" data-width="800">'
    render(`<div role="main">${post({ message: '貼文', images: photo, rest: reply })}</div>`)
    let clicked = 0
    document.getElementById('reply')!.addEventListener('click', () => (clicked += 1))
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('貼文\n\n![](https://cdn.example/1.jpg)')
    expect(clicked).toBe(0)
  })

  it('內文裡的換行分段，讀完後頁面維持原狀', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto" style="white-space: pre-wrap">甲行\n乙行</div>' })}</div>`)
    const before = document.body.innerHTML
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('甲行\n\n乙行')
    expect(document.body.innerHTML).toBe(before)
  })

  it('標題裡的連結只留文字，過長時截斷', async () => {
    render(`<div role="main">${post({ message: `<div dir="auto">看 <a href="https://example.com/a">範例</a>${'字'.repeat(80)}</div>` })}</div>`)
    expect((await extractFacebookPost(document, POST))?.title).toBe(`看 範例${'字'.repeat(56)}…`)
  })

  it('標頭的頭像、縮小顯示的圖片、隱藏的圖片與影片封面不存', async () => {
    const card = post({
      message: '貼文',
      images: `<img src="https://cdn.example/small.jpg" data-width="320" data-shown="40">
        <img src="https://cdn.example/hidden.jpg" data-width="800" data-shown="0">
        <a href="/reel/42"><img src="https://cdn.example/poster.jpg" data-width="640"></a>`,
    }).replace('<div role="article">', '$&<img src="https://cdn.example/header.jpg" data-width="800">')
    render(`<div role="main">${card}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('貼文\n\nhttps://www.facebook.com/reel/42')
  })

  it('內文引用某則留言的貼文仍是貼文', async () => {
    render(`<div role="main">${post({
      message: `<div dir="auto">請看 <a href="${PAGE}/posts/pfbidX?comment_id=5">這則留言</a></div>`,
    })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('請看 這則留言')
  })

  it('單篇網址對應的貼文優先於畫面上的其他貼文', async () => {
    render(`<div role="main">
      ${post({ author: '其他作者', link: `${PAGE}/posts/pfbidOther`, message: '其他貼文' })}
      ${post({ message: '目標貼文' })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('目標貼文')
  })

  it('單篇網址對不到任何貼文時不改存其他貼文，避免彈出視窗還在載入時存到背景的貼文', async () => {
    render(`<div role="main">${post({ author: '背景作者', link: `${PAGE}/posts/pfbidOther`, message: '背景貼文' })}</div>
      <div role="dialog" aria-modal="true">載入中</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
  })

  it('從留言通知進入的網址仍對應那一篇貼文，來源不留留言編號', async () => {
    render(`<div role="main">${post({ author: '其他作者', link: `${PAGE}/posts/pfbidOther`, message: '其他貼文' })}
      ${post({ message: '目標貼文' })}</div>`)
    expect(await extractFacebookPost(document, `${POST}?comment_id=9`)).toMatchObject({
      url: POST,
      contentMarkdown: '目標貼文',
    })
  })

  it('貼文本體沒有標記時，不把留言當成貼文', async () => {
    render(`<div role="main"><div dir="auto">貼文</div>${comment('這是留言')}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
  })

  it('同一篇貼文的連結寫法和網址不同時仍能對應', async () => {
    render(`<div role="main">${post({ link: '/groups/123/permalink/456/', message: '社團貼文' })}
      ${post({ link: '/groups/123/posts/789/', message: '其他貼文' })}</div>`)
    expect(
      await extractFacebookPost(document, 'https://www.facebook.com/groups/demo.group/posts/456/'),
    ).toMatchObject({ contentMarkdown: '社團貼文' })
  })

  describe('網址裡的編號和頁面上的不同', () => {
    /** Facebook 頁面資料的形狀：路由記著目前網址的 storyID，貼文以同一個 storyID 帶著現在的網址 */
    const data = (url: string, stories: Record<string, string>) =>
      `<script type="application/json">${JSON.stringify({
        route: { url, rootView: { props: { storyID: 'story-1' } } },
        stories: Object.entries(stories).map(([id, permalink]) => ({ node: { id, url: permalink } })),
      })}</script>`
    const feed = `<div role="main">
      ${post({ author: '其他作者', link: `${PAGE}/posts/pfbidOther`, message: '推薦的貼文' })}
      ${post({ message: '目標貼文' })}</div>`
    const stories = { 'story-1': POST, 'story-2': `${PAGE}/posts/pfbidOther` }

    it.each([
      '/demo.page/posts/pfbidReplaced',
      '/demo.page/posts/10100000000000001',
      '/permalink.php?story_fbid=pfbidReplaced&id=9',
    ])('%s 以頁面資料認定是哪一篇', async (path) => {
      render(feed + data(path, stories))
      const url = `https://www.facebook.com${path}`
      expect(await extractFacebookPost(document, `${url}${path.includes('?') ? '&' : '?'}ref=share`)).toMatchObject({
        url,
        author: '示範作者',
        contentMarkdown: '目標貼文',
      })
    })

    it('頁面資料沒有指出是哪一篇、屬於其他網址，或那一篇不在畫面上時不存', async () => {
      const path = '/demo.page/posts/pfbidReplaced'
      for (const json of [
        '',
        '<script type="application/json">{壞掉</script>',
        data('/demo.page/posts/pfbidPrevious', stories),
        data(path, { 'story-2': POST }),
        data(path, { 'story-1': `${PAGE}/posts/pfbidMissing`, 'story-2': POST }),
      ]) {
        render(feed + json)
        expect(await extractFacebookPost(document, `https://www.facebook.com${path}`), json).toBeUndefined()
      }
    })
  })

  it('以查詢參數指定的單篇貼文也能對應', async () => {
    render(`<div role="main">
      ${post({ link: '/permalink.php?story_fbid=111&id=9', message: '其他貼文' })}
      ${post({ message: '目標貼文' }).replace(`${POST}?__cft__=track`, '/permalink.php?story_fbid=222&id=9&__tn__=x')}</div>`)
    expect(
      await extractFacebookPost(document, 'https://www.facebook.com/permalink.php?story_fbid=222&id=9&ref=share'),
    ).toMatchObject({
      url: 'https://www.facebook.com/permalink.php?story_fbid=222&id=9',
      contentMarkdown: '目標貼文',
    })
  })

  it('動態牆選畫面中央的貼文，並告知作者，來源改記那一篇的網址', async () => {
    const middle = window.innerHeight / 2
    render(`<div role="main">
      <div>${post({ author: '上方作者', link: `${PAGE}/posts/pfbidUp`, message: '上方貼文' })}</div>
      <div>${post({ author: '中央作者', link: `${PAGE}/posts/pfbidMid`, message: '中央貼文' })}</div></div>`)
    const [up, mid] = document.querySelectorAll<HTMLElement>('[role="article"]')
    up!.getBoundingClientRect = () => ({ top: -500, bottom: middle - 50, height: 1 }) as DOMRect
    mid!.getBoundingClientRect = () => ({ top: middle - 40, bottom: middle + 300, height: 1 }) as DOMRect

    expect(await extractFacebookPost(document, 'https://www.facebook.com/')).toEqual({
      url: `${PAGE}/posts/pfbidMid`,
      title: '中央貼文',
      author: '中央作者',
      contentMarkdown: '中央貼文',
      notice: '已存入畫面中央的貼文，作者：中央作者',
    })
  })

  it('影片貼文保留影片網址；時間連結尚未載入時不存，附的影片可能是別人的', async () => {
    const html = (time: string) => `<div role="main">${post({
      message: '<div dir="auto">影片說明 <a href="/reel/999">其他影片</a></div>',
      rest: '<a href="/demo.page/videos/123456/?__tn__=x">播放</a><video></video>',
    }).replace(`${POST}?__cft__=track`, time)}</div>`
    const video = 'https://www.facebook.com/watch/?v=123456'
    for (const [time, url] of [[POST, POST], ['/demo.page/videos/123456/', video]] as const) {
      render(html(time))
      expect(await extractFacebookPost(document, PAGE)).toMatchObject({ url, contentMarkdown: `影片說明 其他影片\n\n${video}` })
    }
    render(html('#'))
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    expect((await readSelectedPost(...select(messages()[0]!), PAGE))?.url).toBe(PAGE)
  })

  it('名稱與內文之間有指向不同內容的連結時，無法確定是哪一篇，不存', async () => {
    const own = `${PAGE}/posts/pfbidOwn`
    const html = post({ message: '<div dir="auto">貼文</div>', link: own }).replace('</h3></div>', `</h3></div><a href="${POST}">別篇貼文</a>`)
    render(`<div role="main">${html}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    expect((await readSelectedPost(...select(messages()[0]!), PAGE))?.url).toBe(PAGE)
  })

  it.each([
    ['都已載入', POST, '/other', '/reel/777'],
    ['頭像連到限時動態', POST, '/stories/1/2', '/reel/777'],
    ['分享者的時間連結尚未載入', '#', '/stories/1/2', '/reel/777'],
    ['Reel 連結尚未載入', POST, '/other', '#'],
    ['原作者的連結都尚未載入', POST, '#', '#'],
    ['原內容的網址格式不認得', POST, '/other', '/share/abc'],
  ])('分享別人的 Reel 而原作者沒有名稱標記時不存，選取時不記分享者：%s', async (_, time, avatar, reel) => {
    const original = `<a href="${avatar}"><svg><image></image></svg></a><h4><a href="/other">原作者</a></h4><a href="${reel}">2 天</a>`
    const html = post({ author: '分享者', link: time, message: '<div dir="auto">原作者寫的內容</div>' })
    render(`<div role="main">${html.replace('<div data-ad-rendering-role="story_message">', `${original}$&`)}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
    expect(await readSelectedPost(...select(messages()[0]!), PAGE)).not.toHaveProperty('author')
  })

  it.each([
    ['時間之前標註朋友與地點', '和 <a href="/friend">朋友</a> 在 <a href="/pages/place/1">示範地點</a>', ''],
    ['時間之後有地點', '', '<a href="/pages/place/1">示範地點</a>'],
    ['追蹤連結之後標註朋友', '<a href="#">追蹤</a> 和 <a href="/friend">朋友</a>', ''],
    ['時間與徽章以圖示顯示', '<a href="/verified"><svg><path></path></svg></a><a href="#"><svg><use></use></svg></a>', ''],
  ])('標頭的標註不影響貼文：%s', async (_, before, after) => {
    const html = post({ message: '<div dir="auto">貼文</div>' })
      .replace('</h3></div>', `</h3></div>${before}`)
      .replace('3 小時</a>', `3 小時</a>${after}`)
    render(`<div role="main">${html}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toMatchObject({ url: POST, author: '示範作者' })
    expect(await readSelectedPost(...select(messages()[0]!), PAGE)).toMatchObject({ url: POST, author: '示範作者' })
  })

  it('其他網站的照片網址不當成來源', async () => {
    render(`<div role="main">${post({ message: '貼文', link: 'https://example.com/photo/1' })}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
  })

  it('沒有個人頁連結的名稱不當成作者，單篇網址存內文，動態牆不存', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">貼文</div>' }).replace('<a href="/demo.page">示範作者</a>', '匿名成員')}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    const saved = await extractFacebookPost(document, POST)
    expect(saved?.contentMarkdown).toBe('貼文')
    expect(saved).not.toHaveProperty('author')
    expect(await readSelectedPost(...select(messages()[0]!), PAGE)).not.toHaveProperty('author')
  })

  it('留言附的貼文預覽不影響貼文，分享者自己寫的文字選取時不記作者', async () => {
    const card = '<div data-ad-rendering-role="profile_name"><a href="/other">其他作者</a></div>'
    render(`<div role="main">${post({ message: '貼文', rest: comment(card) })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('貼文')
    render(`<div role="main">${post({ message: '貼文', rest: comment(post({ author: '其他作者', message: '預覽' })) })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('貼文')
    const quoting = post({ author: '原作者', message: `<a href="${POST}?comment_id=9">某則留言</a>` })
    render(`<div role="main">${post({ message: '我的想法', rest: quoting })}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    const inner = post({ author: '原作者', images: '<img src="https://cdn.example/1.jpg" data-width="800">' })
    render(`<div role="main">${post({ message: '<div dir="auto">我的想法</div>', rest: inner })}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    expect(await readSelectedPost(...select(messages()[0]!), PAGE)).not.toHaveProperty('author')
  })

  it('粉絲專頁只載入一篇貼文時，結果也顯示作者', async () => {
    render(`<div role="main">${post({ message: '唯一的貼文' })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.notice).toBe('已存入畫面中央的貼文，作者：示範作者')
  })

  it('先展開內文的查看更多再讀取，不點內文以外的按鈕', async () => {
    render(`<div role="main">${post({
      message: '<div dir="auto">開頭…<div role="button">查看更多</div></div>',
      rest: '<div role="button" id="outside">查看更多</div>',
    })}</div>`)
    let outside = 0
    document.getElementById('outside')!.addEventListener('click', () => (outside += 1))
    const message = document.querySelector('[data-ad-rendering-role="story_message"]')!
    message.querySelector('[role="button"]')!.addEventListener('click', () => {
      setTimeout(() => (message.innerHTML = '<div dir="auto">開頭與完整內容</div>'), 20)
    })

    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('開頭與完整內容')
    expect(outside).toBe(0)
  })

  it('內文一直沒有展開時，註明內容不完整', async () => {
    render(`<div role="main">${post({
      message: '<div dir="auto">開頭…<div role="button">查看更多</div></div>',
    })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe(
      '開頭…\n\n> 內文沒有完整展開，筆記只包含頁面上顯示的部分',
    )
  })

  it('介面語言不認得時不點按鈕，並註明內容不完整；其他按鈕不影響', async () => {
    const withButton = (text: string, label: string) =>
      render(`<div role="main">${post({ message: `<div dir="auto">${text}<div role="button">${label}</div></div>` })}</div>`)
    withButton('Początek… ', 'Wyświetl więcej')
    let clicked = 0
    document.querySelector('[data-ad-rendering-role="story_message"] [role="button"]')!.addEventListener('click', () => (clicked += 1))
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe(
      'Początek…\n\n> 內文沒有完整展開，筆記只包含頁面上顯示的部分',
    )
    expect(clicked).toBe(0)
    withButton('完整的內文。', '查看翻譯')
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('完整的內文。')
    withButton('原文以省略號結尾…', '顯示較少')
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('原文以省略號結尾…')
  })

  it('圖片以 200px 為界，留言裡的圖片不存', async () => {
    const reply = comment('留言').replace('</div></div>', '</div><img src="https://cdn.example/reply.jpg" data-width="800"></div>')
    render(`<div role="main">${post({
      message: '貼文',
      images: `<img src="https://cdn.example/199.jpg" data-width="199"><img src="https://cdn.example/200.jpg" data-width="200">`,
      rest: reply,
    })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('貼文\n\n![](https://cdn.example/200.jpg)')
  })

  it('畫面中央不是貼文時，不改存附近的貼文', async () => {
    render(`<div role="main">${post({ message: '下方的貼文' })}</div>`)
    const top = window.innerHeight / 2 + 1
    document.querySelector('[role="article"]')!.getBoundingClientRect = () => ({ top, bottom: top + 300 }) as DOMRect
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
  })

  it('粉專的貼文分頁、搜尋結果與名稱像路徑的頁面都是動態牆', async () => {
    render(`<div role="main">${post({ message: '中央的貼文' })}</div>`)
    for (const path of ['demo.page/posts/', 'search/posts/?q=demo', 'groups/photos/', 'photo.studio/']) {
      expect((await extractFacebookPost(document, `https://www.facebook.com/${path}`))?.contentMarkdown, path).toBe('中央的貼文')
    }
  })

  it('從社團通知進入動態牆後，存畫面中央的貼文並告知作者', async () => {
    const url = 'https://www.facebook.com/groups/demo/'
    render(`<div role="main">${post({ author: '通知的作者', link: '/groups/demo/posts/111/', message: '通知的貼文' })}
      ${post({ author: '中央作者', link: '/groups/demo/posts/222/', message: '中央的貼文' })}</div>`)
    document.querySelector('[role="article"]')!.getBoundingClientRect = () => ({ top: -900, bottom: -100 }) as DOMRect
    expect(await extractFacebookPost(document, `${url}?multi_permalinks=111&notif_id=1`)).toMatchObject({
      url: `${url}posts/222`,
      contentMarkdown: '中央的貼文',
      notice: '已存入畫面中央的貼文，作者：中央作者',
    })
  })

  it('網址指向照片或讀不出編號的單篇內容時，不改存畫面中央的貼文', async () => {
    render(`<div role="main">${post({ message: '背景貼文' })}</div>`)
    for (const path of ['photo/?fbid=1', 'photo.php?fbid=1', 'demo.page/photos/1', 'story.php?story_fbid=1', 'share/p/demo/', 'stories/1/', 'groups/demo?view=permalink&id=1']) {
      expect(await extractFacebookPost(document, `https://www.facebook.com/${path}`), path).toBeUndefined()
    }
  })

  it('隱藏的彈出視窗、頁面與貼文不影響擷取', async () => {
    render(`<div role="main" hidden>${post({ message: '前一頁的貼文' })}</div>
      <div role="main"><div hidden>${post({ message: '隱藏的貼文' })}</div>${post({ message: '看得到的貼文' })}</div>
      <div role="dialog" aria-modal="true" hidden>已關閉</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('看得到的貼文')
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('看得到的貼文')
  })

  it('動態牆上讀不到網址的貼文不存，不以作者的頁面代替', async () => {
    render(`<div role="main">${post({ message: '貼文' }).replace(`${POST}?__cft__=track`, '#')}</div>`)
    expect(await extractFacebookPost(document, 'https://www.facebook.com/')).toBeUndefined()
  })

  it.each(['<a href="#">追蹤</a>', '<a role="button">追蹤</a>', '<a href="http://[">追蹤</a>'])(
    '名稱與時間之間有操作連結 %s 時，來源仍是貼文',
    async (action) => {
      const html = post({ message: '<div dir="auto">貼文</div>' }).replace('</h3></div>', `</h3></div>${action}`)
      render(`<div role="main">${html}</div>`)
      expect(await extractFacebookPost(document, PAGE)).toMatchObject({ url: POST, author: '示範作者' })
      expect((await readSelectedPost(...select(messages()[0]!), PAGE))?.url).toBe(POST)
    },
  )

  it('原貼文包在內層貼文裡的分享不存，選取時不記作者', async () => {
    const inner = post({ author: '原作者', link: `${PAGE}/posts/pfbidOriginal`, message: '<div dir="auto">原貼文內容</div>' })
    render(`<div role="main">${post({ message: '<div dir="auto">我的想法</div>', rest: inner })}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toBeUndefined()
    expect(await readSelectedPost(...select(messages()[1]!), PAGE)).not.toHaveProperty('author')
  })

  it('不點可編輯內容裡的按鈕', async () => {
    const draft = '<div contenteditable="true">草稿… <div role="button" id="more">查看更多</div></div>'
    render(`<div role="main">${post({ message: `<div dir="auto">貼文</div>${draft}` })}</div>`)
    let clicked = 0
    document.getElementById('more')!.addEventListener('click', () => (clicked += 1))
    await extractFacebookPost(document, POST)
    expect(clicked).toBe(0)
  })

  it('設為隱藏但仍佔位置的圖片不存', async () => {
    const images = '<img src="https://cdn.example/hidden.jpg" data-width="800" style="visibility: hidden"><img src="https://cdn.example/1.jpg" data-width="800">'
    render(`<div role="main">${post({ message: '貼文', images })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('貼文\n\n![](https://cdn.example/1.jpg)')
  })

  it('比畫面還高的貼文涵蓋中央時，優先於邊緣較靠近中央的貼文', async () => {
    const middle = window.innerHeight / 2
    render(`<div role="main"><div>${post({ message: '很長的貼文' })}</div><div>${post({ message: '下一篇' })}</div></div>`)
    const [tall, next] = document.querySelectorAll<HTMLElement>('[role="article"]')
    tall!.getBoundingClientRect = () => ({ top: -3000, bottom: middle + 200, height: 1 }) as DOMRect
    next!.getBoundingClientRect = () => ({ top: middle + 20, bottom: middle + 900, height: 1 }) as DOMRect
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('很長的貼文')
  })

  it('相簿只存看得到的圖片，並註明未存入的張數', async () => {
    render(`<div role="main">${post({
      message: '相簿貼文 <a href="/hashtag/9">+9</a>',
      images: `<a href="/photo/1"><img src="https://cdn.example/1.jpg" width="600"></a>
        <a href="/photo/2"><img src="https://cdn.example/2.jpg" data-width="600"><div><div>+3</div></div></a>`,
    })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe(
      '相簿貼文 +9\n\n![](https://cdn.example/1.jpg)\n\n![](https://cdn.example/2.jpg)\n\n' +
        '> 相簿另有 3 張圖片未顯示在頁面上，因此沒有存入筆記',
    )
  })

  it('外部連結還原成原網址，主題標籤與站內連結只留文字', async () => {
    const external = `https://lm.facebook.com/l.php?u=${encodeURIComponent('https://example.com/a?x=1&fbclid=abc')}&h=track`
    render(`<div role="main">${post({
      message: `<div dir="auto"><a href="/hashtag/demo?__eep__=6">#示範</a> 參考 <a href="${external}">example.com/a</a></div>`,
    })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe(
      '\\#示範 參考 [example.com/a](https://example.com/a?x=1)',
    )
  })

  it('找不到貼文時回 undefined', async () => {
    render('<div role="main"><p>載入中</p></div>')
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
  })
})

describe('readSelectedPost', () => {
  it('標題只取內文第一行，不含查看更多按鈕', async () => {
    render(`<div role="main">${post({
      message: '<div dir="auto">第一行</div><div dir="auto">第二行…<div role="button">查看更多</div></div>',
    })}</div>`)
    expect(await readSelectedPost(...select(messages()[1]!), 'https://www.facebook.com/')).toEqual({
      url: POST,
      title: '第一行',
      author: '示範作者',
    })
  })

  it('選取留言時，來源是留言所屬的貼文，作者留空', async () => {
    render(`<div role="main">${post({ message: '貼文', rest: comment('留言') })}</div>`)
    const reply = document.querySelector('[role="article"] [role="article"] [dir="auto"]')!
    expect(await readSelectedPost(...select(reply), PAGE)).toEqual({ url: POST, title: '貼文' })
  })

  it('從貼文選到自己的留言時不記作者，往上或往下選結果相同', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">貼文</div>', rest: comment('留言') })}</div>`)
    const reply = document.querySelector('[role="article"] [role="article"] [dir="auto"]')!
    expect(await readSelectedPost(...select(messages()[0]!, reply), PAGE)).toEqual({ url: POST, title: '貼文' })
  })

  it('跨出一篇貼文時不記作者，標題取選取的文字，來源記目前頁面並去掉追蹤參數', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">第一篇</div>' })}
      ${post({ author: '其他作者', link: `${PAGE}/posts/pfbidOther`, message: '<div dir="auto">第二篇</div>' })}<p>頁尾</p></div>`)
    const [first, second] = messages()
    const [range] = select(first!, second!)
    expect(await readSelectedPost(range, '第一篇\n第二篇', `${PAGE}?__tn__=x&fbclid=y&v=1#z`)).toEqual({
      url: `${PAGE}?v=1`,
      title: '第一篇',
    })
    expect(await readSelectedPost(...select(second!, document.querySelector('p')!), PAGE)).not.toHaveProperty('author')
  })

  it('連點三下選取一段時，終點落在下一篇開頭仍算同一篇', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">第一篇</div>' })}${post({ message: '<div dir="auto">第二篇</div>' })}</div>`)
    const [first, second] = messages()
    const [range, text] = select(first!)
    range.setEnd(second!.firstChild!, 0)
    // 標頭與時間沒有內容時，瀏覽器仍會把終點放在下一篇
    for (const el of document.querySelectorAll('[role="article"] > a, [role="article"] h3, [role="button"]')) el.textContent = ''
    expect((await readSelectedPost(range, text, PAGE))?.url).toBe(POST)
  })

  it('選到連結預覽等內文以外的文字時不記作者', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">貼文</div>', rest: '<a id="card" href="https://example.com/">新聞標題</a>' })}</div>`)
    const card = document.getElementById('card')!
    expect(await readSelectedPost(...select(card), PAGE)).toEqual({ url: POST, title: '貼文' })
    expect(await readSelectedPost(...select(messages()[0]!, card), PAGE)).not.toHaveProperty('author')
  })

  it('選取範圍帶到看不見的文字時仍算同一篇', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">貼文</div>', rest: '<span id="end" hidden>隱藏</span>' })}</div>`)
    expect((await readSelectedPost(...select(messages()[0]!, document.getElementById('end')!), PAGE))?.author).toBe('示範作者')
  })

  it('點三下選取最後一段時，範圍跨過不能選取的按鈕仍記作者', async () => {
    for (const style of ['user-select: none', 'visibility: hidden']) {
      render(`<div role="main">${post({ message: '<div dir="auto">貼文</div>', rest: `<div id="end" style="${style}">所有心情</div>` })}</div>`)
      const [range] = select(messages()[0]!, document.getElementById('end')!)
      for (const button of document.querySelectorAll<HTMLElement>('[role="button"]')) button.style.userSelect = 'none'
      expect((await readSelectedPost(range, '貼文', PAGE))?.author, style).toBe('示範作者')
    }
  })

  it('選取分享影片的文字時，來源不記成原作者的影片', async () => {
    const card = share({ note: '我的想法', target: '/reel/123' }).replace(`${POST}?__cft__=track`, '#')
    render(`<div role="main">${card}</div>`)
    expect((await readSelectedPost(...select(messages()[0]!), 'https://www.facebook.com/'))?.url).toBe(PAGE)
  })

  it('選取分享貼文時不記作者，標題取選取的文字', async () => {
    render(`<div role="main">${share({ note: '我的想法' })}</div>`)
    const [note, original] = messages()
    expect(await readSelectedPost(...select(note!), PAGE)).toEqual({ url: POST, title: '我的想法' })
    expect(await readSelectedPost(...select(original!), PAGE)).toEqual({ url: POST, title: '原貼文內容' })
  })

  it('分享者沒有時間連結時，來源不記成原貼文', async () => {
    const card = share({}).replace(/<a href="[^"]*track">3 小時<\/a>/, '')
    render(`<div role="main">${card}</div>`)
    expect((await readSelectedPost(...select(messages()[0]!), PAGE))?.url).toBe(PAGE)
  })

  it('選取的貼文讀不到網址時，來源記作者的頁面，不記成目前網址的貼文', async () => {
    render(`<div role="main">${post({ message: '<div dir="auto">別篇貼文</div>' }).replace(`${POST}?__cft__=track`, '#')}</div>`)
    const selected = select(messages()[0]!)
    expect((await readSelectedPost(...selected, `${PAGE}/posts/pfbidOther`))?.url).toBe('https://www.facebook.com/demo.page')
  })

  it('作者網址以編號表示時，來源保留編號、去掉追蹤參數', async () => {
    const card = post({ message: '<div dir="auto">貼文</div>' })
      .replace(`${POST}?__cft__=track`, '#')
      .replace('href="/demo.page"', 'href="/profile.php?id=123&amp;__cft__=x"')
    render(`<div role="main">${card}</div>`)
    expect((await readSelectedPost(...select(messages()[0]!), PAGE))?.url).toBe('https://www.facebook.com/profile.php?id=123')
  })

  it('選取的文字不在任何貼文裡時回 undefined', async () => {
    render('<div role="main"><p>簡介</p></div>')
    expect(await readSelectedPost(...select(document.querySelector('p')!), PAGE)).toBeUndefined()
  })
})
