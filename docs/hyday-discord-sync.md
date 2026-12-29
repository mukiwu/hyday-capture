# 與 Hyday Discord 外部擷取的同步

Hyday 的 Discord 外部擷取頻道，要產出跟這個擴充元件一模一樣的筆記。兩邊不共用程式碼，Hyday 那邊是手動搬過去的一份，目前同步到 0.1.8

改了下面這些檔案，發版後要記得到 hyday-source 同步一次

- `packages/organize-engine/src/` 的 fences、filename、frontmatter、imageAssets、index、noteType、rawClipping、types、videoEmbeds、youtube
- `packages/page-extract/` 整個套件，測試頁面在 `testing/suites.ts`。啟用哪些網站由呼叫端傳入，擴充元件的清單在 `apps/extension/src/extract/content.ts`
- `apps/extension/src/capture/localizeImages.ts`，以及 `apps/extension/src/net/` 的 imageFetch 與 imageAccess
- defuddle 需升到 0.19.13，兩邊版本不同時抽取結果可能不同；`packages/organize-engine/src/` 的 paragraphBreaks 已刪除，桌面版一併移除
- 桌面版不搬 imageAccess，圖片下載沿用桌面版自己的內網檢查
- 桌面版不啟用 Notion，也不提供選取擷取，所以不傳入 `notionSource`，也不引用 `@hyday-capture/page-extract/selection`，檔案本身不用刪改
- `packages/page-extract/` 會整份複製到 hyday-source，所以不能引用套件外的檔案，需要的外部套件寫在它自己的 `package.json`
- `packages/organize-engine/` 的 `tsconfig.json` 引用了套件外的共用設定，複製過去測試會失敗，所以只複製 `src/` 與 `package.json`

完整的檔案對照與刻意不搬的部分，見 hyday-source 的 `docs/lore/discord/business-rules.md`，標題是外部擷取與 Hyday Capture 各自維護
