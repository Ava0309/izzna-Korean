# izzna

用自然韓文和 AI 朋友聊天，需要時才查詞、看提示或回顧。介面採繁體中文；預設韓語半語，餐廳等情境依場合使用敬語。網站支援本機 AI 模式與 GitHub Pages 靜態 Demo。

目前為 **v1.0 核心功能交付版**（2026-12-14）。F01–F08 已實作。P6 開發環境回報 48 項 mock pytest 與三組瀏覽器整合測試通過；合併後使用者以真實 API 進行七組操作驗收，原先草稿輔助標為失敗、隨後回覆已無問題，其餘六組均回報通過。這是有限的手動驗收，不是全面語言品質或長期 API 成功率評測。詳見 [功能狀態](docs/IMPLEMENTATION_STATUS.md)、[P6 審查紀錄](docs/P6_REVIEW.md) 與 [交付報告](docs/FINAL_REPORT.md)。

## 系統架構與 Agent Workflow

```mermaid
flowchart TD
    U["使用者：韓文聊天／中文意圖"] --> UI["Web UI · HTML / CSS / JS"]
    UI --> API["FastAPI"]
    API --> C["Context Builder"]
    DB[("SQLite：會話、事件、計畫、隔離")] --> C
    C --> G["Groq：聊天／教學模型"]
    G --> V["輸出與來源驗證"]
    V --> UI
    V --> DB
    API --> P["規則式 Planning"]
    DB --> P
    P --> UI
```

```mermaid
flowchart LR
    A["Conversation"] --> B["Scaffolding：按需輔助"]
    A --> R["Reflection：主動回顧"]
    B --> R
    B --> M["Memory：來源紀錄"]
    R --> M
    M --> P["Planning：選擇目標"]
    P --> N["跨情境練習"]
    N --> R
```

這是使用者主動觸發、由程式控制狀態的學習循環，而非完全自主的多代理系統。聊天與教學使用 LLM，記憶檢索、資料驗證及目標排序由程式負責。

## 本機使用

```sh
conda activate izzna-Korean
pip install -r requirements.txt
test -f .env || cp .env.example .env
# 在 .env 填入自己的 GROQ_API_KEY 與已確認可用的 GROQ_MODEL
uvicorn server:app --host 127.0.0.1 --port 8000 --reload
```

開啟 `http://127.0.0.1:8000/`。不要覆蓋既有 `.env`。服務只供單一本機使用者；沒有帳號、登入或公開網路部署的存取控制。

`GROQ_CHAT_MODEL`、`GROQ_TEACHING_MODEL` 是選填設定，各自留空時沿用 `GROQ_MODEL`。不需要換模型；可繼續使用原本已配置的 `openai/gpt-oss-120b`。本次未新增或驗證其他模型 ID。GPT-OSS 聊天維持純文字、低 temperature、停用 reasoning；不使用先前失敗的聊天 Strict JSON Schema。只有已知 GPT-OSS 分支會帶 reasoning 參數，教學任務仍使用 JSON 與本機驗證。

## 聊天與學習

- 首頁提供自由聊天、健身、咖啡廳、週末與餐廳，共用聊天頁。後端可用時啟用 AI；API 失敗明確顯示錯誤，不靜默改用 Demo。
- 直接輸入韓文，也支援中韓混合內容。`[中文]` 是尚未完成的草稿標記，須先處理才可送出。等待回覆期間繼續編輯的下一句會保留。
- 「查韓文」接受單字、片語或完整中文想法（最多 500 字），完整傳入模型；先提供關鍵詞與組句方向。標記替換必須自己點選；完整參考句須主動展開「參考說法」。Demo 僅查固定詞庫。
- 「回覆方向」處理不知道聊什麼；單字、文法、句型提示處理知道意思但不會說。所有輔助都不自動送出或覆蓋草稿。
- 點角色訊息中的韓文詞語查看原形、詞幹、助詞／詞尾、變形、當句語氣與例句。AI 使用模型解析，不宣稱是確定性的形態分析器；無資料顯示未提供。
- 「檢查這句」主動檢查草稿；「回顧與練習」收納會話回顧、個人化練習、歷史及開始新聊天。自然口語不應被當成錯誤，替代表達分開顯示。
- 新聊天保留舊會話；同一情境重新整理會恢復目前會話。學習紀錄顯示實際對話及輔助，求助不等於答錯。清除功能位於歷史紀錄，仍需確認。

## 三層 Memory

資料保存在 `.local/learning.sqlite3`。瀏覽器 localStorage 只保存目前會話 ID，原文與事件在 SQLite；重啟可讀回。請不要刪除資料庫來更新程式。

1. **短期對話**：最近最多 29 則安全歷史訊息，加上最新輸入；不從被截斷的半個舊回合開始。
2. **長期聊天記憶**：`context.py` 統一建立上下文，以 Unicode 正規化、韓文／中文二字片段與英文詞搜尋最近 2,000 則使用者訊息。取最多 5 筆不重複的相關原文，附訊息 ID、會話、日期與情境；AI 訊息不作為使用者事實。沒有額外摘要模型呼叫或向量服務。
3. **學習記憶**：根據確實顯示的事件與完成計畫，區分接觸、曾需要輔助、實際錯誤、觀察到正確用法，以及有／無輔助正確完成；保留事件與訊息來源。最多提供 6 筆相關學習項目給聊天／教學功能。

