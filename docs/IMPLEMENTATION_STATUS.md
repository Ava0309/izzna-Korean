# izzna 功能實作狀態

依 `docs/IZZNA_PRODUCT_SPEC.md`、P3 程式與既有開發回報同步；本次文件更新未執行新的瀏覽器或 API 測試。「Demo」指固定資料，並非完成正式 AI 功能。測試於 Chromium 375px 與 1440px，網址包含 repository 子路徑；各狀態不是對未來功能的承諾。

| 編號／功能 | 實際狀態與證據 | 與規格的差距及依賴 | 下一階段與可驗收條件 |
| --- | --- | --- | --- |
| F01 情境與自由聊天 | **情境聊天已人工驗證；自由聊天已實作（待真實 API 驗收）**：已完成 `server.py`（`GET /api/health`、`POST /api/chat`）、Groq SDK 串接、輸入驗證、靜態資源隔離、前端 AI／Demo 模式切換，以及首頁「自由聊天」入口（`free-chat`）與自由對話提示詞；`tests/test_server.py` 含 mock LLM 測試（待於 `izzna-Korean` 環境執行 `pytest`）。 | 自由聊天之真實 Groq API 對話自然度與話題轉換仍待人工驗收。 | 於 `izzna-Korean` 環境執行 `pytest`，並以真實 `GROQ_API_KEY` 實測自由聊天三輪以上對話。 |
| F02 回覆方向 | AI 按需提示已實作（`POST /api/hints`），Demo 保留。 | 真實 API 與瀏覽器驗收待完成。 | 依最新對話提供 2–3 個中文方向，不修改草稿。 |
| F03 中文查詢 | AI 查詞及草稿手動替換已實作，曾進行真實 API 操作。 | 曾出現 JSON、schema、截斷及速率限制錯誤；最新 low reasoning / strict schema 設定尚未完整驗收。 | 驗證不同詞形及多義、草稿完整性。 |
| F04 點詞解析 | AI 動態解析已實作（`POST /api/analyze`），角色訊息按空白切詞，session 快取；Demo 保留。 | 真實 API 與瀏覽器驗收待完成。 | 點詞、關閉、完整詞形說明與草稿保留。 |
| F05 漸進提示 | AI 按需單字、文法、句型及參考說法已實作（`POST /api/hints`），Demo 保留。 | 真實 API 驗收與持久化事件紀錄待完成。 | 分別展開提示；不預先生成或自動填入。 |
| F06 聊天回饋與回顧 | **P4 MVP 已實作並通過 mock API／瀏覽器驗證**：主動草稿檢查與會話回顧，原句、訊息 ID 與 user 角色由後端驗證。 | 真實 Groq 韓語品質及結構化輸出仍待人工驗收；僅回顧最近 30 則訊息與 30 筆輔助。 | 以自然韓文及真實錯誤人工確認不強制改寫、不誤判替代表達。 |
| F07 個人學習記憶 | **P4 MVP 已實作並測試**：私有 SQLite 保存會話、角色訊息、查詞、解析、已顯示提示、草稿檢查及回顧證據；刷新恢復、歷史與確認清除。 | 僅本機單一使用者；F08 練習排程與掌握程度更新未實作。 | 重啟讀取、去重、未顯示／失敗排除及來源驗證已通過測試；下一階段以事件／訊息 ID 做 Planning。 |
| F08 Planning 與針對性複習 | **P5 MVP 已實作**：規則選擇真實目標，跨情境啟動會話，目標限定 Reflection 後更新持久記憶與優先度。 | 模型語言判斷未真實驗收；所有輔助保守算有輔助，語意近似目標未合併。 | mock 完整循環及例外測試通過；不宣稱單次成功即掌握。 |
| F09 朗讀、OCR 等 | **尚未實作**。 | 依賴合適的 TTS、截圖處理／OCR 與隱私設計。 | 後續分別驗證詞句朗讀、語音選擇及截圖保留上下文。 |

## AGENTS.md 延伸性驗證

Commit `71d8a60` 僅新增 `data/scenarios/restaurant-order.json` 並更新索引；沒有複製 HTML 或修改共用 JavaScript。四個情境在該 commit 的 Chromium 測試均能進入、聊天並開啟詞語解析。資料分離、索引欄位與相對路徑規則足以完成主要擴充；韓語語體規則允許餐廳服務場合採敬語。

歧義：最小 schema 的示例未包含實際 Demo 送出訊息必須使用的 `fallback_replies`，雖有文字描述仍未規定必填；首頁圖示由 `js/app.js` 固定依序分配，而非讀取各情境的 `emoji`，新增第四個情境時沿用既有圖示，僅修改 JSON 無法指定首頁圖示。需日後明確 schema 與圖示來源，不影響聊天載入。

## 建議順序

1. ~~建立安全 Python 後端與 F01 的小型 LLM 可行性程式~~（P1-A 程式碼與 mock 測試已撰寫，待安裝依賴執行 `pytest` 並以真實 Groq API 實測）。
2. F02–F05 動態輔助 MVP 已實作，集中於後續整合驗收。
3. 定義 F07 可持久化的會話與提示事件，再以真實資料完成 F06 回顧。
4. 以紀錄實作 F08 的跨情境重練並測試優先度，並持續驗證 F04 韓語解析品質。
5. 核心閉環穩定後再評估 F09 語音與 OCR。

## P4 驗證更新（2026-12-13）

基礎分支 `feature/learning-loop`，commit `33e937c`；工作分支 `work`。Conda `izzna-Korean` 下 24 項 pytest 通過；JavaScript 語法與 diff 空白檢查通過。Playwright／Chrome 使用 mock Groq 及隔離暫存資料庫驗證 1440px、375px、草稿保留、刷新、回顧、歷史、清除與 Demo 排除，無頁面 JavaScript 錯誤。未使用真實 Groq 驗證韓語品質。詳細 API、儲存與重現方式見 README 的 F06／F07 段落。

## P5 驗證（2026-12-14）

保留未提交 P4 修改，僅增加 F08 與必要整合。28 項 pytest、JavaScript 語法與 diff 檢查通過。完整循環及例外採 mock LLM／獨立暫存 SQLite，未呼叫真實 Groq，未推送或合併。詳細規則、API 與限制見 README 的 F08 段落。

P5 瀏覽器 smoke test 已通過：健身情境取得並保存提示 → 產生不同情境計畫 → 開始聊天 → 目標回顧 → 優先度 3 降至 2；無 JavaScript 頁面錯誤。
