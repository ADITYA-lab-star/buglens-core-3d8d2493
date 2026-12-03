import { AppShell } from "@/components/app-shell";
import { RepoChatPanel } from "@/components/RepoChat";

export function Repositories() {
  return (
    <AppShell crumbs={[{ label: "BugLens", to: "/" }, { label: "Repositories" }]}>
      <div className="flex h-[calc(100dvh-3.5rem)] flex-col bg-background">
        <div className="shrink-0 border-b border-border bg-card/30 px-4 py-4 sm:px-6">
          <div className="mx-auto max-w-4xl">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              Repository Q&amp;A
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-muted-foreground">
              Index a GitHub repository and ask AI questions grounded in your codebase.
            </p>
          </div>
        </div>
        <div className="min-h-0 flex-1">
          <RepoChatPanel isActive layout="page" />
        </div>
      </div>
    </AppShell>
  );
}
