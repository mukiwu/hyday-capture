import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { notionSuite, pageSuite, selectionSuite, type RunPage, type TestWindow } from '@hyday-capture/page-extract/testing'
import { extractFromPage, packageExtension, removePackage, type Packaged } from './packagedContentScript'

let packaged: Packaged
beforeAll(async () => {
  packaged = await packageExtension()
}, 60_000)
afterAll(() => removePackage(packaged))

const run: RunPage = ({ selection, prepare, inspect, ...page }) =>
  extractFromPage(packaged, {
    ...page,
    message: { type: selection ? 'HYDAY_EXTRACT_SELECTION' : 'HYDAY_EXTRACT' },
    prepare: (window) => prepare?.(window as unknown as TestWindow, (url) => window.happyDOM.setURL(url)),
    inspect: (window) => inspect?.(window as unknown as TestWindow),
  })

describe('打包後的 content script', () => {
  pageSuite(run)
  notionSuite(run)
  selectionSuite(run)

  it('頁面載入中連按而載入兩次時，只註冊一次', async () => {
    const response = await extractFromPage(packaged, {
      url: 'https://example.com/post',
      html: '<html><head><title>示範文章</title></head><body><article><p>內文</p></article></body></html>',
      fetch: async () => new Response(''),
      loads: 2,
    })
    expect(response).toMatchObject({ ok: true })
  })
})
