"""Shared pytest fixtures for BugLens backend tests.

Ensures tests never load real secrets from .env, never touch a real database,
and never make real network calls to Firebase, MongoDB, LLMs, or GitHub.
"""

from __future__ import annotations

import copy
import os
from dataclasses import dataclass
from typing import Any, AsyncIterator
from unittest.mock import AsyncMock

import dotenv
import firebase_admin.auth
import httpx
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

# Block python-dotenv from loading backend/.env before app modules import.
dotenv.load_dotenv = lambda *args, **kwargs: False

_TEST_ENV_DEFAULTS = {
    "MONGODB_URL": "mongodb://fake-localhost:27017",
    "FIREBASE_SERVICE_ACCOUNT_JSON": "",
    "OPENAI_API_KEY": "test-openai-key",
    "ANTHROPIC_API_KEY": "test-anthropic-key",
    "GEMINI_API_KEY": "test-gemini-key",
    "GITHUB_ACCESS_TOKEN": "test-github-token",
    "GITHUB_WEBHOOK_SECRET": "test-webhook-secret",
}
for _k, _v in _TEST_ENV_DEFAULTS.items():
    os.environ[_k] = _v

from app.api.dependencies.auth import get_firebase_user  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.db.mongo import get_mongo_db, mongo_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.llm_factory import LLMService  # noqa: E402


# ---------------------------------------------------------------------------
# Fake MongoDB implementation
# ---------------------------------------------------------------------------


@dataclass
class FakeInsertOneResult:
    inserted_id: ObjectId


@dataclass
class FakeInsertManyResult:
    inserted_ids: list[ObjectId]


@dataclass
class FakeUpdateResult:
    matched_count: int
    modified_count: int


@dataclass
class FakeDeleteResult:
    deleted_count: int


def _matches_filter(doc: dict[str, Any], query: dict[str, Any] | None) -> bool:
    if not query:
        return True
    for key, expected in query.items():
        if key == "$expr":
            continue
        if isinstance(expected, dict):
            val = doc.get(key)
            for op, target in expected.items():
                if op == "$eq" and val != target:
                    return False
                if op == "$ne" and val == target:
                    return False
                if op == "$in" and val not in target:
                    return False
        else:
            if doc.get(key) != expected:
                return False
    return True


class FakeMongoCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = list(docs)

    def sort(self, field: str, direction: int = 1) -> "FakeMongoCursor":
        reverse = direction < 0
        self._docs.sort(key=lambda d: str(d.get(field, "")), reverse=reverse)
        return self

    def limit(self, count: int) -> "FakeMongoCursor":
        self._docs = self._docs[:count]
        return self

    async def to_list(self, length: int | None = None) -> list[dict[str, Any]]:
        if length is None:
            return [copy.deepcopy(d) for d in self._docs]
        return [copy.deepcopy(d) for d in self._docs[:length]]


class FakeMongoCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self.docs: list[dict[str, Any]] = []
        self.aggregate_override: list[dict[str, Any]] | None = None

    async def find_one(
        self, query: dict[str, Any] | None = None, projection: dict[str, Any] | None = None
    ) -> dict[str, Any] | None:
        for doc in self.docs:
            if _matches_filter(doc, query):
                return copy.deepcopy(doc)
        return None

    async def insert_one(self, document: dict[str, Any]) -> FakeInsertOneResult:
        stored = copy.deepcopy(document)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self.docs.append(stored)
        return FakeInsertOneResult(inserted_id=stored["_id"])

    async def insert_many(self, documents: list[dict[str, Any]]) -> FakeInsertManyResult:
        ids: list[ObjectId] = []
        for doc in documents:
            res = await self.insert_one(doc)
            ids.append(res.inserted_id)
        return FakeInsertManyResult(inserted_ids=ids)

    async def update_one(
        self, filter_query: dict[str, Any], update: dict[str, Any], upsert: bool = False
    ) -> FakeUpdateResult:
        for doc in self.docs:
            if _matches_filter(doc, filter_query):
                if "$set" in update:
                    doc.update(copy.deepcopy(update["$set"]))
                return FakeUpdateResult(matched_count=1, modified_count=1)
        if upsert:
            new_doc = copy.deepcopy(filter_query)
            if "$set" in update:
                new_doc.update(copy.deepcopy(update["$set"]))
            await self.insert_one(new_doc)
            return FakeUpdateResult(matched_count=0, modified_count=1)
        return FakeUpdateResult(matched_count=0, modified_count=0)

    async def delete_many(self, filter_query: dict[str, Any]) -> FakeDeleteResult:
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches_filter(d, filter_query)]
        return FakeDeleteResult(deleted_count=before - len(self.docs))

    async def distinct(
        self, field: str, filter_query: dict[str, Any] | None = None
    ) -> list[Any]:
        seen: list[Any] = []
        for doc in self.docs:
            if _matches_filter(doc, filter_query) and field in doc:
                val = doc[field]
                if val not in seen:
                    seen.append(val)
        return seen

    def find(self, query: dict[str, Any] | None = None) -> FakeMongoCursor:
        matched = [d for d in self.docs if _matches_filter(d, query)]
        return FakeMongoCursor(matched)

    def aggregate(self, pipeline: list[dict[str, Any]]) -> FakeMongoCursor:
        if self.aggregate_override is not None:
            return FakeMongoCursor(self.aggregate_override)
        match_stage = next((stage["$match"] for stage in pipeline if "$match" in stage), None)
        if match_stage is not None:
            matched = [d for d in self.docs if _matches_filter(d, match_stage)]
            projected = [
                {
                    "text": d.get("text", ""),
                    "file_path": d.get("file_path", "unknown"),
                    "chunk_index": d.get("chunk_index", 0),
                    "score": 0.95,
                }
                for d in matched
            ]
            return FakeMongoCursor(projected)
        return FakeMongoCursor([])


