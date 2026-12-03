import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Settings } from "@/pages/Settings";

const MASK = "••••••••••••••••••••••••";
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
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => string }) =>
    select({ location: { pathname: "/settings" } }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("/settings General & API Keys", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Anthropic key field with show/hide toggle, saves trimmed key, and supports removal", async () => {
    const fetchMock = vi
      .fn()
      // Initial GET /api/v1/settings
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          webhook_secret: "bl_wh_test",
          github_webhook_secret: "whsec_test",
          github_access_token: "",
          openai_api_key: MASK,
          gemini_api_key: "",
          anthropic_api_key: "",
          openai_configured: true,
          gemini_configured: false,
          anthropic_configured: false,
        }),
      })
      // POST saving Anthropic key
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          webhook_secret: "bl_wh_test",
          github_webhook_secret: "whsec_test",
          github_access_token: "",
          openai_api_key: MASK,
          gemini_api_key: "",
          anthropic_api_key: MASK,
          openai_configured: true,
          gemini_configured: false,
          anthropic_configured: true,
        }),
      })
      // POST removing Anthropic key
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          webhook_secret: "bl_wh_test",
          github_webhook_secret: "whsec_test",
          github_access_token: "",
          openai_api_key: MASK,
          gemini_api_key: "",
          anthropic_api_key: "",
          openai_configured: true,
          gemini_configured: false,
          anthropic_configured: false,
        }),
      });

    vi.stubGlobal("fetch", fetchMock);

    render(<Settings />);

    await waitFor(() => {
      expect(screen.queryByText("Loading settings...")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("General & API Keys"));

    const openaiInput = screen.getByLabelText("OpenAI API Key") as HTMLInputElement;
    const geminiInput = screen.getByLabelText("Gemini API Key") as HTMLInputElement;
    const anthropicInput = screen.getByLabelText("Anthropic (Claude) API Key") as HTMLInputElement;

    expect(openaiInput.value).toBe(MASK);
    expect(geminiInput.value).toBe("");
    expect(anthropicInput.value).toBe("");
    expect(anthropicInput.type).toBe("password");

    // Toggle show/hide on Anthropic input
    fireEvent.click(screen.getByRole("button", { name: "Show Anthropic (Claude) API Key" }));
    expect(anthropicInput.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide Anthropic (Claude) API Key" }));
    expect(anthropicInput.type).toBe("password");

    // Enter Anthropic key with whitespace and save; masked OpenAI key should not be overwritten
    fireEvent.change(anthropicInput, { target: { value: "  sk-ant-test-123  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save API Keys" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    const saveCallBody = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(saveCallBody).toEqual({ anthropic_api_key: "sk-ant-test-123" });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Remove Anthropic (Claude) API Key" }),
      ).toBeInTheDocument();
    });

    // Remove Anthropic key explicitly
    fireEvent.click(screen.getByRole("button", { name: "Remove Anthropic (Claude) API Key" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    const removeCallBody = JSON.parse(fetchMock.mock.calls[2][1].body as string);
    expect(removeCallBody).toEqual({ anthropic_api_key: "" });
  });
});
