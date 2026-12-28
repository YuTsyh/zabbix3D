# zabbix3D 機房 3D 監控

**從一則 Zabbix 告警，找到實體機櫃、設備和接線。** 點選主機或虛擬機就能查看資源趨勢，再沿電源線或網路線追查相鄰設備。機房配置與接線由使用者維護，監控數據透過 Zabbix 唯讀 API 取得。

[English](README.md) · [快速啟動](#快速啟動) · [體驗示範機房](#體驗示範機房) · [部署與維護](docs/operations.md) · [參與開發](CONTRIBUTING.md) · [MIT 授權](LICENSE)

![亮色模式的示範機房，左側是維運總覽，右側顯示三座機櫃、告警與合約提醒](docs/images/overview-zh.png)

自行部署 · **v0.5.0 測試版** · 繁體中文與英文 · 未連接 Zabbix 也能管理資產

在維運中心選擇「AI 診斷」，比對主機、VM、直接供電與網路設備的告警，查看 CPU、記憶體與磁碟趨勢。分析與預測可在本站完成。已啟用模型時，可先預覽去識別化證據，再決定是否送出。詳見 [AI 診斷](docs/operations.md#ai-diagnostics)。

從「維運總覽」開啟「3D 熱力圖・故障模擬・歷史回放」。在機房裡比較 CPU、記憶體、磁碟與健康風險，或選擇設備和纜線推算故障影響。模擬只在瀏覽器內執行。回放使用目前配置，從升級後每 5 分鐘取樣，最多顯示最近 24 小時的紀錄。詳見 [3D 分析](docs/operations.md#3d-analysis)。

在「維運總覽」開啟「告警事件 · AI 診斷 · 健康評分 · 巡檢報告」。從事件定位設備、查看主機與虛擬機的扣分明細，或下載巡檢日報和週報。伺服器每小時取樣，按台北時間彙整，保留最近 35 個日曆日。資料不完整時不給總分。詳見[運作與保存方式](docs/operations.md#operations-center)。

## 快速啟動

請使用支援 WebGL 的瀏覽器。下載專案後，在專案根目錄選擇一種方式啟動。

```sh
git clone https://github.com/YuTsyh/zabbix3D.git
cd zabbix3D
```

### Docker Compose

```sh
docker compose up -d --build --wait
docker compose exec api cat /keys/first-login.txt
```

開啟 [localhost:8080](http://127.0.0.1:8080/)，使用 `admin` 和剛取得的初始密碼登入。點選帳號變更密碼，確認新密碼已妥善保存，再移除金鑰磁碟區內的初始密碼檔。網頁預設只開放本機存取。

若要從空白機房開始，第一次啟動前在根目錄 `.env` 加入 `TWIN_EMPTY=true`。升級時請保留 `inventory` 和 `secrets` 兩個磁碟區。

### Node.js

使用 Node.js 24 和 npm。資料庫採用 SQLite。首次執行 setup 時，請保存終端機顯示的初始管理員密碼。

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm run setup --prefix backend
npm run dev --prefix backend
```

另開終端機，在專案根目錄執行 `npm run dev --prefix frontend`，開啟 [localhost:5173](http://127.0.0.1:5173/) 並以 `admin` 登入。若要略過示範資料，將首次 setup 指令改為 `npm run setup --prefix backend -- --empty`。

## 體驗示範機房

全新安裝且未設定 Zabbix 時，系統會建立 **Demo Lab**，含 3 座機櫃、17 台設備、29 條線路與 18 個模擬主機。模擬數據每 30 秒更新。以下畫面均來自內建範例。

1. 在「維運總覽」點選 **Demo Storage-B**，定位到 B 櫃第 5 至 8 U，查看磁碟空間不足的告警。
2. 點開 **Demo Compute-A → 虛擬機**，找到記憶體用量偏高的 **Demo-Queue**。直接點選 CPU、記憶體、磁碟或網路數值查看趨勢。管理員可在主機或虛擬機的趨勢圖選取磁碟、分割區或網卡，按「更名」設定共用別名。
3. 搜尋 **Demo Switch-B**，開啟「2D 線路圖」，查看連接埠、相鄰設備與中斷影響預覽。
4. 點選 **Demo API-C** 查看即將到期的合約。拉動頁面上方的吊燈可切換[暗色模式](docs/images/overview.png)。

**共用釘選：** 設備或虛擬機的釘選清單由所有登入使用者共用。點擊星號就會更新該清單，每份清單最多 40 項，每個鍵值上限 256 字元。單純查看設備不會上傳瀏覽器裡的舊釘選。若畫面顯示無法確認變更，請先確認最新清單再重試。斷線後載入的備援示範機房只能瀏覽。

| 切換網卡，對照收發流量 | 追查電源與網路接線 |
| --- | --- |
| [![兩張網卡與 24 小時雙向流量圖](docs/images/traffic.png)](docs/images/traffic.png) | [![交換器的六條網路線與一條電源線](docs/images/topology.png)](docs/images/topology.png) |

電源箭頭由供電端指向受電端。網路連線表示兩個連接埠相接，流量方向請看趨勢圖。影響預覽依已登錄的接線推算，實際路由、備援切換與服務狀態仍須另行確認。

<details>
<summary>查看虛擬機告警與實體主機的對應畫面</summary>

![機櫃 A 的 Compute-A 主機與三台虛擬機，Demo-Queue 顯示記憶體警告](docs/images/virtual-machines.png)

</details>

## 接上自己的 Zabbix

1. 正式使用前請從空白庫開始，或移除示範機房。到「管理」建立機房、機櫃、型號和設備。
2. 在本機或 HTTPS 網頁開啟「管理 → Zabbix → Zabbix API」，輸入 HTTPS 網址與唯讀 API 權杖，先「測試連線」，再「驗證並儲存」。
3. 在設備編輯頁綁定主機，或用群組、標籤及 CSV 選取主機後預覽批次匯入。請依實際情況核對 U 位和接線。
4. 管理員可從趨勢圖的「⋯」自訂數值來源與表格，統一設定合約提醒天數、調整巡檢順序。按 **Ctrl + Shift + F8** 可開啟系統日誌，macOS 使用 **⌘ + Shift + F8**。

[部署、API 權限與疑難排解](docs/operations.md) · [安全注意事項](SECURITY.md)

## AI 維運問答（選用）

按 **/** 聚焦搜尋，用 Tab 或方向鍵選設備，Enter 定位。**沒有相符設備且出現「Enter 詢問 AI」時，按 Enter 會把輸入文字與監控摘要直接送至已啟用的 AI 服務。** 請勿輸入機密。點 **AI** 或按 **Alt+Enter** 可在同一欄編輯問題，Tab 填入範例，Shift+Enter 換行，Esc 回搜尋。回覆中的設備與角度按鈕可直接定位。

點相機回到預設視角。右鍵或長按相機可將目前角度設為預設，依帳號和機房記在本機瀏覽器。

1. 管理員開啟 AI 設定，輸入相容 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) 的 API 根網址（如 `https://api.openai.com/v1`）或完整的 `/chat/completions` 網址及選用金鑰。按 **偵測模型** 由伺服器查詢同一路徑下的 [模型清單](https://developers.openai.com/api/reference/resources/models/methods/list/)，用關鍵字搜尋後點選或按 ↑ ↓ 和 Enter。查詢不會傳送機房資料或儲存設定。服務可能未開放清單或只列部分模型，仍可手動輸入模型 ID。
2. **測試連線**只送固定短訊息，可能產生費用。金鑰以圓點顯示，按欄內 **×** 清除後須儲存才生效，儲存前可按「復原」。新連線預設使用 `max_completion_tokens`。進階設定可調整回覆上限（128–4096 tokens）、逾時（10–120 秒，預設 45）、帶入的對話（0–3 輪，預設 3）與隨機度（0–2）。隨機度留空時不傳此參數，以支援固定設定的模型。僅支援文字回覆。確認模型、資料政策與費用後勾選開放並儲存。預設關閉，開放後所有登入者共用。
3. 後端預設接受 HTTPS。可用 `LLM_ALLOWED_ORIGINS` 設定逗號分隔的精確來源清單（協定、主機與非預設連接埠，不含路徑）。HTTP 或本機回環 IP 需明確列入，例如隔離測試用 `http://127.0.0.1:11434`。容器內的回環位址指向容器本身。正式環境請為網頁及模型端點啟用 HTTPS。修改環境設定後重啟後端。

系統會依問題與已選機房或設備縮小資料範圍。「測試」只送固定短訊息，不附監控資料。「最近五個事件」直接查已綁定主機的 [Zabbix event.get](https://www.zabbix.com/documentation/current/en/manual/api/reference/event/get)，依發生時間排序，包含已恢復的問題。每個問題只列一次，最多 20 筆。歷史事件無法讀取時，會註明只顯示快取中未恢復的告警。事件原文留在本系統。

「說明現有嚴重警告」限未抑制的 S4–S5 告警。每台設備按事件編號去重，S0–S1 不列入告警數。原文與來源主機只在登入後的畫面顯示。模型取得的是分類、等級、主機序號、確認狀態和時間等摘要。持續時間算至該來源主機最後一次快取更新。

新連線預設啟用多輪唯讀查詢。明確的單項讀值沿用一次問答。複雜問題以 Chat Completions 工具呼叫逐步取得所需資料，例如先查告警，再以回傳的設備代號查 CPU 或各主機槽位。後端驗證工具、參數和設備範圍，提供的事件摘要只含代號、時間、等級、恢復狀態及示範標記。每題最多 3 輪、合計 5 次唯讀查詢與 4 次模型請求，共用逾時。重複查詢會提前收尾。服務不支援時會採用能明確比對的項目或請你補充。這是內建的工具流程，無須部署 MCP 伺服器。問題、補充偏好與同範圍最多 3 輪前文可能送至模型，請勿輸入機密。快取數值無法證明歷史趨勢。模型分析遇到限流時可顯示本機讀值，系統不會自動重送。

每個帳號在每間機房各保留最近 20 則問答，含當時的告警與設備連結，加密儲存於 SQLite。重新整理或切回機房後，開啟 AI 可讀取紀錄，不會自動呼叫模型。「新對話」只重設模型前文並收起舊紀錄。垃圾桶按鈕需確認，僅清除自己的目前機房紀錄。刪除帳號、刪除機房或以取代方式還原機房時，對應紀錄會隨之刪除。升級原生部署時先備份資料庫和金鑰，再於 backend 執行 `npm run build` 和 `npm run db:push` 建立新資料表。

模型前文與儲存紀錄分開，前文僅保存在記憶體，閒置 15 分鐘到期。外部供應商另有資料保留政策。每帳號每分鐘最多 10 次問答，設定檢查另外計算。每個後端程序最多同時 6 次，預設逾時 45 秒。系統日誌只記錄設定變更。AI 設定和紀錄不含於機房 JSON 匯出。可設定獨立的 `LLM_ENCRYPTION_KEY`（至少 32 字元），未指定時從 `COOKIE_SECRET` 衍生金鑰。請妥善備份原金鑰。

## 備份與還原

在「管理 → 匯出」取得 **JSON v3.0**，可保存機房、設備、型號、線路、合約、乖乖位置、主機綁定、巡檢順序、自訂監控與使用說明等設定。匯入前先備份目標環境。

- **覆蓋還原** 會取代現有資產及可移轉設定。系統會核對檔案與寫入結果，失敗時整筆回復。
- **合併資產** 會更新相符的資產，保留目標端的系統設定。

帳號、連線憑證、系統日誌、問題回報、監控快取與外部模型檔不在 JSON 內。跨環境還原時，請另備模型檔並確認 Zabbix 主機 ID 對應。備份含設備名稱、備註與網路拓撲，請勿上傳到公開儲存庫。

## 新增語言包

以日文為例，在 `frontend/src/i18n/ja/` 新增下面兩個 JSON 檔案即可。其他語言請使用標準語系代碼，例如 `pt-BR` 或 `zh-CN`。繁體中文使用 `zh-TW`，`zh` 保留給既有的語言偏好。

**`locale.json`** 填入選單顯示的語言原名。

```json
{ "name": "日本語" }
```

**`common.json`** 可以先翻譯一個欄位。

```json
{ "loginView.signIn": "ログイン" }
```

1. 參照 [英文語言包](frontend/src/i18n/en)，保留檔名、鍵名與 `{{變數}}`。未翻譯的鍵或手冊章節可直接省略，畫面會回退英文。單複數須補齊該語言的形式，例如日文只需 `_other`。
2. 在專案根目錄執行 `npm ci --prefix frontend` 安裝相依套件，再執行 `npm run check:i18n --prefix frontend`。前端已安裝套件時可略過第一步。
3. 執行 `npm run build --prefix frontend` 並部署前端，或使用 `docker compose up -d --build`。加入第三個語言後，登入頁和儀表板會自動顯示語言選單。選取日文時，登入按鈕應顯示「ログイン」。

語言偏好的優先順序為手動選擇、建置時的 `VITE_DEFAULT_LANGUAGE`、瀏覽器語言、繁體中文。新增語言僅在選用時下載。管理員已儲存的中英文手冊內容會保留，其他語言的手冊由對應的 `handbook.json` 提供。更多規則請見[翻譯指南](CONTRIBUTING.md#localizing-the-interface)。

## 專案資訊

前端採用 React、TypeScript 與 Three.js，後端使用 Fastify、Prisma 和 SQLite。這是支援 Zabbix 整合的獨立專案。

[參與開發](CONTRIBUTING.md) · [MIT 授權](LICENSE) · [安全問題回報](SECURITY.md)

## 視角與維運

從機房旁的「視角」收藏角度、複製設備定位連結、切換顯示時區，或比較機櫃剩餘 U 位與可用連續空間。選取設備後，管理員可查異動紀錄。告警能跳轉至 Zabbix 事件，2D 影響預覽可協助追查多台告警設備共用的供電及網路連接點。詳見[設定與部署說明](docs/operations.md)。
