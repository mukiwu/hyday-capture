// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { loadMarkdownConverter, markdownFrom, parseHtml } from './markdownConverter'

describe('loadMarkdownConverter', () => {
  it('取得到真正的轉換器', async () => {
    // defuddle/full 是 webpack UMD bundle，結尾把整個模組收斂成 default，
    // 所以 `import { createMarkdownContent }` 型別上成立、執行時是 undefined。
    // 這條測試守住取法，換版本改了匯出形狀會在這裡紅，而不是擷取到一半才炸
    expect(typeof (await loadMarkdownConverter())).toBe('function')
  })
})

describe('markdownFrom', () => {
  // 2026-07-26 踩過：FB／X 的圖片外面包一層照片檢視頁的連結，Hyday 顯示成空白
  it.each([
    ['只包著圖片的連結拆掉', '<a href="https://e.com/photo?__cft__[0]=x"><img src="a.jpg" alt="圖 [1]"></a>', '![圖 \\[1\\]](a.jpg)'],
    ['一個連結包多張圖片時全部拆出來', '<a href="https://e.com/1"><img src="a.jpg"> <img src="b.jpg"></a>', '![](a.jpg) ![](b.jpg)'],
    ['圖說寫在連結裡的 figure 也拆掉', '</p><figure><a href="https://e.com/1"><img src="a.jpg"><figcaption>圖說</figcaption></a></figure><p>', '![](a.jpg)\n\n圖說'],
    ['連結裡還有文字時不動', '<a href="https://e.com/1"><img src="a.jpg"> 看照片</a>', '[![](a.jpg) 看照片](https://e.com/1)'],
    ['網址與提示文字裡的反引號不影響後面的程式碼', '<a href="https://e.com/?`" title="`">連結</a> <code>&lt;img src=x&gt;</code>', '[連結](https://e.com/?%60 "\'") `<img src=x>`'],
    ['程式碼裡的範例不動', '<code>[![](a.jpg)](</code> <code>&lt;img src=x&gt;</code>', '`[![](a.jpg)](` `<img src=x>`'],
  ])('%s', async (_name, html, expected) => {
    expect(await markdownFrom(parseHtml(`<p>${html}</p>`), 'https://example.com/')).toBe(expected)
  })
})
