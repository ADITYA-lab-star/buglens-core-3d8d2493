import { createFileRoute } from "@tanstack/react-router";
import { AuthGuard } from "@/components/AuthGuard";
import { Settings } from "@/pages/Settings";

export const Route = createFileRoute("/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: "general" | "github" } => ({
    tab: search.tab === "general" ? "general" : search.tab === "github" ? "github" : undefined,
  }),
  head: () => ({
    meta: [{ title: "Settings · BugLens" }],
  }),
  component: () => (
    <AuthGuard>
      <Settings />
    </AuthGuard>
  ),
});
