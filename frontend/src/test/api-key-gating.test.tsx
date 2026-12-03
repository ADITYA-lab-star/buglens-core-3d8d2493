import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveApiUrls } from "@/lib/api";
import { clearApiKeyStatus, useApiKeyStatus } from "@/hooks/useApiKeyStatus";
import { ImportPR } from "@/components/ImportPR";
import { RepoChatPanel } from "@/components/RepoChat";
import { RepoIngest } from "@/components/RepoIngest";
import { Settings } from "@/pages/Settings";
import { WorkspacePage } from "@/routes/workspace";

const { authState, mockLogout, mockGetIdToken } = vi.hoisted(() => ({
  authState: {
    user: { uid: "test-uid", email: "dev@example.com", displayName: "Dev" } as {
      uid: string;
      email: string;
      displayName: string;
    } | null,
  },
  mockLogout: vi.fn(),
  mockGetIdToken: vi.fn().mockResolvedValue("fake-token"),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: authState.user,
    loading: false,
    logout: mockLogout,
  }),
  getIdToken: mockGetIdToken,
}));

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    theme: "dark",
    toggle: vi.fn(),
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({
    children,
    to,
    search,
    ...props
  }: {
    children: ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => {
    const query = search ? `?${new URLSearchParams(search).toString()}` : "";
    return (
      <a href={`${to}${query}`} {...props}>
        {children}
      </a>
    );
  },
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => string }) =>
    select({ location: { pathname: "/workspace" } }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

function sseResponse(payload: string) {
  const encoder = new TextEncoder();
  return {
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(payload));
        controller.close();
      },
    }),
  };
}

function makeSettingsMock(configured: { openai: boolean; gemini: boolean; anthropic: boolean }) {
  return {
    webhook_secret: "bl_wh_test",
    github_webhook_secret: "whsec_test",
    github_access_token: "",
    openai_api_key: configured.openai ? "••••••••••••••••••••••••" : "",
    gemini_api_key: configured.gemini ? "••••••••••••••••••••••••" : "",
    anthropic_api_key: configured.anthropic ? "••••••••••••••••••••••••" : "",
    openai_configured: configured.openai,
    gemini_configured: configured.gemini,
    anthropic_configured: configured.anthropic,
  };
}

function KeyStatusProbe() {
  const { status, isLoaded } = useApiKeyStatus();
  return (
    <div data-testid="key-probe">
      {isLoaded
        ? `openai=${status.openai},gemini=${status.gemini},anthropic=${status.anthropic}`
        : "unloaded"}
    </div>
  );
}

describe("Phase 4 API URL resolution", () => {
  it("handles VITE_API_URL and VITE_BACKEND_URL without duplicating or dropping /api/v1", () => {
    expect(resolveApiUrls({ viteApiUrl: "http://localhost:8000/api/v1" })).toEqual({
      apiBaseUrl: "http://localhost:8000/api/v1",
      backendRootUrl: "http://localhost:8000",
    });
    expect(resolveApiUrls({ viteBackendUrl: "http://localhost:8000/" })).toEqual({
      apiBaseUrl: "http://localhost:8000/api/v1",
      backendRootUrl: "http://localhost:8000",
    });
    expect(
      resolveApiUrls({
        viteApiUrl: "https://api.buglens.dev/api/v1/",
        viteBackendUrl: "https://api.buglens.dev/",
      }),
    ).toEqual({
      apiBaseUrl: "https://api.buglens.dev/api/v1",
      backendRootUrl: "https://api.buglens.dev",
    });
  });
});

