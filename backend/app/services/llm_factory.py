"""
Multi-model LLM factory for BugLens.

Each service implements two interfaces:
  - analyze_code()           → structured JSON dict (for /reviews/analyze)
  - stream_analysis()        → async generator of text tokens (for /reviews/stream)
  - stream_chat_with_context() → async generator of text tokens (for /chat/query RAG)

All AI calls use real provider SDKs with the keys from app.core.config.
"""

import json
import logging
from abc import ABC, abstractmethod
from typing import Any, AsyncIterator

import httpx

from app.core.prompts import (
    CODE_REVIEW_SYSTEM_PROMPT,
    RAG_CHAT_SYSTEM_PROMPT,
    STREAMING_REVIEW_SYSTEM_PROMPT,
    STRUCTURED_FINDINGS_SYSTEM_PROMPT,
)
from app.services.api_key_resolver import (
    InvalidAPIKeyError,
    MissingAPIKeyError,
    ProviderName,
    normalize_provider,
    sanitize_key_from_message,
)

logger = logging.getLogger(__name__)


def _sanitize_error(exc: Exception, active_key: str | None = None) -> str:
    """Ensure API keys are never leaked into error messages."""
    return sanitize_key_from_message(str(exc), active_key)


def _build_findings_user_prompt(
    review_text: str, language: str, file_name: str | None = None
) -> str:
    file_line = f"File: {file_name}\n" if file_name else ""
    return f"Language: {language}\n{file_line}\nCode review text:\n{review_text}"


def _is_invalid_api_key_exception(provider: ProviderName, exc: Exception) -> bool:
    """Return True when *exc* represents an API key rejection from *provider*."""
    if isinstance(exc, InvalidAPIKeyError):
        return True
    status_code = getattr(exc, "status_code", None)
    if status_code is None and isinstance(exc, httpx.HTTPStatusError):
        status_code = exc.response.status_code

    if status_code in (401, 403):
        return True

    if type(exc).__name__ in ("AuthenticationError", "PermissionDeniedError"):
        return True

    if provider == "gemini" and status_code == 400:
        body = ""
        if isinstance(exc, httpx.HTTPStatusError):
            try:
                body = exc.response.text
            except Exception:
                body = ""
        text = f"{body} {exc}".upper()
        if "API_KEY_INVALID" in text or "API KEY NOT VALID" in text:
            return True

    return False


# ---------------------------------------------------------------------------
# Abstract base
# ---------------------------------------------------------------------------
class LLMService(ABC):
    @abstractmethod
    async def analyze_code(self, code: str, language: str) -> dict:
        """Return structured review JSON."""

    @abstractmethod
    async def stream_analysis(self, code: str, language: str) -> AsyncIterator[str]:
        """Stream markdown review tokens."""

    async def stream_chat_with_context(
        self, augmented_prompt: str, language: str = "natural_language"
    ) -> AsyncIterator[str]:
        """Stream a RAG-augmented conversational answer.
        Default delegates to stream_analysis; providers can override."""
        async for token in self.stream_analysis(augmented_prompt, language):
            yield token

    async def extract_findings(
        self,
        review_text: str,
        language: str,
        file_name: str | None = None,
    ) -> Any:
        """Extract structured findings JSON (or raw text for strict validation)."""
        return None


