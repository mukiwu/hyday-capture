// @vitest-environment happy-dom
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
const comment = (text: string) =>
  `<div role="article" aria-label="示範訪客的留言"><a href="${POST}?comment_id=1">1 分鐘</a><div dir="auto">${text}</div></div>`

function render(html: string): void {
  document.body.innerHTML = html
  // happy-dom 不載入圖片也不排版，由屬性提供尺寸與位置
  for (const img of document.querySelectorAll('img')) {
    Object.defineProperty(img, 'naturalWidth', { value: Number(img.getAttribute('data-width') ?? 0) })
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-top]')) {
    const top = Number(el.dataset.top)
    const bottom = Number(el.dataset.bottom)
    el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect
  }
}

beforeEach(() => {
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
    ]) {
      expect(isFacebookPostPage(url), url).toBe(true)
    }
  })

  it('說明中心等文章型頁面與其他網站照一般網頁擷取', () => {
    for (const url of [
      'https://www.facebook.com/help/123',
      'https://www.facebook.com/privacy/policy/',
      'https://developers.facebook.com/docs/',
      'https://notfacebook.com/',
    ]) {
      expect(isFacebookPostPage(url), url).toBe(false)
    }
  })
})

describe('extractFacebookPost', () => {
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
    const pending = post({ author: '其他作者', message: '其他貼文' }).replace(`${POST}?__cft__=track`, '#')
    render(`<div role="main">${pending}${post({ message: '目標貼文' })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('目標貼文')
    render(`<div role="main">${pending}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
  })

  it('沒有時間連結的貼文，不用分享卡片的網址認定身分', async () => {
    const shared = post({ author: '其他作者', message: '其他貼文', rest: `<a href="${POST}">分享卡片</a>` })
    render(`<div role="main">${shared.replace(`${POST}?__cft__=track`, '/demo.page')}</div>`)
    expect(await extractFacebookPost(document, POST)).toBeUndefined()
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

  it('影片貼文保留影片網址，沒有貼文連結時以影片網址當來源', async () => {
    render(`<div role="main">${post({
      message: '<div dir="auto">影片說明 <a href="/reel/999">其他影片</a></div>',
      rest: '<a href="/demo.page/videos/123456/?__tn__=x">播放</a><video></video>',
    }).replace(`${POST}?__cft__=track`, '/demo.page')}</div>`)
    expect(await extractFacebookPost(document, PAGE)).toMatchObject({
      url: 'https://www.facebook.com/watch/?v=123456',
      contentMarkdown: '影片說明 其他影片\n\nhttps://www.facebook.com/watch/?v=123456',
    })
  })

  it('粉絲專頁只載入一篇貼文時，結果也顯示作者', async () => {
    render(`<div role="main">${post({ message: '唯一的貼文' })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.notice).toBe('已存入貼文，作者：示範作者')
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

  it('圖片以 200px 為界，留言裡的圖片不存', async () => {
    const reply = comment('留言').replace('</div></div>', '</div><img src="https://cdn.example/reply.jpg" data-width="800"></div>')
    render(`<div role="main">${post({
      message: '貼文',
      images: `<img src="https://cdn.example/199.jpg" data-width="199"><img src="https://cdn.example/200.jpg" data-width="200">`,
      rest: reply,
    })}</div>`)
    expect((await extractFacebookPost(document, PAGE))?.contentMarkdown).toBe('貼文\n\n![](https://cdn.example/200.jpg)')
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

  it('內部標記消失時，改用貼文裡最長的文字區塊', async () => {
    render(`<div role="main">${post({
      rest: `<div dir="auto">短句</div><div dir="auto">這是貼文真正的內文</div>${comment('這是一則比貼文還要長很多的留言內容')}`,
    })}</div>`)
    expect((await extractFacebookPost(document, POST))?.contentMarkdown).toBe('這是貼文真正的內文')
  })

  it('只有圖片的貼文以作者當標題', async () => {
    render(`<div role="main">${post({ images: '<img src="https://cdn.example/1.jpg" data-width="600">' })}</div>`)
    expect(await extractFacebookPost(document, POST)).toMatchObject({
      title: '示範作者 的貼文',
      contentMarkdown: '![](https://cdn.example/1.jpg)',
    })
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
    const selected = document.querySelector('[data-ad-rendering-role="story_message"] div')!.firstChild
    expect(await readSelectedPost(selected, 'https://www.facebook.com/')).toEqual({
      url: POST,
      title: '第一行',
      author: '示範作者',
    })
  })
})
