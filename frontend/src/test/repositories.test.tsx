import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Repositories } from "@/pages/Repositories";

const { mockUser, mockLogout, mockGetIdToken } = vi.hoisted(() => ({
  mockUser: { uid: "test-uid", email: "dev@example.com", displayName: "Dev" },
  mockLogout: vi.fn(),
  mockGetIdToken: vi.fn().mockResolvedValue("fake-token"),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: mockUser,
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
    select({ location: { pathname: "/repositories" } }),
}));

function mockFetchWithCollections(collectionsHandler: () => Promise<unknown>) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/v1/settings")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          openai_configured: true,
          gemini_configured: true,
          anthropic_configured: true,
        }),
      });
    }
    return collectionsHandler();
  });
}

describe("/repositories page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Repository Q&A with selector, refresh, ingest, suggested questions, model picker, and no Coming Soon", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchWithCollections(async () => ({
        ok: true,
        json: async () => ({ collections: ["acme/buglens"] }),
      })),
    );

    render(<Repositories />);

    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select repository" })).toHaveTextContent(
        "acme/buglens",
      );
    });

    expect(screen.getByRole("button", { name: "Refresh repositories" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Index a GitHub repository" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Gemini 2\.5/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /GPT-4o/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Claude 3\.5/i })).toBeInTheDocument();
    expect(screen.getByText("How does authentication work?")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Ask anything about the codebase/i)).toBeInTheDocument();
  });

  it("renders loading state while fetching repositories", () => {
    vi.stubGlobal(
      "fetch",
      mockFetchWithCollections(() => new Promise(() => {})),
    );

    render(<Repositories />);

    expect(screen.getAllByText("Loading repositories…").length).toBeGreaterThan(0);
  });

  it("renders empty state when no repositories are indexed", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchWithCollections(async () => ({
        ok: true,
        json: async () => ({ collections: [] }),
      })),
    );

    render(<Repositories />);

    await waitFor(() => {
      expect(screen.getByText("No repositories indexed yet")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Index Repository" })).toBeInTheDocument();
  });

  it("renders error state with Retry and recovers on retry", async () => {
    let attempts = 0;
    const fetchMock = mockFetchWithCollections(async () => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          status: 503,
          text: async () => "Service unavailable",
        };
      }
      return {
        ok: true,
        json: async () => ({ collections: ["acme/recovered-repo"] }),
      };
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<Repositories />);

    await waitFor(() => {
      expect(screen.getByText("Unable to load repositories")).toBeInTheDocument();
    });
    expect(screen.getByText("Service unavailable")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select repository" })).toHaveTextContent(
        "acme/recovered-repo",
      );
    });
    expect(attempts).toBe(2);
  });
});
