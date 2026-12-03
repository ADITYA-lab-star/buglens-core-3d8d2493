import fs from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Analytics } from "@/pages/Analytics";
import { ThemeProvider } from "@/components/theme-provider";
import type { CodeHealthInsights } from "@/lib/api";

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
    select({ location: { pathname: "/analytics" } }),
}));

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function makePopulatedInsights(overrides?: Partial<CodeHealthInsights>): CodeHealthInsights {
  return {
    days: 30,
    analyzed_reviews_count: 6,
    unanalyzed_reviews_count: 1,
    total_findings_count: 11,
    counts_by_category: {
      bug: 4,
      security: 3,
      performance: 2,
      maintainability: 1,
      style: 1,
    },
    counts_by_severity: {
      critical: 2,
      high: 3,
      medium: 4,
      low: 2,
    },
    trend: [
      {
        date: "2026-11-30",
        critical: 1,
        high: 1,
        medium: 2,
        low: 1,
        total: 5,
        analyzed_reviews: 3,
      },
      {
        date: "2026-12-01",
        critical: 1,
        high: 2,
        medium: 2,
        low: 1,
        total: 6,
        analyzed_reviews: 3,
      },
    ],
    top_recurring_issues: [
      {
        title: "Unsanitized SQL query",
        category: "security",
        severity: "critical",
        count: 3,
      },
      {
        title: "Missing null check",
        category: "bug",
        severity: "high",
        count: 4,
      },
      {
        title: "Sequential await in loop",
        category: "performance",
        severity: "medium",
        count: 2,
      },
      {
        title: "Fourth lower priority issue",
        category: "style",
        severity: "low",
        count: 5,
      },
    ],
    top_hotspots: [
      {
        name: "src/db.py",
        kind: "file",
        findings_count: 5,
        critical_high_count: 3,
      },
      {
        name: "acme/api",
        kind: "repository",
        findings_count: 4,
        critical_high_count: 2,
      },
    ],
    ...overrides,
  };
}

describe("Phase 8 Code Health Insights (/analytics)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  it("shows loading state while insights request is pending", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => new Promise(() => {})),
    );

    render(
      <ThemeProvider>
        <Analytics />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("analytics-loading")).toBeInTheDocument();
  });

  it("renders populated insights, top 3 recurring issues, low-sample warning, and no dashboard repetition", async () => {
    const lowVolumePayload = makePopulatedInsights({
      analyzed_reviews_count: 2,
      trend: [
        {
          date: "2026-12-01",
          critical: 2,
          high: 3,
          medium: 4,
          low: 2,
          total: 11,
          analyzed_reviews: 2,
        },
      ],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => lowVolumePayload,
      }),
    );

    render(
      <ThemeProvider>
        <Analytics />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("analytics-populated")).toBeInTheDocument();
    });

    // Day range filter + review basis note
    expect(screen.getByRole("button", { name: "7 days" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "90 days" })).toBeInTheDocument();
    expect(screen.getByText(/2 analyzed reviews/i)).toBeInTheDocument();
    expect(screen.getByText(/1 unanalyzed review excluded/i)).toBeInTheDocument();

    // Fix these first: top 3 only
    expect(screen.getByText("Fix these first")).toBeInTheDocument();
    expect(screen.getByText("Unsanitized SQL query")).toBeInTheDocument();
    expect(screen.getByText("3x")).toBeInTheDocument();
    expect(screen.getByText("Missing null check")).toBeInTheDocument();
    expect(screen.getByText("4x")).toBeInTheDocument();
    expect(screen.getByText("Sequential await in loop")).toBeInTheDocument();
    expect(screen.getByText("2x")).toBeInTheDocument();
    expect(screen.queryByText("Fourth lower priority issue")).not.toBeInTheDocument();

    // Category breakdown & hotspots
    expect(screen.getByText("Breakdown by category")).toBeInTheDocument();
    expect(screen.getByText("Maintainability")).toBeInTheDocument();
    expect(screen.getByText("Hotspot files & repositories")).toBeInTheDocument();
    expect(screen.getByText("src/db.py")).toBeInTheDocument();
    expect(screen.getByText("acme/api")).toBeInTheDocument();

    // Very few reviews -> explicit non-trend disclaimer
    expect(screen.getByTestId("low-sample-trend-note")).toBeInTheDocument();

    // Does NOT repeat Dashboard stats or Recent Reviews
    expect(screen.queryByText("Reviews This Month")).not.toBeInTheDocument();
    expect(screen.queryByText("Recent Reviews")).not.toBeInTheDocument();
    expect(screen.queryByText("Coming Soon")).not.toBeInTheDocument();
  });

  it("changes the API request when 7 / 30 / 90 day filter changes", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      const match = /days=(\d+)/.exec(url);
      const days = Number(match?.[1] ?? 30);
      return Promise.resolve({
        ok: true,
        json: async () => makePopulatedInsights({ days }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ThemeProvider>
        <Analytics />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("analytics-populated")).toBeInTheDocument();
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/analytics/insights?days=30");

    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) => String(c[0]).includes("/analytics/insights?days=7")),
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) => String(c[0]).includes("/analytics/insights?days=90")),
      ).toBe(true);
    });
  });

  it("renders empty state linking to Reviews when no analyzed reviews exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () =>
          makePopulatedInsights({
            analyzed_reviews_count: 0,
            unanalyzed_reviews_count: 2,
            total_findings_count: 0,
            top_recurring_issues: [],
            top_hotspots: [],
          }),
      }),
    );

    render(
      <ThemeProvider>
        <Analytics />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("analytics-empty")).toBeInTheDocument();
    });
    const link = screen.getByRole("link", { name: /Go to Reviews/i });
    expect(link).toHaveAttribute("href", "/workspace");
  });

  it("renders error state and retries successfully", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: async () => ({ detail: "Backend unavailable" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => makePopulatedInsights(),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ThemeProvider>
        <Analytics />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("analytics-error")).toBeInTheDocument();
    });
    expect(screen.getByText(/Backend unavailable/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByTestId("analytics-populated")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not import dummy-data", () => {
    const source = fs.readFileSync(path.resolve(__dirname, "../pages/Analytics.tsx"), "utf-8");
    expect(source).not.toMatch(/dummy-data/);
  });
});
