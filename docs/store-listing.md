# Chrome Web Store 送審資料

送審時要填的欄位都整理在這裡，直接複製貼上

## 基本資訊

- 名稱：Hyday Capture（取自 manifest 的 name）
- 類別：生產力工具（Productivity）
- 語言：中文（繁體）
- 隱私權政策網址：https://github.com/mukiwu/hyday-capture/blob/master/PRIVACY.md

## 單一用途說明（Single purpose description）

把使用者正在看的網頁擷取成 Markdown 筆記，存進使用者自己選擇的本機資料夾，供 hyday 筆記 app 使用

## 權限理由（Permission justifications）

### host_permissions: <all_urls>

使用者可能想收藏任何網站的文章，擷取功能必須能在任意網頁上執行內文抽取，抽取 YouTube、Bilibili、Facebook 影片、X、Reddit 與 C2 Wiki 時，可能向該網站或其官方服務讀取字幕、影片資訊或貼文。另外文章內的圖片存放在各站自己的 CDN，擴充功能需要代替頁面下載這些圖片到本機，讓筆記離線可讀，跨網域下載必須由 service worker 帶著 host 權限發出，否則會被目標站的 CORS 擋下

### scripting

內文抽取（Defuddle）需要 live DOM 才能判斷正文邊界，只能在頁面內執行。擴充功能平常不在任何網頁放入程式，只在使用者主動觸發擷取時，把隨附的擷取程式載入當前頁面，或使用者選擇擷取的連結頁面，不載入遠端程式碼

### storage

在本機暫存右鍵選單與快捷鍵的擷取進度與結果，供彈出視窗顯示，關閉瀏覽器後清除，這些暫存資料不會離開裝置

### contextMenus

提供右鍵選單的三個擷取入口：擷取整頁、擷取選取內容、擷取連結

### declarativeNetRequestWithHostAccess

部分圖片 CDN 會拒絕沒有來源站資訊的下載請求。使用者主動擷取時，擴充功能會為正在下載的單一圖片建立暫時規則，把原文章的網站 origin 當成 Referer；同時阻擋這次下載連往本機或區域網路，並在轉址到其他網站時移除登入狀態。規則只套用於本擴充功能 service worker 發出的請求，下載完成立即移除，不會監看、封鎖或改寫使用者的瀏覽流量。擴充功能已有對圖片來源的 host permission，因此使用 WithHostAccess 版本，不額外取得網站權限

## 資料使用揭露（Privacy practices）

- 資料蒐集問卷勾選網站內容：擴充功能會處理使用者主動擷取的網頁內容。擴充功能沒有伺服器，開發者不會收到任何使用者資料，網頁內容在本機轉成 Markdown 後直接寫入使用者選擇的本機資料夾，擷取時只向使用者擷取的網站與其官方服務，以及內容中的圖片與內嵌貼文所在的網站發出讀取資料所需的請求
- 三項聲明全部勾選同意：不販售使用者資料給第三方、不將使用者資料用於單一用途以外的目的、不將使用者資料用於信用評估或借貸用途
- 遠端程式碼：無，所有程式碼都打包在擴充功能內

## 上架素材檢查清單

- [x] icon 128x128（隨包提交，manifest 已含 16/32/48/128）
- [x] 螢幕截圖 3 張（640x400），在 docs/store-assets/：popup 擷取成功、設定頁、Hyday 整理成果
- [ ] 小型宣傳圖 440x280（選填，有助曝光）
- [ ] 支援信箱（開發者儀表板帳號設定內填寫並驗證）

## 送審前置作業

- [ ] Chrome Web Store 開發者帳號（一次性註冊費 5 美元）
- [ ] 執行 pnpm --filter @hyday-capture/extension zip 產出上架 zip（apps/extension/release/）
- [ ] 上傳 zip 到開發者儀表板，填入上述欄位

## 審查注意事項

- <all_urls> 屬廣域 host 權限，會觸發較深入的人工審查，首次審查可能需要數天到數週
- 版本號更新規則：manifest 的 version 每次送審都要比前一版大
