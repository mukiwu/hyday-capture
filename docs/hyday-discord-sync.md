# 與 Hyday Discord 外部擷取的同步

Hyday 的 Discord 外部擷取頻道，要產出跟這個擴充元件一模一樣的筆記。兩邊不共用程式碼，Hyday 那邊是手動搬過去的一份，目前同步到 0.1.8

改了下面這些檔案，發版後要記得到 hyday-source 同步一次

- `packages/organize-engine/src/` 的 fences、filename、frontmatter、imageAssets、index、noteType、rawClipping、types、videoEmbeds、youtube
- `apps/extension/src/extract/` 的 content、source、sources、articlePage、boundaryFallback、contentExtraction、defuddle、editable、facebookLinks、facebookPost、facebookVideo、hardenParagraphs、htmlBlocks、markdownConverter、notionPage、postBoundary、selection、substackPage、videoEmbeds、youtubeCollection、youtubePage
- `apps/extension/src/capture/localizeImages.ts`，以及 `apps/extension/src/net/` 的 imageFetch 與 imageAccess
- defuddle 需升到 0.19.13，兩邊版本不同時抽取結果可能不同；`packages/organize-engine/src/` 的 paragraphBreaks 已刪除，桌面版一併移除
- 桌面版不搬 notionPage 與 imageAccess，sources 需移除 notionPage，圖片下載沿用桌面版自己的內網檢查；selection 不提供選取擷取，但 source 與 facebookVideo 引用它的型別，需一併搬移或拆出型別

完整的檔案對照與刻意不搬的部分，見 hyday-source 的 `docs/lore/discord/business-rules.md`，標題是外部擷取與 Hyday Capture 各自維護
