# izzna

izzna 是一個以繁體中文輔助的韓語聊天練習原型。選擇日常情境，用自己的話與情境角色聊天；需要幫助時再打開提示或詞語解析。

## 核心功能（P1–P4 MVP，真實 API 品質仍待驗收）

- **情境聊天（AI 模式／Demo 模式）**：
  - 選擇首頁的「自由聊天」或四個生活情境（健身日常、咖啡廳時間、週末計畫、餐廳點餐），共用 `chat.html?scene=<slug>` 進行韓文輸入與送出。
  - 連接本機 FastAPI 後端並設定 `GROQ_API_KEY` 與 `GROQ_MODEL` 後，預設啟用 **AI 模式**，依實際對話歷史進行多輪情境或自由聊天回覆（四情境已通過基本人工驗證；自由聊天模式已實作程式碼與 mock 測試，待以真實 API 驗收）。
  - 未連接後端（如 GitHub Pages 靜態部署）或手動切換時，維持 **Demo 模式**（依情境關鍵字與固定備用回覆模擬），並明確標示目前模式；API 失敗時會顯示錯誤訊息，不會靜默改用固定回覆。
- **AI 按需學習輔助**：
  - **動態回覆方向與漸進式提示（F02／F05）**：AI 模式下可依當前對話、選填中文意圖與草稿，按需展開「回覆方向」、「單字提示」、「文法提示」、「句型提示」與主動選擇的「參考說法」（`POST /api/hints`，**尚未經真實 Groq API 實測**）；Demo 模式保留固定資料提示。
  - 在輸入框附近開啟「查韓文」：AI 模式下呼叫 `POST /api/lookup` 依情境、近期對話與草稿提供任意中文詞語的結構化查詢（原形、詞性、適合語境詞形、詞形變化、例句，多義時列出候選差異；不代寫完整回覆）；Demo 模式下仍使用 `data/lookup.json` 固定詞庫，兩者明確區分且失敗時不靜默改用固定詞庫（F03，**已進行部分真實 API 查詞測試，穩定性待改善**）。
  - 草稿中的 `[中文]` 可點擊查詢，必須主動選擇詞形才替換標記；未處理的標記會阻止傳送。
  - **點詞與文法解析（F04）**：AI 模式下可點擊角色訊息中的任意韓文詞語，呼叫 `POST /api/analyze` 取得原形、詞性、繁中意思、詞幹、助詞／時態／語尾拆解、詞形變化與當句語氣，並於當前 session 依「句子＋詞語」快取（**尚未經真實 Groq API 實測**）；Demo 模式仍保留預整理詞表解析。
- 手機與桌面版面、鍵盤操作及關閉詞語解析視窗。AI 會話與學習事件保留於本機 SQLite；同瀏覽器重新整理或返回情境時會恢復會話。Demo 不寫入學習紀錄。

## 目前限制

- AI 聊天已進行基本人工操作；完整對話品質、延遲與多輪驗收尚未完成，目前僅備妥 mock LLM 單元測試（需先安裝 Python 依賴後執行）。
- F03 AI 動態查詞（已知於 `openai/gpt-oss-120b` 曾出現偶發結構化輸出不穩定）、F02／F05 AI 動態提示與 F04 AI 點詞解析尚未經過完整真實 Groq API 實測。

## 本機使用與部署

### 1. 本機 AI 模式（FastAPI + Groq API）

建議在 `izzna-Korean` Conda 環境（Python 3.11）中安裝依賴並啟動後端：

```sh
conda activate izzna-Korean
pip install -r requirements.txt
test -f .env || cp .env.example .env
# 請自行編輯 .env 填入 GROQ_API_KEY 與 GROQ_MODEL
uvicorn server:app --host 127.0.0.1 --port 8000 --reload
```

啟動後瀏覽 `http://127.0.0.1:8000/`。後端僅公開必要 HTML 與 `css/`、`js/`、`data/`、`assets/` 靜態資源，`.env`、`.git` 與後端程式碼不對外開放。

執行 mock LLM 與安全性測試：