# ---------------------------------------------------------------------------
# OpenAI
# ---------------------------------------------------------------------------
class OpenAIService(LLMService):
    MODEL_CHAT  = "gpt-4o"
    MODEL_EMBED = "text-embedding-3-small"

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key or "").strip()
        if not self.api_key:
            raise MissingAPIKeyError("openai")

    def _client(self):
        from openai import AsyncOpenAI
        return AsyncOpenAI(api_key=self.api_key)

    async def analyze_code(self, code: str, language: str) -> dict:
        client = self._client()
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        try:
            resp = await client.chat.completions.create(
                model=self.MODEL_CHAT,
                response_format={"type": "json_object"},
                messages=[
                    {"role": "system", "content": CODE_REVIEW_SYSTEM_PROMPT},
                    {"role": "user",   "content": user_msg},
                ],
                temperature=0.2,
                max_tokens=1500,
            )
            raw = resp.choices[0].message.content or "{}"
            return json.loads(raw)
        except Exception as exc:
            if _is_invalid_api_key_exception("openai", exc):
                raise InvalidAPIKeyError("openai") from exc
            logger.error("OpenAI analyze_code failed: %s", _sanitize_error(exc, self.api_key))
            raise RuntimeError(f"OpenAI analyze_code error: {_sanitize_error(exc, self.api_key)}") from exc

    async def stream_analysis(self, code: str, language: str) -> AsyncIterator[str]:
        client = self._client()
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        try:
            stream = await client.chat.completions.create(
                model=self.MODEL_CHAT,
                messages=[
                    {"role": "system", "content": STREAMING_REVIEW_SYSTEM_PROMPT},
                    {"role": "user",   "content": user_msg},
                ],
                temperature=0.3,
                max_tokens=2000,
                stream=True,
            )
            async for chunk in stream:
                delta = chunk.choices[0].delta.content
                if delta:
                    yield delta
        except Exception as exc:
            if _is_invalid_api_key_exception("openai", exc):
                raise InvalidAPIKeyError("openai") from exc
            logger.error("OpenAI stream_analysis failed: %s", _sanitize_error(exc, self.api_key))
            yield f"\n\n[Error: {_sanitize_error(exc, self.api_key)}]"

    async def stream_chat_with_context(
        self, augmented_prompt: str, language: str = "natural_language"
    ) -> AsyncIterator[str]:
        client = self._client()
        try:
            stream = await client.chat.completions.create(
                model=self.MODEL_CHAT,
                messages=[
                    {"role": "system", "content": RAG_CHAT_SYSTEM_PROMPT},
                    {"role": "user",   "content": augmented_prompt},
                ],
                temperature=0.4,
                max_tokens=2000,
                stream=True,
            )
            async for chunk in stream:
                delta = chunk.choices[0].delta.content
                if delta:
                    yield delta
        except Exception as exc:
            if _is_invalid_api_key_exception("openai", exc):
                raise InvalidAPIKeyError("openai") from exc
            logger.error("OpenAI stream_chat_with_context failed: %s", _sanitize_error(exc, self.api_key))
            yield f"\n\n[Error: {_sanitize_error(exc, self.api_key)}]"

    async def extract_findings(
        self,
        review_text: str,
        language: str,
        file_name: str | None = None,
    ) -> Any:
        client = self._client()
        user_msg = _build_findings_user_prompt(review_text, language, file_name)
        try:
            resp = await client.chat.completions.create(
                model=self.MODEL_CHAT,
                response_format={"type": "json_object"},
                messages=[
                    {"role": "system", "content": STRUCTURED_FINDINGS_SYSTEM_PROMPT},
                    {"role": "user", "content": user_msg},
                ],
                temperature=0.0,
                max_tokens=1200,
            )
            return resp.choices[0].message.content or ""
        except Exception as exc:
            if _is_invalid_api_key_exception("openai", exc):
                raise InvalidAPIKeyError("openai") from exc
            logger.warning("OpenAI extract_findings failed: %s", _sanitize_error(exc, self.api_key))
            return None


