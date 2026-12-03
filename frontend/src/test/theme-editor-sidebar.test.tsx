import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppSidebar } from "@/components/app-sidebar";
import { ThemeProvider } from "@/components/theme-provider";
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

describe("Phase 6 theme-aware editor & sidebar cleanup", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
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
  });

  it("uses light theme in light mode, dark theme in dark mode, and preserves code across theme switch", async () => {
    localStorage.setItem("buglens-theme", "light");
    localStorage.setItem("workspace_code", "const x = 42;");

    render(
      <ThemeProvider>
        <WorkspacePage />
      </ThemeProvider>,
    );

    const container = screen.getByTestId("workspace-editor-container");
    await waitFor(() => {
      expect(container).toHaveAttribute("data-editor-theme", "light");
    });
    expect(container.className).toContain("bg-card");
    expect(container.className).not.toContain("bg-[#1a1b26]");

    // Wait for CodeMirror to mount in jsdom (or fallback textarea if unavailable)
    await waitFor(() => {
      const cm = container.querySelector(".cm-editor");
      const ta = container.querySelector("#code-editor-textarea");
      expect(cm || ta).toBeTruthy();
    });

    const cmBefore = container.querySelector(".cm-editor");
    expect(container.textContent).toContain("const x = 42;");

    // Switch to dark mode via TopNavbar toggle button
    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));

    await waitFor(() => {
      expect(container).toHaveAttribute("data-editor-theme", "dark");
    });
    expect(container.className).toContain("bg-[#1a1b26]");

    // Typed code and CodeMirror EditorView instance are preserved across theme switch
    expect(localStorage.getItem("workspace_code")).toBe("const x = 42;");
    if (cmBefore) {
      expect(container.querySelector(".cm-editor")).toBe(cmBefore);
      expect(container.textContent).toContain("const x = 42;");
    }

    // Switch back to light mode
    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
    await waitFor(() => {
      expect(container).toHaveAttribute("data-editor-theme", "light");
    });
    expect(container.className).toContain("bg-card");
  });

  it("renders sidebar navigation without the Free plan card", () => {
    render(<AppSidebar />);

    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Reviews")).toBeInTheDocument();
    expect(screen.getByText("Repositories")).toBeInTheDocument();
    expect(screen.getByText("Analytics")).toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();

    expect(screen.queryByText(/Free plan/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/500 reviews/i)).not.toBeInTheDocument();
  });
});