class FakeMongoDB:
    def __init__(self) -> None:
        self._collections: dict[str, FakeMongoCollection] = {}

    def __getattr__(self, name: str) -> FakeMongoCollection:
        if name.startswith("_"):
            raise AttributeError(name)
        if name not in self._collections:
            self._collections[name] = FakeMongoCollection(name)
        return self._collections[name]

    def __getitem__(self, name: str) -> FakeMongoCollection:
        return self.__getattr__(name)


# ---------------------------------------------------------------------------
# Fake LLM and GitHub services
# ---------------------------------------------------------------------------


class FakeLLMService(LLMService):
    def __init__(self, model_name: str = "gemini", api_key: str | None = None) -> None:
        self.model_name = model_name
        self.api_key = api_key
        self.init_calls: list[dict[str, Any]] = []
        self.calls: list[dict[str, Any]] = []
        self.raise_error: Exception | None = None
        self.analysis_response: dict[str, Any] = {
            "bugs": ["Fake bug finding"],
            "security_issues": [],
            "performance_tips": ["Fake performance tip"],
            "clean_code_suggestions": ["Fake clean code suggestion"],
            "findings": [
                {
                    "category": "bug",
                    "severity": "low",
                    "title": "Fake bug finding",
                    "file": None,
                }
            ],
            "severity_level": "low",
        }
        self.findings_response: Any = {
            "findings": [
                {
                    "category": "bug",
                    "severity": "low",
                    "title": "Fake bug finding",
                    "file": None,
                }
            ]
        }
        self.findings_error: Exception | None = None
        self.stream_tokens: list[str] = ["Fake ", "stream ", "response."]

    async def analyze_code(self, code: str, language: str) -> dict[str, Any]:
        self.calls.append({"method": "analyze_code", "code": code, "language": language, "api_key": self.api_key})
        if self.raise_error is not None:
            raise self.raise_error
        return copy.deepcopy(self.analysis_response)

    async def extract_findings(
        self,
        review_text: str,
        language: str,
        file_name: str | None = None,
    ) -> Any:
        self.calls.append(
            {
                "method": "extract_findings",
                "review_text": review_text,
                "language": language,
                "file_name": file_name,
                "api_key": self.api_key,
            }
        )
        if self.findings_error is not None:
            raise self.findings_error
        return copy.deepcopy(self.findings_response)

    async def stream_analysis(self, code: str, language: str) -> AsyncIterator[str]:
        self.calls.append({"method": "stream_analysis", "code": code, "language": language, "api_key": self.api_key})
        if self.raise_error is not None:
            raise self.raise_error
        for token in self.stream_tokens:
            yield token

    async def stream_chat_with_context(
        self, augmented_prompt: str, language: str = "natural_language"
    ) -> AsyncIterator[str]:
        self.calls.append(
            {
                "method": "stream_chat_with_context",
                "augmented_prompt": augmented_prompt,
                "language": language,
                "api_key": self.api_key,
            }
        )
        if self.raise_error is not None:
            raise self.raise_error
        for token in self.stream_tokens:
            yield token


class FakeGitHubService:
    def __init__(self, access_token: str | None = None) -> None:
        self.access_token = access_token
        self.calls: list[dict[str, Any]] = []
        self.pr_diff: str = "diff --git a/app.py b/app.py\n+print('hello')\n"
        self.tree: list[dict[str, Any]] = [
            {"path": "README.md", "sha": "fake-sha-1", "size": 32}
        ]
        self.files: dict[str, str] = {"fake-sha-1": "# Fake Repo\n"}

    async def get_pr_diff(self, repo_full_name: str, pull_number: int) -> str:
        self.calls.append(
            {
                "method": "get_pr_diff",
                "repo_full_name": repo_full_name,
                "pull_number": pull_number,
            }
        )
        return self.pr_diff

    async def post_pr_comment(
        self, repo_full_name: str, pull_number: int, comment_body: str
    ) -> dict[str, Any]:
        self.calls.append(
            {
                "method": "post_pr_comment",
                "repo_full_name": repo_full_name,
                "pull_number": pull_number,
                "comment_body": comment_body,
            }
        )
        return {"id": 1, "body": comment_body}

    async def get_repo_tree(
        self, repo_full_name: str, branch: str = "main"
    ) -> list[dict[str, Any]]:
        self.calls.append(
            {
                "method": "get_repo_tree",
                "repo_full_name": repo_full_name,
                "branch": branch,
            }
        )
        return list(self.tree)

    async def get_file_content(self, repo_full_name: str, sha: str) -> str | None:
        self.calls.append(
            {
                "method": "get_file_content",
                "repo_full_name": repo_full_name,
                "sha": sha,
            }
        )
        return self.files.get(sha)


