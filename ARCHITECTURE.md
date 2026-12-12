# 生活手帳 Life Log — 架構地圖

版本對應：2026-12-12.4（前端 `APP_VERSION`／後端 `BACKEND_VERSION`／`sw.js` `CACHE_NAME` 三處一致）

個人生活紀錄 PWA：靜態前端 + Google Apps Script 後端 + Google Sheets/Drive 資料層。
本文件是維護用的模組地圖；安裝與部署步驟見 `設定說明.md`，問題清單見 `健檢報告-2026-12-12.md`。

```
手機/瀏覽器 PWA (index.html + sw.js + manifest.json, GitHub Pages)
        │  HTTPS POST {action, token, ...參數}（token 不進網址）
        ▼
Google Apps Script Web App（Code.gs + YearlyReport.gs + Logo.gs，共用全域範圍）
        ├── Google Sheets（資料分頁，程式自動建立）
        ├── Google Drive（照片、年度/月報 PDF、備份）
        ├── Script Properties（金鑰、session 雜湊、AI 用量、狀態）
        ├── CacheService（快取、冪等、限流、AI 冷卻）
        ├── AI providers：Gemini / OpenRouter / Groq（統一 callAI_ 入口、自動備援）
        ├── LINE Messaging API（webhook 查詢/登打、提醒推播）
        └── Android Health Connect webhook（體重/體脂/運動同步）
時間觸發器：每晚彙整、月報、年度報告、電力提醒、備份（見設定說明觸發器表）
```

## 檔案一覽

| 檔案 | 規模（約） | 角色 |
|---|---|---|
| `index.html` | 13,800 行 | 前端全部：版面、樣式、互動、API 呼叫、離線佇列、草稿 |
| `Code.gs` | 8,900 行 | 後端全部：API 路由、驗證、CRUD、AI、電力、LINE、健康同步、備份、增量同步、歸檔 |
| `YearlyReport.gs` | 1,500 行 | 每月增量月報＋年度報告 PDF（可續跑狀態機） |
| `Logo.gs` | 120 KB | 報告封面 Logo/雲朵 base64 內嵌 |
| `sw.js` / `manifest.json` / `icons/` | 小 | PWA 外殼快取與安裝設定（不快取資料） |
| `tests/run-tests.js` | 本機 | 後端純函式自動化測試（Node vm + GAS stub） |
| `tools/build-minify.js` | 本機 | 前端保守壓縮（實驗性，產出 `dist/index.html`） |

## Code.gs 模組地圖

單檔內以區段註解分隔（`// ---------- 區段 ----------`），主要區段由上而下：

| 區段 | 內容 |
|---|---|
| 基本設定 | 分頁名稱常數、`BACKEND_VERSION`、時區（統一試算表時區）、日期/時間正規化、`validateHeaders_` 表頭位置驗證 |
| 經期／每日心情／每日身體狀況 | PeriodLog、PeriodDaily、DailyMood CRUD 與狀態計算 |
| 共用防呆工具 | `isValidDateStr_`、`checkDate_`、`checkTimeStr_`、`sha256Hex_`、遮罩、冪等 `idempotent_`、可重入鎖 `withScriptLock_` |
| 名言佳句／首頁名言輪替 | Quotes CRUD、收藏、垃圾桶、每日輪替 |
| 類別／健身／股票等 CRUD | Categories（預設類別一次性播種）、FitnessProfile、ExerciseCheck/Link、GymLog、BodyStats、StockLog |
| 效能：版本化快取 | `bumpVersion_`／`cachedByVer_`，寫入後失效讀取快取 |
| 備份／健康檢查 | Sheets 備份、整包 JSON 備份還原（`backupToDrive`/`restoreFromBackup`）、`healthCheck` 觀測（觸發器、列數、session 數、時區、AI 冷卻） |
| Web App 入口 | `doGet`（相容保留）／`doPost`（主入口）；`GET_ACTIONS_` 清單內的讀取 action 兩邊都能打，前端一律 POST body 帶 token |
| 帳號授權 | Google ID Token 換 session、passcode 換 session（限流）、session 只存 SHA-256 雜湊、格式＋`hasOwnProperty` 查表、fail-closed |
| 紀錄 CRUD／查詢 | Entries 新增/編輯/刪除（clientId 冪等、照片上傳 Drive、縮圖 URL）、依日期查詢、票價欄位 |
| AI 層 | `callAI_` 統一入口（總時限、provider 備援、重試語意、冷卻）、Provider Adapters（Gemini/OpenRouter/Groq）、AI 用量彙總 `AI_USAGE_yyyy-MM`、連續失敗 LINE 預警 |
| AI 彙整功能 | 每日彙整/指引/祝福/肯定語、週/月/年彙整、票根辨識、健身評估與菜單 |
| 票根收藏／統計與搜尋 | 票根牆、月統計、搜尋（索引正規化比對）、回顧（那年今天） |
| 每日自動觸發／補齊 | `autoGenerateTodaySummary`（唯一一套每晚彙整）、backfill 補漏（保險續跑 trigger）、提醒推播 |
| 電力 | 累進電價試算、計費期間、每日分攤、讀數/帳單 CRUD、舊表 mirror 同步（安全閥防整批刪除）、預測與預算提醒 |
| LINE Bot | webhook（secret 參數＋userId 白名單＋去重）、查詢/登打讀數與帳單（session 綁使用者＋過期） |
| 健康同步 | Health Connect webhook（金鑰、日期檢查、批次上限）、體重/運動寫入 |
| 增量同步／歸檔 | `recordChange_` 寫 `ChangeLog`（含刪除墓碑）、`getChangesSince` 游標查詢、`archiveYearData` 舊年份歸檔（手動） |

