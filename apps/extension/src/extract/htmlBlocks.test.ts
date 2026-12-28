// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { splitLineBreaks } from './htmlBlocks'
import { markdownFrom, parseHtml } from './markdownConverter'

const URL = 'https://example.com/post'
const convert = (html: string) => {
  const page = parseHtml(html)
  splitLineBreaks(page)
  return markdownFrom(page, URL)
}

describe('splitLineBreaks', () => {
  it.each([
    ['段落', '<p>甲<br>乙<br><br>丙</p><p>丁</p>', '甲\n\n乙\n\n丙\n\n丁'],
    ['區塊裡的文字', '<div>甲<br>乙<p>丙</p>丁<br>戊</div>', '甲\n\n乙\n\n丙\n\n丁\n\n戊'],
    ['跨越換行的粗體與連結', '<p>前 <strong>甲<br>乙</strong> <a href="/a">後</a></p>', '前 **甲**\n\n**乙** [後](/a)'],
    ['整篇包在 font 裡的文章', '<font>一<br><br>二<br><blockquote>引用</blockquote>三<br>四</font>', '一\n\n二\n\n> 引用\n\n三\n\n四'],
    ['引言', '<blockquote>甲<br>乙</blockquote>', '> 甲\n> \n> 乙'],
    ['自己打的清單', '<p>用起來：<br>- 第一項<br>- <b>第二</b>項</p>', '用起來：\n\n- 第一項\n- **第二**項'],
    ['自己打的編號', '<p>步驟<br>1. 甲<br>2. 乙</p>', '步驟\n\n1. 甲\n2. 乙'],
    ['只有圖片的清單', '<p>截圖<br>- <img src="/a.png"><br>- <img src="/b.png"></p>', '截圖\n\n- ![](/a.png)\n- ![](/b.png)'],
    ['分隔用的符號、單獨的編號與圖說', '<p>甲<br>- <br>* * *<br>1. <br>乙<br><img src="/a.png"> - 圖說</p>', '甲\n\n\\-\n\n\\* \\* \\*\n\n1.\n\n乙\n\n![](/a.png) - 圖說'],
    ['項目是程式碼符號的清單', '<p>運算子<br>- <code>++</code><br>- <code>--</code></p>', '運算子\n\n- `++`\n- `--`'],
    ['以程式碼開頭的內容', '<p>用法<br><code>- x</code> 是負號<br>-1 不是清單</p>', '用法\n\n`- x` 是負號\n\n\\-1 不是清單'],
    ['圖片與文字', '<p>甲<br><img src="/a.png" alt="圖"><br>乙</p>', '甲\n\n![圖](/a.png)\n\n乙'],
  ])('%s裡的換行拆成段落', async (_name, html, expected) => {
    expect(await convert(html)).toBe(expected)
  })

  it('表格、清單、標題、連結與程式碼不拆開', async () => {
    const html = '<table><tr><th>甲<br>乙</th></tr><tr><td>丙<br>丁</td></tr></table><ul><li>戊<br>己</li></ul><h2>標<br>題</h2><p><a href="/a">連<br>結</a></p><pre><code>庚<br>辛</code></pre>'
    expect(await convert(html)).toBe(await markdownFrom(parseHtml(html), URL))
  })
})
