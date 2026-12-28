import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleFetchImageMessage } from './imageFetch'

const IMAGE_URL =
  'https://cdn.example.com/2026/08/13/example.png?imageView2/2/w/1120/format/webp'
const SOURCE_URL = 'https://news.example.com/post/1'
const SOURCE_ORIGIN = 'https://news.example.com/'

describe('圖片下載來源頁情境', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('CDN 要求 Referer 時，暫時替 service worker 請求帶上來源頁再清掉規則', async () => {
    let activeReferer: string | undefined
    const updateSessionRules = vi.fn(
      async (update: {
        addRules?: Array<{
          action?: { requestHeaders?: Array<{ header: string; value?: string }> }
        }>
        removeRuleIds?: number[]
      }) => {
        if (update.removeRuleIds) activeReferer = undefined
        const referer = update.addRules
          ?.flatMap((rule) => rule.action?.requestHeaders ?? [])
          .find((header) => header.header === 'Referer')?.value
        if (referer) activeReferer = referer
      },
    )

    vi.stubGlobal('chrome', {
      runtime: { id: 'hyday-capture-test' },
      tabs: { TAB_ID_NONE: -1 },
      declarativeNetRequest: {
        ResourceType: { XMLHTTPREQUEST: 'xmlhttprequest' },
        RuleActionType: { MODIFY_HEADERS: 'modifyHeaders' },
        HeaderOperation: { SET: 'set' },
        updateSessionRules,
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (activeReferer !== SOURCE_ORIGIN) return new Response('hotlink denied', { status: 403 })
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        })
      }),
    )

    const result = await handleFetchImageMessage(IMAGE_URL, SOURCE_URL)

    expect(activeReferer).toBeUndefined()
    expect(result).toMatchObject({ ok: true, contentType: 'image/webp' })
  })
})

