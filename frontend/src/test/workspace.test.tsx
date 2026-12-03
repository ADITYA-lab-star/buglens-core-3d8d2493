import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspacePage } from "@/routes/workspace";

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

describe("/workspace page", () => {
  it("renders Code Review without Repository Q&A tab or tab bar", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          openai_configured: true,
          gemini_configured: true,
          anthropic_configured: true,
        }),
      }),
    );

    render(<WorkspacePage />);

    expect(screen.getByText("Code Review")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run Review/i })).toBeInTheDocument();
    expect(screen.queryByText(/Repository Q&A/i)).not.toBeInTheDocument();
    expect(document.getElementById("tab-repo-qa")).toBeNull();
    expect(document.getElementById("tab-code-review")).toBeNull();
  });
});
