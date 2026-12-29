# 與 Hyday 桌面版共用擷取套件

Hyday 的 Discord 外部擷取頻道，要產出跟這個擴充元件一模一樣的筆記，所以兩邊用同一份擷取程式。正本在這個專案的 `packages/page-extract` 與 `packages/organize-engine`，桌面版用腳本取得固定 commit 的複本

## 改了共用套件之後

桌面版固定在某個 commit，這裡合併或發版都不會自動帶過去，要到 hyday-source 升級一次

1. 先把修改合併到這個專案的 master，並推送到 GitHub
2. 在 hyday-source 把固定的 commit 改成合併後的完整 commit，再執行複製腳本
3. 如果這次也升級了 defuddle，桌面版要先裝相同版本，因為版本不同時擷取結果可能不同，腳本也會停下來
4. 跑桌面版的測試與型別檢查，通過後再提交

不要直接改桌面版的複本，桌面版的測試會比對內容，改了就不會通過

完整步驟與桌面版自己維護的部分，見 hyday-source 的 `docs/lore/discord/business-rules.md`，標題是外部擷取與 Hyday Capture 共用擷取套件

## 改共用套件時要注意

- `packages/page-extract/` 會整份複製，所以不能引用套件外的檔案，需要的外部套件寫在它自己的 `package.json`
- `packages/organize-engine/` 只複製 `src/` 與 `package.json`，因為它的 `tsconfig.json` 引用了套件外的共用設定，複製過去測試會失敗
- 啟用哪些網站由呼叫端傳入，擴充元件的清單在 `apps/extension/src/extract/content.ts`。新增網站時，桌面版也要另外啟用才會生效
- 桌面版不啟用 Notion，也不提供選取擷取，所以不傳入 `notionSource`，也不引用 `@hyday-capture/page-extract/selection`
- 兩邊都會跑 `packages/page-extract/testing/suites.ts` 的整頁測試頁面，改了擷取結果時，測試頁面要一起更新

## 不在共用套件裡的部分

圖片下載由兩邊各自實作，升級複本不會帶過去。改了 `apps/extension/src/capture/localizeImages.ts` 或 `apps/extension/src/net/imageFetch.ts` 時，要另外確認桌面版需不需要跟著改。`apps/extension/src/net/imageAccess.ts` 不用帶過去，桌面版用自己的內網檢查