檢索是字面相關性排序，不能保證跨語言同義、別名或完全沒有關鍵詞的指涉命中。日期和原文保留，模型被要求不要把舊偏好當成永久事實。Reflection 只評估目前會話最近 30 則安全訊息，模型端輔助證據另限 8,000 字元；UI 仍可查看最近 30 筆已顯示輔助。

## 回顧與 Learning Loop

Reflection 的新模型契約只需引用 `S2` 等短代號，後端映射成實際 user 訊息 ID 和逐字原文。未知來源、重複來源、沒有實際改動的錯誤修正一律拒絕。既有完整 ID／原文契約仍嚴格核對；資料不因新版而失效。來源驗證不等於證明模型的語言判斷正確。

個人化練習依真實紀錄排序：錯誤優先，再來是需要輔助，最後是接觸或正確用法。只合併正規化後相同目標，或實際查詞／解析已提供的詞形與原形對應，不猜測語意同義。

- 選擇練習 → 不同情境 → 自然聊天 → 主動完成回顧 → 下一個練習。
- 獨立正確完成降低複習優先度；相關輔助下完成保留；有證據錯誤提高。後來的新錯誤不會被舊成功紀錄蓋過。
- 相關輔助用詞彙重疊與已送出草稿檢查判斷；無關查詞不一律算依賴提示。這仍是可解釋的啟發式，尚不是完整語意判定。
- API 失敗不建立學習成果，可重試。沒有證據可繼續聊天；相同證據重複完成不重複評估。有證據錯誤也可結束這輪並進入下一輪。
- 可略過目標，直到有新證據再安排；「暫離練習」保留進度，之後可繼續。完成／略過後均可安排下一項。

## 舊資料與異常隔離

新增 `quarantine` 表，不移除舊表、原文或私人資料。偵測到舊異常 AI 回覆時，將該回覆及當時已存在、可能受它影響的後續分析事件隔離，相關計畫停用。隔離資料不再進入聊天、教學上下文、Reflection、Planning 或正常學習統計；之後的新正常操作可繼續累積。歷史 UI 顯示隔離說明，原文仍保留在 SQLite。

新聊天回覆先檢查長度、韓文內容、結構性推理標記及長段英文，再最多重試一次；失敗不寫入訊息或學習成果。此規則可能漏判新型外洩，亦可能拒絕長英文引用；不是完美分類器，不會靠無限擴充黑名單宣稱解決。

## API 與檔案

- `server.py`：FastAPI、Groq、輸入／輸出驗證及公開靜態資源白名單。
- `context.py`：回覆檢查、長短期檢索與學習證據分類。
- `learning.py`：SQLite、舊資料隔離、操作／顯示確認去重、Reflection。
- `planning.py`：有來源的目標選擇、跨情境計畫與評估。
- `js/app.js`、`chat.html`、`css/styles.css`：共用頁面與按需輔助。

`GET /api/health`；舊的 `POST /api/{chat|lookup|hints|analyze}` 保留但不持久化。

正式頁面使用 `POST /api/learning/sessions`、`GET /api/learning/sessions[/{id}]`、`POST /api/learning/actions/{chat|lookup|hints|analyze|check|review}`。操作帶 UUID、session_id 與 payload；相同 ID／內容重試不重複執行，改用其他內容回 409。輔助真正顯示後呼叫 `POST /api/learning/display/{id}`；失敗或 unknown 查詞不算學習成果。

Planning：`POST /api/learning/plans`、`GET /api/learning/plans/{id}`、`POST /api/learning/plans/{id}/{start|finish|skip}`。`DELETE /api/learning` 清除本機學習資料。不存在的記錄回 404、非法輸入回 422，上游拒絕／格式／證據失敗回 502，限流 429、逾時 504（Planning 評估失敗保留 active 與可重試訊息）。

## 測試

```sh
python -m pytest -q
node --check js/app.js
git diff --check
```

瀏覽器測試使用獨立暫存 SQLite 與 mock LLM，不讀寫私人資料庫、不呼叫 Groq：

```sh
python -m uvicorn ui_mock_server:app --app-dir tests --host 127.0.0.1 --port 8765
# 另一個終端；Playwright 只作為開發測試工具
npm install --prefix /tmp/izzna-browser-test playwright
PLAYWRIGHT_MODULE=/tmp/izzna-browser-test/node_modules/playwright node tests/browser_learning.cjs
PLAYWRIGHT_MODULE=/tmp/izzna-browser-test/node_modules/playwright node tests/browser_planning.cjs
PLAYWRIGHT_MODULE=/tmp/izzna-browser-test/node_modules/playwright node tests/browser_p6.cjs
```

測試預設使用 macOS Google Chrome；P6 腳本可用 `CHROME_PATH` 指定其他執行檔。後端驗證與瀏覽器案例詳見功能狀態；合併後已進行有限的使用者操作驗收；真實 JSON 長期成功率及韓語品質仍未量化。

## 靜態 Demo 與新增情境

GitHub Pages 僅提供 Demo，不能直接跑 Python／SQLite。全部前端資源與 API 使用相對路徑。純靜態 HTTP 伺服器只可在不含 `.env` 或私人資料的靜態副本使用；含私人檔案的專案請用本機 FastAPI 白名單服務。

新增 `data/scenarios/<slug>.json` 並更新 `data/scenarios/index.json`，共用 `chat.html?scene=<slug>`；不要複製頁面。沿用現有 schema、預設回覆與詞語解析欄位，詳見 [AGENTS.md](AGENTS.md)。

未實作：F09 語音、OCR、帳號系統；不在本次範圍。安全界線：Key 僅在後端，`.env`、`.local`、SQLite 不納入 Git，也不由靜態路由公開。
