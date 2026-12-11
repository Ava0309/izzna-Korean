# izzna

izzna 是一個以繁體中文輔助的韓語聊天練習原型。選擇日常情境，用自己的話與情境角色聊天；需要幫助時再打開提示或詞語解析。

## 核心功能（P1–P3 已實作，部分待驗收）

- **情境聊天（AI 模式／Demo 模式）**：
  - 選擇首頁的「自由聊天」或四個生活情境（健身日常、咖啡廳時間、週末計畫、餐廳點餐），共用 `chat.html?scene=<slug>` 進行韓文輸入與送出。
  - 連接本機 FastAPI 後端並設定 `GROQ_API_KEY` 與 `GROQ_MODEL` 後，預設啟用 **AI 模式**，依實際對話歷史進行多輪情境或自由聊天回覆（四情境已通過基本人工驗證；自由聊天模式已實作程式碼與 mock 測試，待以真實 API 驗收）。
  - 未連接後端（如 GitHub Pages 靜態部署）或手動切換時，維持 **Demo 模式**（依情境關鍵字與固定備用回覆模擬），並明確標示目前模式；API 失敗時會顯示錯誤訊息，不會靜默改用固定回覆。
- **AI 按需學習輔助**：
  - **動態回覆方向與漸進式提示（F02／F05）**：AI 模式下可依當前對話、選填中文意圖與草稿，按需展開「回覆方向」、「單字提示」、「文法提示」、「句型提示」與主動選擇的「參考說法」（`POST /api/hints`，**尚未經真實 Groq API 實測**）；Demo 模式保留固定資料提示。
  - 在輸入框附近開啟「查韓文」：AI 模式下呼叫 `POST /api/lookup` 依情境、近期對話與草稿提供任意中文詞語的結構化查詢（原形、詞性、適合語境詞形、詞形變化、例句，多義時列出候選差異；不代寫完整回覆）；Demo 模式下仍使用 `data/lookup.json` 固定詞庫，兩者明確區分且失敗時不靜默改用固定詞庫（F03，**已進行部分真實 API 查詞測試，穩定性待改善**）。
  - 草稿中的 `[中文]` 可點擊查詢，必須主動選擇詞形才替換標記；未處理的標記會阻止傳送。
  - **點詞與文法解析（F04）**：AI 模式下可點擊角色訊息中的任意韓文詞語，呼叫 `POST /api/analyze` 取得原形、詞性、繁中意思、詞幹、助詞／時態／語尾拆解、詞形變化與當句語氣，並於當前 session 依「句子＋詞語」快取（**尚未經真實 Groq API 實測**）；Demo 模式仍保留預整理詞表解析。
- 手機與桌面版面、鍵盤操作及關閉詞語解析視窗。對話僅保留在目前頁面，重新整理或切換情境會重置。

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

主動句子檢查與聊天回顧（F06）、持久化學習紀錄（F07）、Planning 情境重練（F08），以及語音與 OCR（F09）。目前不會儲存學習紀錄。

功能編號、驗收條件與下一階段依賴請見 [功能狀態](docs/IMPLEMENTATION_STATUS.md)；完整產品需求見 [產品規格](docs/IZZNA_PRODUCT_SPEC.md)。
