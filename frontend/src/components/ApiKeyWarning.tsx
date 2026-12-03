import { Link } from "@tanstack/react-router";
import { AlertTriangle, KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";

interface ApiKeyWarningProps {
  message: string;
  className?: string;
}

export function ApiKeyWarning({ message, className }: ApiKeyWarningProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200",
        className,
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="break-words">{message}</span>
      </div>
      <Link
        to="/settings"
        search={{ tab: "general" } as never}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-500/25 dark:text-amber-100"
      >
        <KeyRound className="size-3" />
        Add API key
      </Link>
    </div>
  );
}
