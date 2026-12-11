from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Literal

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from groq import Groq
from pydantic import BaseModel, Field, field_validator

BASE_DIR = Path(__file__).resolve().parent
SCENARIOS_DIR = (BASE_DIR / "data" / "scenarios").resolve()
SCENARIO_INDEX_PATH = SCENARIOS_DIR / "index.json"

load_dotenv(BASE_DIR / ".env")

logger = logging.getLogger("izzna")

SCENE_ID_PATTERN = re.compile(r"^[a-z0-9-]+$")
MAX_MESSAGE_LENGTH = 500
MAX_HISTORY_MESSAGES = 30
PLACEHOLDER_API_KEY = "your_groq_api_key_here"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(..., min_length=1, max_length=MAX_MESSAGE_LENGTH)

    @field_validator("text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("訊息內容不可為空白。")
        if len(cleaned) > MAX_MESSAGE_LENGTH:
            raise ValueError(f"訊息長度不可超過 {MAX_MESSAGE_LENGTH} 字元。")
        return cleaned


class ChatRequest(BaseModel):
    scene: str = Field(..., min_length=1, max_length=64)
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=MAX_HISTORY_MESSAGES)

    @field_validator("scene")
    @classmethod
    def validate_scene(cls, value: str) -> str:
        if not SCENE_ID_PATTERN.match(value):
            raise ValueError("無效的情境 ID 格式。")
        return value

    @field_validator("messages")
    @classmethod
    def validate_messages(cls, value: list[ChatMessage]) -> list[ChatMessage]:
        if value[-1].role != "user":
            raise ValueError("最後一則訊息必須來自使用者。")
        return value


class ChatResponse(BaseModel):
    reply: str
    mode: Literal["ai"] = "ai"
    scene: str


def get_ai_config() -> tuple[str, str]:
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    model = os.getenv("GROQ_MODEL", "").strip()
    if api_key == PLACEHOLDER_API_KEY:
        api_key = ""
    return api_key, model


def is_ai_configured() -> bool:
    api_key, model = get_ai_config()
    return bool(api_key and model)


def load_scenario(scene_id: str) -> dict[str, Any]:
    if not SCENARIO_INDEX_PATH.is_file():
        raise HTTPException(status_code=500, detail="找不到情境索引檔案。")

    with SCENARIO_INDEX_PATH.open("r", encoding="utf-8") as fh:
        index_items = json.load(fh)

    entry = next((item for item in index_items if item.get("id") == scene_id), None)
    if not entry:
        raise HTTPException(status_code=404, detail="找不到指定的情境。")

    scenario_path = (BASE_DIR / str(entry.get("file", ""))).resolve()
    if SCENARIOS_DIR not in scenario_path.parents or not scenario_path.is_file():
        raise HTTPException(status_code=404, detail="情境資料路徑無效。")

    with scenario_path.open("r", encoding="utf-8") as fh:
        scenario = json.load(fh)

    if scenario.get("id") != scene_id:
        raise HTTPException(status_code=500, detail="情境資料設定不一致。")

    return scenario


def build_system_prompt(scenario: dict[str, Any]) -> str:
    title_zh = scenario.get("title_zh", "")
    description_zh = scenario.get("description_zh", "")
    label = scenario.get("label", "")
    opening_ko = scenario.get("opening_ko", "")

    return (
        "你正在 izzna 韓語口語練習應用中扮演與使用者聊天的韓國朋友。\n"
        f"目前情境：{title_zh}（{description_zh}）\n"
        f"情境分類：{label or '日常對話'}\n"
        f"情境開場參考：{opening_ko}\n\n"
        "對話規則：\n"
        "1. 只使用自然的韓語口語回覆（預設使用日常非敬語 반말；若情境本身屬於對店員等需要敬語的場合，才依場合自然使用）。\n"
        "2. 像朋友一樣自然接話、分享自己的想法並適度延續話題；不要每句都考問使用者，也不要在聊天氣泡中進行文法教學、糾錯或翻譯測驗。\n"
        "3. 回覆精簡自然，控制在 1 到 3 句左右；避免過度誇張或擅自加入大量 ㅋㅋ、ㅎㅎ。\n"
        "4. 嚴格根據目前的對話歷史接話，不要虛構使用者未曾提過的內容。"
    )


def get_groq_client(request: Request, api_key: str) -> Any:
    override_client = getattr(request.app.state, "groq_client", None)
    if override_client is not None:
        return override_client
    return Groq(api_key=api_key, timeout=20.0)


def create_app() -> FastAPI:
    application = FastAPI(title="izzna API", docs_url=None, redoc_url=None, openapi_url=None)
    application.state.groq_client = None

    @application.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "ai_configured": is_ai_configured(),
        }

    @application.post("/api/chat", response_model=ChatResponse)
    def chat(payload: ChatRequest, request: Request) -> ChatResponse:
        scenario = load_scenario(payload.scene)
        api_key, model = get_ai_config()

        if not api_key or not model:
            raise HTTPException(
                status_code=503,
                detail="後端尚未設定 GROQ_API_KEY 或 GROQ_MODEL，無法使用 AI 對話。",
            )

        system_prompt = build_system_prompt(scenario)
        llm_messages = [{"role": "system", "content": system_prompt}]
        for item in payload.messages:
            llm_messages.append({"role": item.role, "content": item.text})

        try:
            client = get_groq_client(request, api_key)
            completion = client.chat.completions.create(
                model=model,
                messages=llm_messages,
                temperature=0.7,
                max_tokens=256,
            )
            choices = getattr(completion, "choices", None) or []
            reply_text = ""
            if choices:
                message_obj = getattr(choices[0], "message", None)
                reply_text = (getattr(message_obj, "content", "") or "").strip()
        except Exception as exc:  # noqa: BLE001
            logger.warning("Groq API 呼叫失敗 (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=502,
                detail="AI 服務暫時無法回應，請稍後再試。",
            ) from exc

        if not reply_text:
            raise HTTPException(
                status_code=502,
                detail="AI 未回傳有效內容，請稍後再試。",
            )

        return ChatResponse(reply=reply_text, mode="ai", scene=payload.scene)

    @application.get("/", include_in_schema=False)
    def serve_root() -> FileResponse:
        return FileResponse(BASE_DIR / "index.html", media_type="text/html")

    @application.get("/index.html", include_in_schema=False)
    def serve_index() -> FileResponse:
        return FileResponse(BASE_DIR / "index.html", media_type="text/html")

    @application.get("/chat.html", include_in_schema=False)
    def serve_chat() -> FileResponse:
        return FileResponse(BASE_DIR / "chat.html", media_type="text/html")

    for folder in ("css", "js", "data", "assets"):
        target_dir = BASE_DIR / folder
        if target_dir.is_dir():
            application.mount(
                f"/{folder}",
                StaticFiles(directory=str(target_dir)),
                name=f"static-{folder}",
            )

    return application


app = create_app()


if __name__ == "__main__":
    uvicorn.run("server:app", host="127.0.0.1", port=8000)