# ---------------------------------------------------------------------------
# Claude (Anthropic)
# ---------------------------------------------------------------------------
class ClaudeService(LLMService):
    API_URL = "https://api.anthropic.com/v1/messages"
    MODEL   = "claude-3-5-sonnet-20241022"

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key or "").strip()
        if not self.api_key:
            raise MissingAPIKeyError("anthropic")

    def _headers(self) -> dict:
        return {
            "x-api-key": self.api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        }

    async def analyze_code(self, code: str, language: str) -> dict:
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        payload = {
            "model": self.MODEL,
            "max_tokens": 1500,
            "system": CODE_REVIEW_SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_msg}],
        }
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                resp = await client.post(self.API_URL, headers=self._headers(), json=payload)
                resp.raise_for_status()
                raw = resp.json()["content"][0]["text"]
                return json.loads(raw)
        except Exception as exc:
            if _is_invalid_api_key_exception("anthropic", exc):
                raise InvalidAPIKeyError("anthropic") from exc
            logger.error("Claude analyze_code failed: %s", _sanitize_error(exc, self.api_key))
            raise RuntimeError(f"Claude analyze_code error: {_sanitize_error(exc, self.api_key)}") from exc

    async def stream_analysis(self, code: str, language: str) -> AsyncIterator[str]:
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        payload = {
            "model": self.MODEL,
            "max_tokens": 2000,
            "system": STREAMING_REVIEW_SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_msg}],
            "stream": True,
        }
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                async with client.stream("POST", self.API_URL, headers=self._headers(), json=payload) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if line.startswith("data: "):
                            data_str = line[6:]
                            if data_str == "[DONE]":
                                break
                            try:
                                chunk = json.loads(data_str)
                                if chunk.get("type") == "content_block_delta":
                                    delta = chunk.get("delta", {}).get("text", "")
                                    if delta:
                                        yield delta
                            except json.JSONDecodeError:
                                continue
        except Exception as exc:
            if _is_invalid_api_key_exception("anthropic", exc):
                raise InvalidAPIKeyError("anthropic") from exc
            logger.error("Claude stream_analysis failed: %s", _sanitize_error(exc, self.api_key))
            yield f"\n\n[Error: {_sanitize_error(exc, self.api_key)}]"

    async def stream_chat_with_context(
        self, augmented_prompt: str, language: str = "natural_language"
    ) -> AsyncIterator[str]:
        payload = {
            "model": self.MODEL,
            "max_tokens": 2000,
            "system": RAG_CHAT_SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": augmented_prompt}],
            "stream": True,
        }
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                async with client.stream("POST", self.API_URL, headers=self._headers(), json=payload) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if line.startswith("data: "):
                            data_str = line[6:]
                            if data_str == "[DONE]":
                                break
                            try:
                                chunk = json.loads(data_str)
                                if chunk.get("type") == "content_block_delta":
                                    delta = chunk.get("delta", {}).get("text", "")
                                    if delta:
                                        yield delta
                            except json.JSONDecodeError:
                                continue
        except Exception as exc:
            if _is_invalid_api_key_exception("anthropic", exc):
                raise InvalidAPIKeyError("anthropic") from exc
            logger.error("Claude stream_chat_with_context failed: %s", _sanitize_error(exc, self.api_key))
            yield f"\n\n[Error: {_sanitize_error(exc, self.api_key)}]"

    async def extract_findings(
        self,
        review_text: str,
        language: str,
        file_name: str | None = None,
    ) -> Any:
        user_msg = _build_findings_user_prompt(review_text, language, file_name)
        payload = {
            "model": self.MODEL,
            "max_tokens": 1200,
            "temperature": 0.0,
            "system": STRUCTURED_FINDINGS_SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_msg}],
        }
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                resp = await client.post(self.API_URL, headers=self._headers(), json=payload)
                resp.raise_for_status()
                return resp.json()["content"][0]["text"]
        except Exception as exc:
            if _is_invalid_api_key_exception("anthropic", exc):
                raise InvalidAPIKeyError("anthropic") from exc
            logger.warning("Claude extract_findings failed: %s", _sanitize_error(exc, self.api_key))
            return None