describe("Phase 4 key status loading & model visibility", () => {
  beforeEach(() => {
    clearApiKeyStatus();
  });

  it("does not show false missing-key warnings while key status is loading, then marks missing models once loaded", async () => {
    let resolveSettings!: (v: unknown) => void;
    const settingsPromise = new Promise((resolve) => {
      resolveSettings = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/settings")) {
          return settingsPromise;
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ collections: ["acme/demo"] }),
        });
      }),
    );

    render(<RepoChatPanel isActive layout="page" />);

    expect(screen.queryByText("No key")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    resolveSettings({
      ok: true,
      json: async () => makeSettingsMock({ openai: false, gemini: true, anthropic: false }),
    });

    await waitFor(() => {
      expect(screen.getAllByText("No key")).toHaveLength(2);
    });
    expect(screen.getByRole("button", { name: /Gemini 2\.5/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /GPT-4o/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Claude 3\.5/i })).toBeInTheDocument();
  });
});

describe("Phase 4 Snippet Review gating & error handling", () => {
  beforeEach(() => {
    clearApiKeyStatus();
  });

  it.each([
    { modelId: "gemini", label: "Gemini 2.5", providerLabel: "Gemini", field: "gemini" as const },
    { modelId: "openai", label: "GPT-4o", providerLabel: "OpenAI", field: "openai" as const },
    { modelId: "claude", label: "Claude 3.5", providerLabel: "Claude", field: "anthropic" as const },
  ])(
    "blocks snippet review without request and keeps code when $providerLabel key is missing",
    async ({ modelId, label, providerLabel }) => {
      localStorage.setItem("workspace_code", "def buggy(): pass");
      localStorage.setItem("workspace_model", modelId);

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => makeSettingsMock({ openai: false, gemini: false, anthropic: false }),
      });
      vi.stubGlobal("fetch", fetchMock);

      render(<WorkspacePage />);

      await waitFor(() => {
        expect(screen.getByText("No key")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: /Run Review/i }));

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(providerLabel);
      expect(alert).toHaveTextContent(label);
      const link = screen.getByRole("link", { name: /Add API key/i });
      expect(link).toHaveAttribute("href", "/settings?tab=general");
      expect(localStorage.getItem("workspace_code")).toBe("def buggy(): pass");
      expect(fetchMock).toHaveBeenCalledTimes(1); // only /settings, never /analyze/snippet
    },
  );

  it("sends snippet review when key exists and surfaces server INVALID_API_KEY SSE error", async () => {
    localStorage.setItem("workspace_code", "print('hello')");
    localStorage.setItem("workspace_model", "claude");

    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/settings")) {
        return Promise.resolve({
          ok: true,
          json: async () => makeSettingsMock({ openai: false, gemini: false, anthropic: true }),
        });
      }
      if (url.endsWith("/api/v1/analyze/snippet")) {
        return Promise.resolve(
          sseResponse(
            `event: error\ndata: ${JSON.stringify({
              code: "INVALID_API_KEY",
              provider: "anthropic",
              message: "Your Claude API key was rejected by the provider.",
            })}\n\nevent: done\ndata: \n\n`,
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkspacePage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/settings$/),
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Run Review/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your Claude API key was rejected by the provider.",
      );
    });
    expect(screen.getByRole("link", { name: /Add API key/i })).toHaveAttribute(
      "href",
      "/settings?tab=general",
    );
    expect(localStorage.getItem("workspace_code")).toBe("print('hello')");
  });
});

