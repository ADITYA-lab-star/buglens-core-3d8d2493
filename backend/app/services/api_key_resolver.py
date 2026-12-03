"""Shared per-user API key resolution and provider error types."""

from __future__ import annotations

import re
from typing import Literal

from motor.motor_asyncio import AsyncIOMotorDatabase

ProviderName = Literal["openai", "gemini", "anthropic"]

PROVIDER_LABELS: dict[ProviderName, str] = {
    "openai": "OpenAI",
    "gemini": "Gemini",
    "anthropic": "Claude",
}


class APIKeyError(Exception):
    """Structured API key validation/provider rejection error."""

    def __init__(
        self,
        *,
        status_code: int,
        code: str,
        provider: ProviderName,
        message: str,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.provider = provider
        self.message = message
        super().__init__(message)


class MissingAPIKeyError(APIKeyError):
    """Raised when a signed-in user has not configured the required provider key."""

    def __init__(self, provider: ProviderName, *, for_embeddings: bool = False) -> None:
        label = PROVIDER_LABELS[provider]
        if for_embeddings and provider == "gemini":
            message = "Add your Gemini API key in Settings before using repository ingestion or search."
        else:
            message = f"Add your {label} API key in Settings before using this model."
        super().__init__(
            status_code=400,
            code="MISSING_API_KEY",
            provider=provider,
            message=message,
        )


class InvalidAPIKeyError(APIKeyError):
    """Raised when a provider rejects an API key without exposing the key value."""

    def __init__(self, provider: ProviderName) -> None:
        label = PROVIDER_LABELS[provider]
        super().__init__(
            status_code=400,
            code="INVALID_API_KEY",
            provider=provider,
            message=f"Your {label} API key was rejected by the provider. Please update it in Settings.",
        )


def normalize_provider(model_name: str) -> ProviderName:
    """Map a UI/API model identifier to a canonical provider name."""
    key = (model_name or "").strip().lower()
    if key in ("openai", "gpt-4o", "gpt4", "gpt") or key.startswith("gpt"):
        return "openai"
    if key in ("claude", "anthropic", "claude-3-5") or key.startswith("claude"):
        return "anthropic"
    if key in ("gemini", "google", "gemini-1.5", "gemini-2.5") or key.startswith("gemini"):
        return "gemini"
    return "openai"


def sanitize_key_from_message(message: str, *keys: str | None) -> str:
    """Redact explicit keys and common token patterns from error strings."""
    cleaned = message
    for key in keys:
        if key and len(key) > 5:
            cleaned = cleaned.replace(key, "***REDACTED***")
    for pattern in (
        r"AIzaSy[a-zA-Z0-9\-_\*]{10,}",
        r"sk-(?:proj-)?[a-zA-Z0-9\-_\*]{10,}",
        r"sk-ant-[a-zA-Z0-9\-_\*]{10,}",
        r"gh[oprs]_[a-zA-Z0-9\-_\*]{10,}",
        r"([?&]key=)[^&\s]+",
    ):
        if pattern.startswith("([?&]key=)"):
            cleaned = re.sub(pattern, r"\1***REDACTED***", cleaned)
        else:
            cleaned = re.sub(pattern, "***REDACTED***", cleaned)
    return cleaned


async def load_user_api_keys(
    db: AsyncIOMotorDatabase,
    uid: str,
) -> dict[ProviderName, str]:
    """Load trimmed API keys for *uid* from MongoDB without server env fallback."""
    doc = await db.user_settings.find_one({"uid": uid})
    if not doc:
        return {"openai": "", "gemini": "", "anthropic": ""}
    return {
        "openai": (doc.get("openai_api_key") or "").strip(),
        "gemini": (doc.get("gemini_api_key") or "").strip(),
        "anthropic": (doc.get("anthropic_api_key") or "").strip(),
    }


def require_provider_key(
    keys: dict[ProviderName, str],
    provider: ProviderName,
    *,
    for_embeddings: bool = False,
) -> str:
    key = (keys.get(provider) or "").strip()
    if not key:
        raise MissingAPIKeyError(provider, for_embeddings=for_embeddings)
    return key


async def resolve_user_api_key(
    db: AsyncIOMotorDatabase,
    uid: str,
    model_or_provider: str,
    *,
    for_embeddings: bool = False,
) -> tuple[ProviderName, str]:
    """Resolve and require the user's saved key for *model_or_provider*."""
    provider = normalize_provider(model_or_provider)
    keys = await load_user_api_keys(db, uid)
    return provider, require_provider_key(keys, provider, for_embeddings=for_embeddings)


async def resolve_chat_api_keys(
    db: AsyncIOMotorDatabase,
    uid: str,
    preferred_model: str,
) -> tuple[str, ProviderName, str]:
    """Resolve Gemini embedding key + selected LLM key for RAG chat."""
    provider = normalize_provider(preferred_model)
    keys = await load_user_api_keys(db, uid)
    gemini_key = require_provider_key(
        keys,
        "gemini",
        for_embeddings=(provider != "gemini"),
    )
    llm_key = require_provider_key(keys, provider)
    return gemini_key, provider, llm_key