### API action 概覽

約 140 個 action，單一驗證後 dispatch，未知 action 驗證後才回覆。分類：

- **讀取（GET_ACTIONS_，前端走 POST）**：`getEntries`、`getHomeBundle`、`getTodayOverview`、`getTicketWall`、`getAllPhotos`、`searchEntries`/`searchAll`、`getPeriodPageData`、`getFitPageBundle`、`getStockPageData`、`getElecSummary` 等模組 bundle、`healthCheck`、`getAIUsage`、`getChangesSince`、`exportAllData`
- **寫入**：`addEntry`/`updateEntry`/`deleteEntry`（及各模組 add/update/delete）、`toggleExercise`、`markPeriodDay`、批次匯入；add 型支援 `clientId` 冪等
- **AI 生成**：`generateSummary`、`generateWeeklySummary`、`generateMonthWrap`/`generateYearWrap`、`generateDailyGuidance`、`recognizeTicket`
- **設定/系統**：`saveAISettings`、`saveElecSettings`（憑證遮罩、空值保留）、`generateHealthSyncKey`（完整金鑰只回一次）、`setupReminderTriggers`、`backupToDrive`/`restoreFromBackup`、`archiveYearData`
- **登入**：`exchangeGoogleSession`、`exchangePasscodeSession`、`logout`（在一般驗證之前分流，各自驗證）
- **外部入口**（非 App action）：LINE webhook（`events` 陣列形狀分流）、Health Connect（`?src=hc`＋同步金鑰）

### 資料分頁（Sheets，程式自動建立）

| 分頁 | 用途 |
|---|---|
| `Entries` | 日常紀錄主表（日期/時間/類別/文字/照片/心情/票根 meta/自訂欄位） |
| `DailySummary`、`DailyGuidance`、`DailyBlessing`、`DailyAffirmation`、`WeeklySummary` | AI 每日/每週彙整與回饋 |
| `DailyMood` | 每日心情符號（一日一列） |
| `Categories` | 自訂類別（icon/顏色/順序） |
| `FitnessProfile`、`ExerciseCheck`、`ExerciseAutoLink`、`GymLog`、`BodyStats` | 健身設定、打勾狀態、自動同步連結、重訓、體重體脂 |
| `PeriodLog`、`PeriodDaily` | 經期區間與每日身體狀況 |
| `StockLog` | 股票交易紀錄 |
| `Quotes` | 名言佳句（含收藏/刪除墓碑） |
| `ElecReadingLog`、`ElecBills` | 電表讀數與帳單 |
| `ChangeLog` | 增量同步變更紀錄（含刪除墓碑） |
| `FoodLog`（舊） | 已停用飲食功能的歷史資料，程式不再讀寫 |

欄位以**固定索引**讀寫，`validateHeaders_` 在表頭錯位時報錯停寫，避免資料錯位。不要手動改表頭或插刪欄位。

Script Properties 存：金鑰（AI/LINE/健康）、登入設定、`AUTH_SESSIONS`（雜湊）、`AI_USAGE_yyyy-MM`、`YR_STATE`/`YR_RUNNING`（報告狀態）、分頁順序、自訂症狀等。清單與用途見設定說明。

## index.html 模組地圖

單檔：`<style>`（含深色模式色票）＋ 12 個 page 區塊 ＋ 4 段 inline script。

| Page | 功能 |
|---|---|
| `page-log` | 首頁/紀錄：今日總覽、心情、彙整、紀錄列表 |
| `page-record-hub` | 快速記錄入口（最近類別、模板） |
| `page-fit` | 健身：菜單打勾、體重、重訓 |
| `page-period` | 經期與每日身體狀況 |
| `page-stock` | 股票 |
| `page-electric` | 電力：讀數、帳單、預測 |
| `page-tickets` | 票根牆 |
| `page-quotes` | 語錄 |
| `page-photos` | 照片牆（漸進渲染） |
| `page-calendar` | 月曆熱力圖 |
| `page-stats` | 統計圖表 |
| `page-memory` | 回顧（那年今天、年度回顧） |

前端要點：

