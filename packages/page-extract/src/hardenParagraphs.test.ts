// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { hardenParagraphs } from './hardenParagraphs'

describe('hardenParagraphs', () => {
  const post = () => document.getElementById('post')!
  beforeEach(() => {
    document.body.innerHTML = '<div id="post" style="white-space: pre-wrap;">第一段\n\n第二段</div>'
  })

  it('抽取期間把換行補成 br，還原後節點與內容都和原本相同', () => {
    const text = post().firstChild
    const restore = hardenParagraphs(document)
    expect(post().innerHTML).toBe('第一段<br>第二段')
    restore()
    expect(post().childNodes).toHaveLength(1)
    expect(post().firstChild).toBe(text)
    expect(post().textContent).toBe('第一段\n\n第二段')
  })

  it('抽取期間頁面自己重畫時，還原不拋錯，也不動新的內容', () => {
    const restore = hardenParagraphs(document)
    post().replaceChildren(document.createTextNode('重畫後的內容'))
    expect(() => restore()).not.toThrow()
    expect(post().textContent).toBe('重畫後的內容')
  })

  it('連結與清單裡的換行不處理', () => {
    post().innerHTML = '<a href="/a">甲\n乙</a><ul><li>丙\n丁</li></ul>'
    const html = post().innerHTML
    hardenParagraphs(document)
    expect(post().innerHTML).toBe(html)
  })
})