```sh
pytest
```

### 2. 純靜態 Demo 模式（無須 Python 套件）

建議使用上述 FastAPI 伺服器（未設定 API Key 時亦可使用 Demo）。純靜態 HTTP 伺服器僅適用於不含 .env 或私人資料的乾淨靜態副本：

```sh
python3 -m http.server 8000
```

瀏覽 `http://localhost:8000/`。情境 JSON 透過 `fetch` 載入，請使用 HTTP 伺服器，不要直接以 `file://` 開啟。部署 GitHub Pages 時，將儲存庫的根目錄設為發布來源即可；所有網站路徑均為相對路徑，也支援 repository 子路徑。

## 新增情境

參考 `data/scenarios/gym.json` 建立 `data/scenarios/<slug>.json`，在 `data/scenarios/index.json` 新增 id、標題、說明及檔案路徑。共用 `chat.html?scene=<slug>` 自動載入該情境。`responses` 的 `keywords` 和 `text` 定義關鍵字回覆，`fallback_replies` 定義輪替的預設備用回覆；`sentence_hints` 提供填空式句型。詞語解析與提示資料沿用現有欄位。詳見 `AGENTS.md`。

## 未來規劃，尚未實作

語音與 OCR（F09）。

功能編號、驗收條件與下一階段依賴請見 [功能狀態](docs/IMPLEMENTATION_STATUS.md)；完整產品需求見 [產品規格](docs/IZZNA_PRODUCT_SPEC.md)。

## F06／F07：主動回饋與本機學習紀錄

- 「檢查這句」檢查目前草稿，顯示原句、正確性、自然度、必要修正、繁中說明、文法詞形及可選替代表達；不覆蓋或送出草稿。草稿檢查與已送出訊息分開儲存。
- 「學習回顧」只分析目前會話最近最多 30 則訊息及 30 筆已顯示查詞／點詞／提示。每項錯誤及正確用法必須引用真實使用者訊息 ID，後端逐字核對完整原句及角色；不通過則拒絕整份結果。沒有使用者訊息時回空結果且不呼叫 LLM。單次正確不代表完全掌握。
- 「查看歷史學習紀錄」可在不呼叫 LLM 的情況下查看全部會話、訊息、回饋及輔助事件。統計直接由資料庫計算；同一訊息的同類回顧觀察不重複計數，草稿問題不計為聊天錯誤。訊息數包含情境開場。
- 「清除本機學習紀錄」經確認後刪除所有會話、訊息、事件與暫存結果，保留目前輸入草稿。請求進行中須等待完成再清除。

資料位於 `.local/learning.sqlite3`，不在 FastAPI 公開的靜態目錄內，且已加入 `.gitignore`。只服務本機單一使用者，請沿用 `127.0.0.1` 啟動，不以一般靜態 HTTP server 公開含私人資料的工作目錄。瀏覽器 localStorage 只保存各情境的會話 ID；實際內容由後端 SQLite 保存，伺服器重啟後仍可讀取。清除瀏覽器儲存空間後，舊會話仍可由歷史紀錄查看。

前端使用以下 API：

- `POST /api/learning/sessions`：以 UUID 建立或恢復會話及情境開場。
- `GET /api/learning/sessions`、`GET /api/learning/sessions/{id}`：歷史與詳細紀錄、真實統計。
- `POST /api/learning/actions/{chat|lookup|analyze|hints|check|review}`：傳入 `id`（操作 UUID）、`session_id` 及 `payload`；後端從資料庫取上下文，沿用既有 Groq client、模型及結構化輸出。相同操作 ID／內容重試回傳原結果，不重複呼叫 LLM 或記錄；ID 改配不同內容會回 409。
- `POST /api/learning/display/{id}`：前端確實顯示成功的查詞、解析或提示後確認，重複確認不重複計數。未顯示結果僅為暫存，排除於歷史事件、統計與回顧；unknown 查詞不計入。
- `DELETE /api/learning`：清除全部本機記憶。

