import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthGuard } from "@/components/AuthGuard";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { uid: "test-user", email: "test@example.com" },
    loading: false,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    navigate: vi.fn(),
  }),
}));

describe("Frontend smoke test", () => {
  it("renders protected children when user is authenticated", () => {
    render(
      <AuthGuard>
        <div>BugLens Smoke Test</div>
      </AuthGuard>,
    );

    expect(screen.getByText("BugLens Smoke Test")).toBeInTheDocument();
  });
});