# ---------------------------------------------------------------------------
# Gemini (via REST — google-generativeai SDK has poor async support)
# ---------------------------------------------------------------------------
class GeminiService(LLMService):
    BASE_URL  = "https://generativelanguage.googleapis.com/v1beta/models"
    MODEL     = "gemini-flash-latest"

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key or "").strip()
        if not self.api_key:
            raise MissingAPIKeyError("gemini")

    def _generate_url(self, stream: bool = False) -> str:
        action = "streamGenerateContent" if stream else "generateContent"
        if stream:
            return f"{self.BASE_URL}/{self.MODEL}:{action}?alt=sse&key={self.api_key}"
        return f"{self.BASE_URL}/{self.MODEL}:{action}?key={self.api_key}"

    def _build_payload(self, system_prompt: str, user_msg: str, max_tokens: int = 1500, json_mode: bool = False) -> dict:
        payload = {
            "system_instruction": {
                "parts": [{"text": system_prompt}]
            },
            "contents": [
                {
                    "role": "user",
                    "parts": [{"text": user_msg}]
                }
            ],
            "generationConfig": {
                "temperature": 0.3,
                "maxOutputTokens": max_tokens,
            }
        }
        if json_mode:
            payload["generationConfig"]["responseMimeType"] = "application/json"
        return payload

    def _extract_text_from_candidate(self, candidate: dict) -> str:
        """Extract streamed text from a Gemini REST API candidate object.

        The real Gemini streamGenerateContent response shape is:
            {"content": {"parts": [{"text": "..."}], "role": "model"}}
        """
        try:
            content = candidate.get("content", {})
            parts = content.get("parts", []) if isinstance(content, dict) else []
            return "".join(
                p.get("text", "") for p in parts if isinstance(p, dict)
            )
        except Exception:
            return ""

    async def analyze_code(self, code: str, language: str) -> dict:
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        # Increase max output tokens to 4096 to prevent truncation by reasoning/thinking models
        payload  = self._build_payload(CODE_REVIEW_SYSTEM_PROMPT, user_msg, max_tokens=8192, json_mode=True)
        
        import asyncio
        max_retries = 3
        for attempt in range(max_retries):
            try:
                async with httpx.AsyncClient(timeout=60) as client:
                    resp = await client.post(self._generate_url(stream=False), json=payload)
                    if resp.status_code in {429, 500, 502, 503, 504} and attempt < max_retries - 1:
                        await asyncio.sleep(2 ** attempt)
                        continue
                    resp.raise_for_status()
                    
                    candidate = resp.json().get("candidates", [{}])[0]
                    raw_text = self._extract_text_from_candidate(candidate)
                    
                    if not raw_text.strip():
                        finish_reason = candidate.get("finishReason", "UNKNOWN")
                        if finish_reason == "SAFETY":
                            logger.warning("Gemini blocked response due to safety filters.")
                            return {"summary": "Review blocked by safety filters.", "files": [], "risks": "none"}
                        raise RuntimeError(f"Empty text response from Gemini (finishReason: {finish_reason})")
                    
                    # Clean markdown codeblocks/fences if present
                    cleaned_text = raw_text.strip()
                    if cleaned_text.startswith("```json"):
                        cleaned_text = cleaned_text[7:]
                    elif cleaned_text.startswith("```"):
                        cleaned_text = cleaned_text[3:]
                    if cleaned_text.endswith("```"):
                        cleaned_text = cleaned_text[:-3]
                    cleaned_text = cleaned_text.strip()
                    
                    try:
                        return json.loads(cleaned_text)
                    except json.JSONDecodeError as jde:
                        logger.warning("JSON Decode Error from Gemini (attempt %d). Snippet: %s", attempt, cleaned_text[:50])
                        if attempt < max_retries - 1:
                            await asyncio.sleep(2 ** attempt)
                            continue
                        raise
            except httpx.HTTPStatusError as exc:
                if _is_invalid_api_key_exception("gemini", exc):
                    raise InvalidAPIKeyError("gemini") from exc
                if exc.response.status_code in {429, 500, 502, 503, 504} and attempt < max_retries - 1:
                    await asyncio.sleep(2 ** attempt)
                    continue
                logger.error("Gemini analyze_code failed: %s", _sanitize_error(exc, self.api_key))
                raise RuntimeError(f"Gemini analyze_code error: {_sanitize_error(exc, self.api_key)}") from exc
            except Exception as exc:
                if _is_invalid_api_key_exception("gemini", exc):
                    raise InvalidAPIKeyError("gemini") from exc
                if attempt < max_retries - 1:
                    await asyncio.sleep(2 ** attempt)
                    continue
                logger.error("Gemini analyze_code failed: %s", _sanitize_error(exc, self.api_key))
                raise RuntimeError(f"Gemini analyze_code error: {_sanitize_error(exc, self.api_key)}") from exc

    async def _stream_with_retries(self, payload: dict, context_label: str) -> AsyncIterator[str]:
        import asyncio
        max_retries = 3
        for attempt in range(max_retries):
            try:
                async with httpx.AsyncClient(timeout=120) as client:
                    async with client.stream("POST", self._generate_url(stream=True), json=payload) as resp:
                        if resp.status_code in {429, 500, 502, 503, 504} and attempt < max_retries - 1:
                            pass  # Let it fall through to retry
                        else:
                            if resp.status_code >= 400:
                                await resp.aread()
                            resp.raise_for_status()
                            async for line in resp.aiter_lines():
                                if line.startswith("data: "):
                                    data_str = line[6:]
                                    try:
                                        chunk = json.loads(data_str)
                                        candidate = chunk.get("candidates", [{}])[0]
                                        text = self._extract_text_from_candidate(candidate)
                                        if text:
                                            yield text
                                    except json.JSONDecodeError:
                                        continue
                            return
            except Exception as exc:
                if _is_invalid_api_key_exception("gemini", exc):
                    raise InvalidAPIKeyError("gemini") from exc
                if attempt < max_retries - 1:
                    await asyncio.sleep(2 ** attempt)
                    continue
                logger.error("Gemini %s failed: %s", context_label, _sanitize_error(exc, self.api_key))
                yield f"\n\n[Error: {_sanitize_error(exc, self.api_key)}]"
                return

            await asyncio.sleep(2 ** attempt)

    async def stream_analysis(self, code: str, language: str) -> AsyncIterator[str]:
        user_msg = f"Language: {language}\n\n```\n{code}\n```"
        payload = self._build_payload(STREAMING_REVIEW_SYSTEM_PROMPT, user_msg, max_tokens=2000)
        async for text in self._stream_with_retries(payload, "stream_analysis"):
            yield text

    async def stream_chat_with_context(
        self, augmented_prompt: str, language: str = "natural_language"
    ) -> AsyncIterator[str]:
        payload = self._build_payload(RAG_CHAT_SYSTEM_PROMPT, augmented_prompt, max_tokens=2000)
        async for text in self._stream_with_retries(payload, "stream_chat_with_context"):
            yield text

    async def extract_findings(
        self,
        review_text: str,
        language: str,
        file_name: str | None = None,
    ) -> Any:
        user_msg = _build_findings_user_prompt(review_text, language, file_name)
        payload = self._build_payload(
            STRUCTURED_FINDINGS_SYSTEM_PROMPT,
            user_msg,
            max_tokens=2048,
            json_mode=True,
        )
        payload["generationConfig"]["temperature"] = 0.0
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                resp = await client.post(self._generate_url(stream=False), json=payload)
                resp.raise_for_status()
                candidate = resp.json().get("candidates", [{}])[0]
                return self._extract_text_from_candidate(candidate)
        except Exception as exc:
            if _is_invalid_api_key_exception("gemini", exc):
                raise InvalidAPIKeyError("gemini") from exc
            logger.warning("Gemini extract_findings failed: %s", _sanitize_error(exc, self.api_key))
            return None


# ---------------------------------------------------------------------------
# Factory
# ---------------------------------------------------------------------------
def get_llm_service(model_name: str, api_key: str | None = None) -> LLMService:
    """Return the correct LLMService for *model_name* using the provided *api_key*."""
    provider = normalize_provider(model_name)
    if provider == "openai":
        return OpenAIService(api_key=api_key)
    if provider == "anthropic":
        return ClaudeService(api_key=api_key)
    return GeminiService(api_key=api_key)