describe("Phase 4 PR Import gating & error handling", () => {
  beforeEach(() => {
    clearApiKeyStatus();
  });

  it.each([
    { model: "gemini", providerLabel: "Gemini" },
    { model: "openai", providerLabel: "OpenAI" },
    { model: "claude", providerLabel: "Claude" },
  ])(
    "blocks PR import without request and preserves URL when $providerLabel key is missing",
    async ({ model, providerLabel }) => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => makeSettingsMock({ openai: false, gemini: false, anthropic: false }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const onStart = vi.fn();
      render(
        <ImportPR
          model={model}
          onStartAnalysis={onStart}
          onAnalysisComplete={vi.fn()}
          onError={vi.fn()}
        />,
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      const input = screen.getByPlaceholderText(/Paste GitHub PR URL/i) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "https://github.com/acme/demo/pull/9" } });
      fireEvent.click(screen.getByRole("button", { name: /Analyze PR/i }));

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(providerLabel);
      expect(screen.getByRole("link", { name: /Add API key/i })).toHaveAttribute(
        "href",
        "/settings?tab=general",
      );
      expect(input.value).toBe("https://github.com/acme/demo/pull/9");
      expect(onStart).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("sends PR import when key exists and surfaces server MISSING_API_KEY / INVALID_API_KEY", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/settings")) {
        return Promise.resolve({
          ok: true,
          json: async () => makeSettingsMock({ openai: true, gemini: false, anthropic: false }),
        });
      }
      if (url.endsWith("/api/v1/reviews/analyze/pr")) {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({
            code: "INVALID_API_KEY",
            provider: "openai",
            message: "Your OpenAI API key was rejected by the provider.",
          }),
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const onError = vi.fn();
    render(
      <ImportPR
        model="openai"
        onStartAnalysis={vi.fn()}
        onAnalysisComplete={vi.fn()}
        onError={onError}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const input = screen.getByPlaceholderText(/Paste GitHub PR URL/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "https://github.com/acme/demo/pull/9" } });
    fireEvent.click(screen.getByRole("button", { name: /Analyze PR/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your OpenAI API key was rejected by the provider.",
      );
    });
    expect(onError).toHaveBeenCalledWith("Your OpenAI API key was rejected by the provider.");
    expect(input.value).toBe("https://github.com/acme/demo/pull/9");
  });
});