# ---------------------------------------------------------------------------
# Pytest fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def fake_user() -> dict[str, Any]:
    return {
        "uid": "test-user-uid",
        "email": "test@example.com",
        "firebase": {"sign_in_provider": "password"},
        "payload": {"uid": "test-user-uid", "email": "test@example.com"},
    }


@pytest.fixture
def fake_db() -> FakeMongoDB:
    return FakeMongoDB()


@pytest.fixture
def fake_llm() -> FakeLLMService:
    return FakeLLMService()


@pytest.fixture
def fake_github() -> FakeGitHubService:
    return FakeGitHubService()


@pytest.fixture(autouse=True)
def isolate_external_dependencies(
    monkeypatch: pytest.MonkeyPatch,
    fake_db: FakeMongoDB,
    fake_llm: FakeLLMService,
    fake_github: FakeGitHubService,
):
    """Force all tests onto fake DB, fake keys, fake LLM/GitHub, and zero network."""
    for field, value in _TEST_ENV_DEFAULTS.items():
        monkeypatch.setenv(field, value)
        if hasattr(settings, field):
            monkeypatch.setattr(settings, field, value)

    # Replace MongoDB client/db references so real Mongo is never touched.
    monkeypatch.setattr(mongo_db, "client", None)
    monkeypatch.setattr(mongo_db, "db", fake_db)
    monkeypatch.setattr(
        "motor.motor_asyncio.AsyncIOMotorClient",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            RuntimeError("Real AsyncIOMotorClient is disabled in tests")
        ),
    )

    # Replace Firebase token verification so no Google cert fetch can happen.
    monkeypatch.setattr(
        firebase_admin.auth,
        "verify_id_token",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            firebase_admin.auth.InvalidIdTokenError("Fake invalid token")
        ),
    )

    # Replace LLM factory across service and all endpoint imports.
    def _get_fake_llm(model_name: str, api_key: str | None = None) -> FakeLLMService:
        fake_llm.model_name = model_name
        fake_llm.api_key = api_key
        fake_llm.init_calls.append({"model_name": model_name, "api_key": api_key})
        return fake_llm

    for target in (
        "app.services.llm_factory.get_llm_service",
        "app.api.endpoints.analyze.get_llm_service",
        "app.api.endpoints.reviews.get_llm_service",
        "app.api.endpoints.chat.get_llm_service",
        "app.api.endpoints.webhooks.get_llm_service",
    ):
        monkeypatch.setattr(target, _get_fake_llm)

    # Replace GitHubService across service and endpoint imports.
    def _get_fake_github(access_token: str | None = None) -> FakeGitHubService:
        fake_github.access_token = access_token
        return fake_github

    for target in (
        "app.services.github_service.GitHubService",
        "app.api.endpoints.chat.GitHubService",
        "app.api.endpoints.webhooks.GitHubService",
    ):
        monkeypatch.setattr(target, _get_fake_github)

    # Replace RAG embedding HTTP helpers with deterministic 3072-dim fake vectors.
    monkeypatch.setattr(
        "app.services.rag_service._embed_query",
        AsyncMock(return_value=[0.0] * 3072),
    )
    monkeypatch.setattr(
        "app.services.rag_service._embed_batch",
        AsyncMock(side_effect=lambda texts, api_key: [[0.0] * 3072 for _ in texts]),
    )

    # Guard against accidental external async HTTP requests (e.g., direct httpx calls).
    async def _blocked_async_send(self, request: httpx.Request, *args, **kwargs):
        if request.url.host not in ("test", "testserver"):
            raise RuntimeError(f"Blocked external network call in test: {request.url}")
        raise RuntimeError(f"Unmocked in-process async request: {request.url}")

    monkeypatch.setattr(httpx.AsyncClient, "send", _blocked_async_send)

    yield

    app.dependency_overrides.clear()


@pytest.fixture
def client(fake_db: FakeMongoDB, fake_user: dict[str, Any]) -> TestClient:
    """FastAPI TestClient with fake MongoDB and authenticated fake Firebase user."""
    app.dependency_overrides[get_mongo_db] = lambda: fake_db
    app.dependency_overrides[get_firebase_user] = lambda: fake_user
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def unauthenticated_client(fake_db: FakeMongoDB) -> TestClient:
    """FastAPI TestClient with fake MongoDB and NO get_firebase_user override."""
    app.dependency_overrides[get_mongo_db] = lambda: fake_db
    app.dependency_overrides.pop(get_firebase_user, None)
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