- API 統一走 `api()`/`postJSON`（逾時、錯誤正規化、`AUTH_REQUIRED` 跳鎖定畫面、寫入後快取失效）；token 只放 POST body 與 localStorage（session token，非密碼），登出清所有 `lifelog_*`。
- 離線佇列：新增紀錄離線入列（clientId 冪等、單筆失敗跳過、登入過期保留引導重登）；草稿自動保存於本機。
- 頁面快取（短 TTL＋背景更新）、列表序號防競態、樂觀更新（心情/打勾/收藏失敗回滾）。
- 輸出跳脫：`escapeHtml` 為主、顏色 hex 白名單、連結 scheme 白名單、列操作 `data-act` 事件委派。
- PWA：SW 只快取 App 外殼（同源 ok 回應、逐檔容錯、離線 navigation fallback），資料一律走網路；新版提示後 `SKIP_WAITING` 更新。

## YearlyReport.gs 模組地圖

- 入口：`autoYearlyReport`（1 月產生、2 月補跑）、`monthlyReport`（每月增量上個月）、`testYearlyReport`、`manualYearlyReport`（自動去年）、各 `setup*Trigger`（含時區、先刪後建）。
- 狀態機：`startYearlyReport_` → `yearlyReportContinue` 續跑；狀態存 `YR_STATE`（每完成一天存進度、建文件立刻存 docId、保險續跑 trigger、6 小時無進展寄信）；專屬 `YR_RUNNING` 旗標不佔全域鎖，App 寫入不被堵。
- 流程：`yrFillMissing_`（AI 補生成，上限 120 天）→ `yrCollect_`/`yrLoad_`（彙整資料）→ 逐日寫入 Google Doc（封面、目錄、心情色彩、照片格）→ 匯出 PDF 到 Drive 年份資料夾 → 完成通知（附未補/失敗/跳過清單）。
- 依賴 Code.gs 的時區、Entries 讀取、AI 生成、照片 URL 解析等函式，與 Logo.gs 的 `yrLogoBlob_`；三檔共用全域範圍，函式/常數不可同名。

## 部署關係

| 變更 | 部署動作 |
|---|---|
| `Code.gs`／`YearlyReport.gs`／`Logo.gs` | 貼回 Apps Script → 管理部署作業 → 新版本 → 部署（只存檔不生效） |
| `index.html`／`sw.js`／`manifest.json`／`icons/` | 上傳 GitHub Pages 同一層；版號三處同步（APP_VERSION/BACKEND_VERSION/CACHE_NAME） |
| 觸發器 | 貼程式不會自動生效，setup 函式各執行一次 |
| Script Properties | 線上專案設定，不在檔案內；換帳號重建時依設定說明逐項重設 |

前後端版本不一致時設定頁會提示；新前端依賴新後端契約（如憑證遮罩、增量同步）時，**後端先部署、前端再上傳**。

## 為何暫不拆檔（優化#20）

`Code.gs` 約 8,900 行、`index.html` 約 13,800 行，拆檔在一般專案是好事，但在這裡暫緩，原因：

1. **部署方式是手動貼上**：Apps Script 沒有版控部署流程，拆成十幾個 `.gs` 檔代表每次更新要逐檔貼上、漏貼一檔就整站出錯，且無法從檔案本身確認線上是哪一版。單檔＋版本常數反而好對照。
2. **GAS 全域範圍**：所有 `.gs` 共用全域，拆檔不帶來封裝，只帶來同名碰撞與載入順序問題；真正的邊界靠命名慣例（尾綴 `_` 為內部函式）與區段註解維持。
3. **前端單檔即部署單位**：GitHub Pages 上傳一個 `index.html` 最簡單，SW 外殼快取也單純；拆 JS/CSS 檔會增加快取版本管理與離線殼清單維護。
4. 已用其他手段降風險：自動化測試釘住關鍵純函式（`tests/`）、健檢與修復報告記錄決策、版本對照防半新半舊。

## 未來拆檔路徑（若要做）

前提是先改變部署方式，順序建議：

1. **先上版控與自動部署**：專案進 git，Apps Script 用 clasp push 部署（`appsscript.json` 一併版控，含時區、Docs API 進階服務、OAuth 範圍），前端用 GitHub Actions 部署 Pages。此步完成前不要拆。
2. **後端依領域拆 `.gs`**（clasp 會整包推送，漏貼問題消失）：`Auth.gs`、`Entries.gs`、`AI.gs`（callAI/用量）、`Fitness.gs`、`Period.gs`、`Stock.gs`、`Electric.gs`、`Line.gs`、`HealthSync.gs`、`Backup.gs`、`Sync.gs`（增量/歸檔），共用工具 `Util.gs`；`YearlyReport.gs`、`Logo.gs` 維持。拆完跑 `tests/run-tests.js`（需改為載入多檔）＋部署後實測。
3. **前端拆分**：`index.html` 拆出 `app.css` 與依 page 的 JS 模組，SW 殼清單同步更新；或導入建置步驟（bundler）把模組打包回單檔，部署單位不變。後者風險較低，建議優先。
4. **測試擴充**：拆檔後為每個模組的純函式補測試；AI/電力試算等邏輯優先。

在完成第 1 步之前，維持單檔＋區段註解＋測試的現況。