describe("Phase 4 Repository Chat & Ingestion gating", () => {
  beforeEach(() => {
    clearApiKeyStatus();
  });

  it("enforces Gemini embedding rule in Repository Chat for GPT-4o and Claude 3.5 and keeps typed question", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/settings")) {
        return Promise.resolve({
          ok: true,
          json: async () => makeSettingsMock({ openai: true, gemini: false, anthropic: true }),
        });
      }
      if (url.endsWith("/api/v1/chat/collections")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ collections: ["acme/demo"] }),
        });
      }
      return Promise.reject(new Error(`Should not have called ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<RepoChatPanel isActive layout="page" />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select repository" })).toHaveTextContent(
        "acme/demo",
      );
    });

    // Switch to Claude 3.5 (anthropic=true, gemini=false)
    fireEvent.click(screen.getByRole("button", { name: /Claude 3\.5/i }));

    const input = screen.getByPlaceholderText(/Ask anything about the codebase/i) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "How does auth work?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Gemini");
    expect(screen.getByRole("link", { name: /Add API key/i })).toHaveAttribute(
      "href",
      "/settings?tab=general",
    );
    expect(input.value).toBe("How does auth work?");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringMatching(/\/chat\/repository$/),
      expect.anything(),
    );
  });

  it("blocks missing provider key in Repository Chat and displays server SSE INVALID_API_KEY while preserving question", async () => {
    let settingsMode: "missing_claude" | "has_all" = "has_all";
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/settings")) {
        return Promise.resolve({
          ok: true,
          json: async () =>
            settingsMode === "missing_claude"
              ? makeSettingsMock({ openai: false, gemini: true, anthropic: false })
              : makeSettingsMock({ openai: true, gemini: true, anthropic: true }),
        });
      }
      if (url.endsWith("/api/v1/chat/collections")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ collections: ["acme/demo"] }),
        });
      }
      if (url.endsWith("/api/v1/chat/repository")) {
        return Promise.resolve(
          sseResponse(
            `event: error\ndata: ${JSON.stringify({
              code: "INVALID_API_KEY",
              provider: "anthropic",
              message: "Your Claude API key was rejected by the provider.",
            })}\n\nevent: done\ndata: \n\n`,
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    // First verify missing Claude key blocks send
    settingsMode = "missing_claude";
    const { unmount } = render(<RepoChatPanel isActive layout="page" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select repository" })).toHaveTextContent(
        "acme/demo",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /Claude 3\.5/i }));
    const input1 = screen.getByPlaceholderText(/Ask anything about the codebase/i) as HTMLTextAreaElement;
    fireEvent.change(input1, { target: { value: "Explain RAG" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Claude");
    expect(input1.value).toBe("Explain RAG");
    unmount();
    clearApiKeyStatus();

    // Now with keys configured, server returns INVALID_API_KEY via SSE -> restores typed question
    settingsMode = "has_all";
    render(<RepoChatPanel isActive layout="page" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select repository" })).toHaveTextContent(
        "acme/demo",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /Claude 3\.5/i }));
    const input2 = screen.getByPlaceholderText(/Ask anything about the codebase/i) as HTMLTextAreaElement;
    fireEvent.change(input2, { target: { value: "Explain RAG" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your Claude API key was rejected by the provider.",
      );
    });
    expect(input2.value).toBe("Explain RAG");
  });

  it("blocks Repository Ingestion without Gemini key, sends when present, and handles server INVALID_API_KEY", async () => {
    let hasGemini = false;
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/settings")) {
        return Promise.resolve({
          ok: true,
          json: async () => makeSettingsMock({ openai: true, gemini: hasGemini, anthropic: true }),
        });
      }
      if (url.endsWith("/api/v1/chat/ingest-github")) {
        return Promise.resolve(
          sseResponse(
            `event: error\ndata: ${JSON.stringify({
              code: "INVALID_API_KEY",
              provider: "gemini",
              message: "Your Gemini API key was rejected by the provider.",
            })}\n\nevent: done\ndata: \n\n`,
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(<RepoIngest onSuccess={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const urlInput = screen.getByPlaceholderText("https://github.com/owner/repo") as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: "https://github.com/acme/demo" } });
    fireEvent.click(screen.getByRole("button", { name: /Index/i }));

    expect(screen.getByRole("alert")).toHaveTextContent("Gemini");
    expect(screen.getByRole("link", { name: /Add API key/i })).toHaveAttribute(
      "href",
      "/settings?tab=general",
    );
    expect(urlInput.value).toBe("https://github.com/acme/demo");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();
    clearApiKeyStatus();
    hasGemini = true;

    render(<RepoIngest onSuccess={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const urlInput2 = screen.getByPlaceholderText("https://github.com/owner/repo") as HTMLInputElement;
    fireEvent.change(urlInput2, { target: { value: "https://github.com/acme/demo" } });
    fireEvent.click(screen.getByRole("button", { name: /Index/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your Gemini API key was rejected by the provider.",
      );
    });
    expect(urlInput2.value).toBe("https://github.com/acme/demo");
  });
});

describe("Phase 4 Settings refresh & sign-out cache clear", () => {
  beforeEach(() => {
    authState.user = { uid: "test-uid", email: "dev@example.com", displayName: "Dev" };
    clearApiKeyStatus();
  });

  it("refreshes shared key status immediately after saving in Settings without reload and clears on sign-out", async () => {
    let savedAnthropic = false;
    const fetchMock = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        savedAnthropic = true;
      }
      return Promise.resolve({
        ok: true,
        json: async () => makeSettingsMock({ openai: false, gemini: false, anthropic: savedAnthropic }),
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <>
        <KeyStatusProbe />
        <Settings />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("key-probe")).toHaveTextContent(
        "openai=false,gemini=false,anthropic=false",
      );
    });

    await waitFor(() => {
      expect(screen.queryByText("Loading settings...")).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("General & API Keys"));

    const anthropicInput = screen.getByLabelText("Anthropic (Claude) API Key");
    fireEvent.change(anthropicInput, { target: { value: "sk-ant-saved-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save API Keys" }));

    await waitFor(() => {
      expect(screen.getByTestId("key-probe")).toHaveTextContent(
        "openai=false,gemini=false,anthropic=true",
      );
    });

    act(() => {
      authState.user = null;
      clearApiKeyStatus();
    });
    rerender(<KeyStatusProbe />);

    await waitFor(() => {
      expect(screen.getByTestId("key-probe")).toHaveTextContent("unloaded");
    });
  });
});