既有 `/api/chat`、`/api/lookup`、`/api/hints`、`/api/analyze` 保留相容，但直接使用舊 API 不會建立持久紀錄；正式頁面已改走上述會話 API。Demo 互動及失敗請求不記為學習成果。記錄事件沒有額外 LLM 呼叫，Reflection 只在點擊時觸發。

### P4 驗證

使用 `izzna-Korean` Conda 環境執行 `python -m pytest -q`：24 項通過（含原有 12 項）。涵蓋 SQLite 重開後讀取、操作／顯示確認去重、失敗與 unknown 排除、草稿隔離、假 ID／AI 訊息／不符原句拒絕、成功查詞與點詞分開記錄及清除。另通過 `node --check js/app.js`、`git diff --check`。

`tests/browser_learning.cjs` 使用 Playwright 與本機 Chrome，配合隔離暫存 SQLite 的 mock 伺服器：

```sh
python -m uvicorn ui_mock_server:app --app-dir tests --host 127.0.0.1 --port 8765
# 另一個終端；Playwright 僅供開發測試，不是應用程式依賴
npm install --prefix /tmp/izzna-browser-test playwright
PLAYWRIGHT_MODULE=/tmp/izzna-browser-test/node_modules/playwright node tests/browser_learning.cjs
```

已驗證 1440px 桌機與 375px 手機、檢查不改草稿、聊天後刷新恢復、提示／回顧／歷史、取消與確認清除、Demo 排除及無 JavaScript 錯誤。測試未呼叫真實 Groq；韓語自然度、實際模型結構化回應穩定性仍需人工驗收。來源驗證保證引用存在，不代表能自動證明 LLM 的語言判斷正確。

## F08：個人化練習（P5 MVP）

AI 聊天頁點「開始個人化練習」，查看目標、來源事件、原因與情境，再點「開始練習」進入共用聊天頁。使用原有聊天與輔助功能，完成後點「完成練習並回顧」；計畫以 URL 的 Plan ID 恢復，不覆蓋一般會話。

確定性排序：有證據錯誤 5、查詞／單字或文法提示 3、點詞接觸或正確用法 1；同目標取最高值，再參考最近完成練習的優先度，同分按目標文字排序。來源種類分開保存，查詞不視為錯誤。優先選不同情境，使用現有情境開場，不為 Planning 額外呼叫 LLM；聊天系統提示帶入目標並自然創造使用機會。

新增 SQLite `plans` 表，保存目標、來源事件、原因、情境、開場、目標說明、狀態、session 關聯、評估結果及前後優先度。原有 P4 表保留；清除學習紀錄亦清除計畫。新增 API：`POST /api/learning/plans`、`GET /api/learning/plans/{id}`、`POST /api/learning/plans/{id}/start`、`POST /api/learning/plans/{id}/finish`。建立時優先返回未完成計畫，開始及已完成結果可安全重試。

完成時沿用 Reflection／Groq 設定，只評估目標表達的語意、文法與語境，驗證真實使用者 ID 及完整原句，不以字串命中當成成功。無輔助正確完成降低一級優先度（最低 0）；有輔助正確完成保留優先度；有證據錯誤提高優先度（最高 5）；空結果或 API 失敗保留未確認狀態。單次成功不代表掌握。MVP 保守將練習中任何已顯示輔助或草稿檢查視為有輔助，尚不精細判斷每次輔助與目標的關聯；語言判斷仍依賴 LLM，語意近似目標尚未合併。

P5 驗證：28 項 pytest 通過；JavaScript 語法與 diff 檢查通過。`tests/test_planning.py` 使用 mock LLM／獨立 SQLite 驗證完整循環、來源、跨情境、持久化、無紀錄、有輔助、證據不足及 API 失敗。`tests/browser_planning.cjs` 可配合同一 `tests/ui_mock_server.py` 執行一次 mock 瀏覽器 smoke test；未呼叫真實 Groq。

P5 瀏覽器 smoke test 已通過：健身情境取得並保存提示 → 產生不同情境計畫 → 開始聊天 → 目標回顧 → 優先度 3 降至 2；無 JavaScript 頁面錯誤。