describe('圖片要登入才給的情境', () => {
  // Notion 實案（2026-09-06）：app.notion.com/image/ 的圖匿名請求回 401
  // {"name":"UnauthorizedError","debugMessage":"Must be authenticated."}，
  // service worker 的 fetch 預設不帶 cookie，於是每張需要登入態的圖都下載失敗
  const NOTION_IMAGE = 'https://app.notion.com/image/attachment%3Aabc%3A01.card(ch13).jpg?table=block'
  const NOTION_PAGE = 'https://app.notion.com/p/demo-workspace/01-000000000001'

  function stubChrome() {
    vi.stubGlobal('chrome', {
      runtime: { id: 'hyday-capture-test' },
      tabs: { TAB_ID_NONE: -1 },
      declarativeNetRequest: {
        ResourceType: { XMLHTTPREQUEST: 'xmlhttprequest' },
        RuleActionType: { MODIFY_HEADERS: 'modifyHeaders' },
        HeaderOperation: { SET: 'set' },
        updateSessionRules: vi.fn(async () => {}),
      },
    })
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('回 401 時帶著使用者在該站的登入態重試一次', async () => {
    stubChrome()
    const credentialsUsed: Array<string | undefined> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        credentialsUsed.push(init?.credentials)
        if (init?.credentials !== 'include') {
          return new Response('{"name":"UnauthorizedError"}', { status: 401 })
        }
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        })
      }),
    )

    const result = await handleFetchImageMessage(NOTION_IMAGE, NOTION_PAGE)

    expect(credentialsUsed).toEqual(['omit', 'include'])
    expect(result).toMatchObject({ ok: true, contentType: 'image/jpeg' })
  })

  it('一次就拿得到的圖不會多帶登入態去要第二次', async () => {
    stubChrome()
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array([1]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await handleFetchImageMessage('https://example.com/cover.png', 'https://example.com/post/1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('帶了登入態還是要不到就照實回報失敗', async () => {
    stubChrome()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 403 })))

    const result = await handleFetchImageMessage(NOTION_IMAGE, NOTION_PAGE)

    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toContain('403')
  })

  it('其他網站的圖片要登入時，不帶登入態重試', async () => {
    stubChrome()
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await handleFetchImageMessage('https://private.example.org/a.png', 'https://example.com/post')

    expect(result).toMatchObject({ ok: false })
    expect(fetchMock.mock.calls.map(([, init]) => init?.credentials)).toEqual(['omit'])
  })

  it('不連本機與區域網路，網頁本身在同一個位址時照常下載', async () => {
    stubChrome()
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await handleFetchImageMessage('http://192.168.1.5/a.png', 'https://example.com/')).toMatchObject({ ok: false })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await handleFetchImageMessage('http://192.168.1.5/a.png', 'http://192.168.1.5/wiki')).toMatchObject({ ok: true })
  })

  /** 規則由瀏覽器執行，這裡檢查送出的內容：哪些網址會被擋、放行或移除 cookie */
  it('下載規則只套用在自己的請求，擋下本機位址，轉址到其他網站時移除 cookie，結束後清掉', async () => {
    stubChrome()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } })))
    const page = 'http://192.168.1.5/wiki'
    await handleFetchImageMessage('http://192.168.1.5/a.png', page)

    const [[added], [removed]] = vi.mocked(chrome.declarativeNetRequest.updateSessionRules).mock.calls as unknown as [
      [chrome.declarativeNetRequest.UpdateRuleOptions],
      [chrome.declarativeNetRequest.UpdateRuleOptions],
    ]
    const rules = added.addRules!
    for (const { condition } of rules) {
      expect(condition).toMatchObject({ initiatorDomains: ['hyday-capture-test'], tabIds: [-1], resourceTypes: ['xmlhttprequest'] })
    }
    const matches = ({ regexFilter, requestDomains }: chrome.declarativeNetRequest.RuleCondition, url: string) =>
      regexFilter ? new RegExp(regexFilter).test(url) : requestDomains!.some((domain) => `.${new URL(url).hostname}`.endsWith(`.${domain}`))
    const winner = (url: string) =>
      rules
        .filter(({ action, condition }) => action.type !== 'modifyHeaders' && matches(condition, url))
        .sort((a, b) => b.priority! - a.priority!)[0]?.action.type
    expect(winner('http://127.0.0.1/a.png')).toBe('block')
    expect(winner('http://192.168.1.6/a.png')).toBe('block')
    expect(winner('http://nas.local/a.png')).toBe('block')
    expect(winner('http://192.168.1.5/b.png')).toBe('allow')
    expect(winner('https://example.com/a.png')).toBeUndefined()

    const cookie = rules.find(({ action }) => action.requestHeaders?.some(({ header }) => header === 'Cookie'))
    expect(cookie?.condition.excludedRequestDomains).toEqual(['192.168.1.5'])
    expect(cookie?.action.responseHeaders).toEqual([{ header: 'Set-Cookie', operation: 'remove' }])
    expect(removed.removeRuleIds).toEqual(expect.arrayContaining(rules.map(({ id }) => id)))
  })

  it('同時要求兩張圖時逐張下載', async () => {
    stubChrome()
    let active = 0
    let most = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      most = Math.max(most, ++active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active--
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } })
    }))
    await Promise.all(['a', 'b'].map((name) => handleFetchImageMessage(`https://example.com/${name}.png`, 'https://example.com/')))
    expect(most).toBe(1)
  })

  it('回傳的是網頁時不當成圖片', async () => {
    stubChrome()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>登入</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })))
    expect(await handleFetchImageMessage('https://example.com/a.png', 'https://example.com/')).toMatchObject({ ok: false })
  })

  it('轉址到其他網站才要求登入時，不帶登入態重試', async () => {
    stubChrome()
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Object.defineProperty(new Response('', { status: 401 }), 'url', { value: 'https://other.example.org/login' }))
    vi.stubGlobal('fetch', fetchMock)

    await handleFetchImageMessage('https://example.com/a.png', 'https://example.com/')

    expect(fetchMock.mock.calls.map(([, init]) => init?.credentials)).toEqual(['omit'])
  })

  it.each([
    ['<!DOCTYPE html><html><body>登入</body></html>', false],
    ['\n<!-- 註解 -->\n<html lang="zh">', false],
    ['<?xml version="1.0"?><!DOCTYPE html>', false],
    ['<?xml version="1.0"?><!-- 圖 --><svg xmlns="http://www.w3.org/2000/svg"></svg>', true],
    ['<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" ""><svg></svg>', true],
    ['\u0089PNG', true],
    ['<!-- 圖示 --><svg><!-- 說明 --><title>示範</title></svg>', true],
    ['<!---->'.repeat(146) + 'x', true],
  ])('沒有標示類型時看內容開頭：%s', async (body, ok) => {
    stubChrome()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new TextEncoder().encode(body))))
    expect((await handleFetchImageMessage('https://example.com/a.png', 'https://example.com/')).ok).toBe(ok)
  })

  it('規則建不起來時仍匿名下載，但不跟著轉址也不帶登入態', async () => {
    stubChrome()
    vi.mocked(chrome.declarativeNetRequest.updateSessionRules).mockRejectedValue(new Error('失敗'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    await handleFetchImageMessage(NOTION_IMAGE, NOTION_PAGE)

    expect(fetchMock.mock.calls.map(([, init]) => [init?.credentials, init?.redirect])).toEqual([['omit', 'error']])
  })
})
