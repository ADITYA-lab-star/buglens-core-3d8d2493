import * as React from "react";
import { useState, useRef, useEffect, useCallback } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Play,
  Loader2,
  Sparkles,
  Upload,
  Copy,
  Check,
  RotateCcw,
  Bot,
  Code2,
  ChevronDown,
  AlertTriangle,
  ShieldAlert,
  Zap,
  Lightbulb,
  X,
  FileCode,
  MessageSquare,
} from "lucide-react";
import type { Compartment, Extension } from "@codemirror/state";
import { AppShell } from "@/components/app-shell";
import { AuthGuard } from "@/components/AuthGuard";
import { ApiKeyWarning } from "@/components/ApiKeyWarning";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { apiUrl, BACKEND_URL } from "@/lib/api";
import { AI_MODELS, getModelOption, parseApiKeyError } from "@/lib/models";
import { isProviderReady, useApiKeyStatus, type ApiKeyStatusState } from "@/hooks/useApiKeyStatus";
import { getIdToken } from "@/context/AuthContext";
import { ImportPR } from "@/components/ImportPR";

// ─── Route config ────────────────────────────────────────────────────────────
export const Route = createFileRoute("/workspace")({
  head: () => ({
    meta: [
      { title: "Workspace · BugLens" },
      {
        name: "description",
        content:
          "Real-time AI code review. Paste a snippet, hit Run Review, and watch BugLens stream back insights.",
      },
    ],
  }),
  component: () => (
    <AuthGuard>
      <WorkspacePage />
    </AuthGuard>
  ),
});

// ─── Types ────────────────────────────────────────────────────────────────────
interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  timestamp: Date;
}

type Language = {
  id: string;
  label: string;
  ext: string;
};

const LANGUAGES: Language[] = [
  { id: "javascript", label: "JavaScript", ext: "js" },
  { id: "typescript", label: "TypeScript", ext: "ts" },
  { id: "python", label: "Python", ext: "py" },
  { id: "java", label: "Java", ext: "java" },
  { id: "rust", label: "Rust", ext: "rs" },
  { id: "go", label: "Go", ext: "go" },
  { id: "css", label: "CSS", ext: "css" },
  { id: "html", label: "HTML", ext: "html" },
  { id: "cpp", label: "C++", ext: "cpp" },
  { id: "csharp", label: "C#", ext: "cs" },
];

// ─── CodeEditor ───────────────────────────────────────────────────────────────
function CodeEditor({
  value,
  onChange,
  language,
}: {
  value: string;
  onChange: (v: string) => void;
  language: string;
}) {
  const { theme } = useTheme();
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<unknown>(null);
  const themeCompartmentRef = useRef<Compartment | null>(null);
  const buildThemeRef = useRef<((activeTheme: "light" | "dark") => Extension[]) | null>(null);
  const themeRef = useRef<"light" | "dark">(theme);
  const onChangeRef = useRef(onChange);
  const [editorReady, setEditorReady] = useState(false);

  themeRef.current = theme;
  onChangeRef.current = onChange;

  useEffect(() => {
    let destroyed = false;

    async function init() {
      try {
        const { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } =
          await import("@codemirror/view");
        const { EditorState, Compartment } = await import("@codemirror/state");
        const { defaultKeymap, historyKeymap, history } = await import(
          "@codemirror/commands"
        );
        const { oneDark } = await import("@codemirror/theme-one-dark");
        const { HighlightStyle, syntaxHighlighting, bracketMatching } = await import(
          "@codemirror/language"
        );
        const { tags } = await import("@lezer/highlight");

        const lightBaseTheme = EditorView.theme(
          {
            "&": {
              height: "100%",
              fontSize: "13px",
              color: "#111827",
              backgroundColor: "#ffffff",
            },
            ".cm-scroller": {
              overflow: "auto",
              fontFamily: "var(--font-mono)",
              scrollbarWidth: "thin",
              scrollbarColor: "#94a3b8 transparent",
            },
            ".cm-scroller::-webkit-scrollbar": { width: "6px", height: "6px" },
            ".cm-scroller::-webkit-scrollbar-track": { background: "transparent" },
            ".cm-scroller::-webkit-scrollbar-thumb": {
              backgroundColor: "#94a3b8",
              borderRadius: "9999px",
            },
            ".cm-scroller::-webkit-scrollbar-thumb:hover": { backgroundColor: "#64748b" },
            ".cm-content": { paddingBottom: "80px", caretColor: "#6d28d9" },
            ".cm-focused": { outline: "none" },
            ".cm-cursor, .cm-dropCursor": {
              borderLeftColor: "#6d28d9",
              borderLeftWidth: "2px",
            },
            "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
              { backgroundColor: "#ddd6fe" },
            ".cm-activeLine": { backgroundColor: "#f1f5f9" },
            ".cm-gutters": {
              backgroundColor: "#f8fafc",
              color: "#475569",
              borderRight: "1px solid #e2e8f0",
            },
            ".cm-activeLineGutter": {
              backgroundColor: "#e2e8f0",
              color: "#0f172a",
            },
            ".cm-placeholder": { color: "#475569" },
            "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
              backgroundColor: "#ddd6fe",
              outline: "1px solid #7c3aed",
            },
          },
          { dark: false }
        );

        const lightHighlightStyle = HighlightStyle.define([
          { tag: [tags.keyword, tags.operatorKeyword], color: "#7c3aed" },
          { tag: [tags.string, tags.special(tags.string)], color: "#047857" },
          { tag: [tags.number, tags.bool, tags.atom, tags.self], color: "#b45309" },
          {
            tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName],
            color: "#1d4ed8",
          },
          {
            tag: [tags.typeName, tags.className, tags.namespace, tags.definition(tags.typeName)],
            color: "#0369a1",
          },
          { tag: [tags.propertyName, tags.attributeName, tags.deleted], color: "#be123c" },
          { tag: [tags.variableName, tags.definition(tags.variableName)], color: "#111827" },
          { tag: [tags.comment, tags.meta], color: "#475569", fontStyle: "italic" },
          { tag: [tags.operator, tags.punctuation, tags.separator], color: "#334155" },
          { tag: tags.strong, fontWeight: "bold" },
          { tag: tags.emphasis, fontStyle: "italic" },
        ]);

        const darkBaseTheme = EditorView.theme(
          {
            "&": {
              height: "100%",
              fontSize: "13px",
              color: "#e2e8f0",
              backgroundColor: "#1a1b26",
            },
            ".cm-scroller": {
              overflow: "auto",
              fontFamily: "var(--font-mono)",
              scrollbarWidth: "thin",
              scrollbarColor: "#475569 transparent",
            },
            ".cm-scroller::-webkit-scrollbar": { width: "6px", height: "6px" },
            ".cm-scroller::-webkit-scrollbar-track": { background: "transparent" },
            ".cm-scroller::-webkit-scrollbar-thumb": {
              backgroundColor: "#475569",
              borderRadius: "9999px",
            },
            ".cm-scroller::-webkit-scrollbar-thumb:hover": { backgroundColor: "#64748b" },
            ".cm-content": { paddingBottom: "80px", caretColor: "#a78bfa" },
            ".cm-focused": { outline: "none" },
            ".cm-cursor, .cm-dropCursor": {
              borderLeftColor: "#a78bfa",
              borderLeftWidth: "2px",
            },
            ".cm-activeLine": { backgroundColor: "#24283b" },
            ".cm-gutters": {
              backgroundColor: "#1a1b26",
              color: "#94a3b8",
              borderRight: "1px solid rgba(255, 255, 255, 0.06)",
            },
            ".cm-activeLineGutter": {
              backgroundColor: "#292e42",
              color: "#f8fafc",
            },
            ".cm-placeholder": { color: "#94a3b8" },
          },
          { dark: true }
        );

        const buildThemeExtension = (activeTheme: "light" | "dark"): Extension[] =>
          activeTheme === "light"
            ? [lightBaseTheme, syntaxHighlighting(lightHighlightStyle)]
            : [oneDark, darkBaseTheme];

        const themeCompartment = new Compartment();
        themeCompartmentRef.current = themeCompartment;
        buildThemeRef.current = buildThemeExtension;

        // Lazy-load the right language extension
        let langExt = null;
        try {
          if (["javascript", "typescript", "jsx", "tsx"].includes(language)) {
            const { javascript } = await import("@codemirror/lang-javascript");
            langExt = javascript({ typescript: language === "typescript" });
          } else if (language === "python") {
            const { python } = await import("@codemirror/lang-python");
            langExt = python();
          } else if (language === "java") {
            const { java } = await import("@codemirror/lang-java");
            langExt = java();
          } else if (language === "rust") {
            const { rust } = await import("@codemirror/lang-rust");
            langExt = rust();
          } else if (language === "css") {
            const { css } = await import("@codemirror/lang-css");
            langExt = css();
          } else if (language === "html") {
            const { html } = await import("@codemirror/lang-html");
            langExt = html();
          }
        } catch {
          // language extension not installed, continue without it
        }

        if (destroyed || !editorRef.current) return;

        const extensions = [
          themeCompartment.of(buildThemeExtension(themeRef.current)),
          lineNumbers(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          bracketMatching(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ];

        if (langExt) extensions.push(langExt);

        const state = EditorState.create({ doc: value, extensions });
        const view = new EditorView({ state, parent: editorRef.current });
        viewRef.current = view;
        if (!destroyed) setEditorReady(true);
      } catch {
        // CodeMirror not yet installed — show textarea fallback
        if (!destroyed) setEditorReady(false);
      }
    }

    init();

    return () => {
      destroyed = true;
      if (viewRef.current) {
        (viewRef.current as { destroy(): void }).destroy();
        viewRef.current = null;
      }
      themeCompartmentRef.current = null;
      buildThemeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  // Reconfigure CodeMirror theme immediately without recreating EditorView (preserves code, cursor & undo history)
  useEffect(() => {
    if (!viewRef.current || !themeCompartmentRef.current || !buildThemeRef.current) return;
    const view = viewRef.current as { dispatch: (t: unknown) => void };
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(buildThemeRef.current(theme)),
    });
  }, [theme]);

  // Sync external value changes into the editor (e.g. file upload)
  useEffect(() => {
    if (!viewRef.current) return;
    const view = viewRef.current as {
      state: { doc: { toString(): string } };
      dispatch: (t: unknown) => void;
    };
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  if (!editorReady) {
    // Graceful fallback — plain textarea with mono font
    return (
      <textarea
        id="code-editor-textarea"
        data-editor-theme={theme}
        className={cn(
          "h-full w-full resize-none p-4 font-mono text-sm focus:outline-none scrollbar-thin",
          theme === "dark"
            ? "bg-[#1a1b26] text-slate-100 placeholder:text-slate-400 caret-violet-400 selection:bg-slate-700"
            : "bg-card text-foreground placeholder:text-slate-600 caret-violet-700 selection:bg-violet-200",
        )}
        placeholder={`// Paste your code here…\nfunction hello() {\n  return "world";\n}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
      />
    );
  }

  return (
    <div
      ref={editorRef}
      data-editor-theme={theme}
      className="h-full w-full overflow-hidden"
    />
  );
}

// ─── Markdown-ish renderer ───────────────────────────────────────────────────
// Lightweight renderer — handles **bold**, `code`, fenced ``` blocks, ## headings,
// bullet points, and horizontal rules that AI typically emits.
function MarkdownMessage({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];

  lines.forEach((line, i) => {
    if (line.trim().startsWith("```")) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLines = [];
      } else {
        inCodeBlock = false;
        blocks.push(
          <pre
            key={`code-${i}`}
            className="my-2 overflow-x-auto rounded-lg border border-border/60 bg-muted/60 p-3 font-mono text-xs text-foreground scrollbar-thin"
          >
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
      }
      return;
    }
    if (inCodeBlock) {
      codeLines.push(line);
      return;
    }
    if (/^#{1,3}\s/.test(line)) {
      const text = line.replace(/^#+\s/, "");
      blocks.push(
        <p key={i} className="font-semibold text-foreground mt-3 mb-1">
          {renderInline(text)}
        </p>
      );
      return;
    }
    if (/^[-*]\s/.test(line)) {
      blocks.push(
        <div key={i} className="flex gap-2">
          <span className="mt-0.5 shrink-0 text-primary">•</span>
          <span>{renderInline(line.replace(/^[-*]\s/, ""))}</span>
        </div>
      );
      return;
    }
    if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={i} className="border-border my-2" />);
      return;
    }
    if (line.trim() === "") {
      blocks.push(<div key={i} className="h-1" />);
      return;
    }
    blocks.push(<p key={i}>{renderInline(line)}</p>);
  });

  if (inCodeBlock && codeLines.length > 0) {
    blocks.push(
      <pre
        key="code-unclosed"
        className="my-2 overflow-x-auto rounded-lg border border-border/60 bg-muted/60 p-3 font-mono text-xs text-foreground scrollbar-thin"
      >
        <code>{codeLines.join("\n")}</code>
      </pre>
    );
  }

  return <div className="workspace-markdown space-y-1.5 text-sm leading-relaxed">{blocks}</div>;
}

function renderInline(text: string): React.ReactNode {
  // Split on `code`, **bold**, or *italic*
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className="mx-0.5 rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[12px] text-accent-foreground dark:bg-muted/60 dark:text-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

// ─── Chat bubble ─────────────────────────────────────────────────────────────
function ChatBubble({ msg }: { msg: ChatMessage }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (msg.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary/15 px-4 py-2.5 ring-1 ring-primary/20">
          <p className="text-sm text-foreground">{msg.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex items-start gap-3">
      <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary/30 to-primary/10 ring-1 ring-primary/30">
        <Bot className="size-3.5 text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="rounded-2xl rounded-tl-sm bg-card/60 px-4 py-3 ring-1 ring-border/60">
          <MarkdownMessage content={msg.content} />
          {msg.isStreaming && (
            <span className="mt-1 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-primary/70" />
          )}
        </div>
        {!msg.isStreaming && (
          <button
            onClick={handleCopy}
            className="mt-1 flex items-center gap-1.5 px-1 py-0.5 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground"
            aria-label="Copy response"
          >
            {copied ? (
              <>
                <Check className="size-3" /> Copied
              </>
            ) : (
              <>
                <Copy className="size-3" /> Copy
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Language selector ────────────────────────────────────────────────────────
function LanguageSelector({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = LANGUAGES.find((l) => l.id === value) ?? LANGUAGES[0];

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        id="language-selector-btn"
        onClick={() => setOpen((p) => !p)}
        className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
      >
        <FileCode className="size-3.5" />
        {current.label}
        <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-40 rounded-lg border border-border bg-popover/95 py-1 shadow-xl backdrop-blur-sm">
          {LANGUAGES.map((lang) => (
            <button
              key={lang.id}
              onClick={() => {
                onChange(lang.id);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent/50",
                lang.id === value ? "text-primary font-medium" : "text-muted-foreground"
              )}
            >
              <span className="font-mono text-[10px] text-muted-foreground/60 w-6">
                .{lang.ext}
              </span>
              {lang.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Model selector ───────────────────────────────────────────────────────────
function ModelSelector({
  value,
  onChange,
  keyStatus,
}: {
  value: string;
  onChange: (v: string) => void;
  keyStatus: ApiKeyStatusState;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = getModelOption(value);
  const currentMissing = !isProviderReady(keyStatus, current.provider);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        id="model-selector-btn"
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={cn(
          "flex items-center gap-1.5 rounded-md border bg-card/50 px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-card hover:text-foreground",
          currentMissing
            ? "border-amber-500/40 text-amber-700 dark:text-amber-300"
            : "border-border/60 text-muted-foreground",
        )}
      >
        <Sparkles className="size-3.5 text-primary/70" />
        {current.label}
        <span className="rounded bg-primary/10 px-1 py-0.5 text-[9px] font-mono text-primary">
          {current.badge}
        </span>
        {currentMissing && (
          <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-medium text-amber-700 dark:text-amber-300">
            No key
          </span>
        )}
        <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute left-0 bottom-full z-20 mb-1 w-56 rounded-lg border border-border bg-popover/95 py-1 shadow-xl backdrop-blur-sm">
          {AI_MODELS.map((model) => {
            const missing = !isProviderReady(keyStatus, model.provider);
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => {
                  onChange(model.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent/50",
                  model.id === value ? "text-primary font-medium" : "text-muted-foreground"
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span>{model.label}</span>
                  {missing && (
                    <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-medium text-amber-700 dark:text-amber-300">
                      Key missing
                    </span>
                  )}
                </span>
                <span className="rounded bg-muted/60 px-1 py-0.5 text-[9px] font-mono text-muted-foreground">
                  {model.badge}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Severity badge ───────────────────────────────────────────────────────────
function SeverityBadge({ level }: { level: string }) {
  const map: Record<string, { color: string; icon: React.ReactNode; label: string }> = {
    critical: {
      color: "text-red-400 bg-red-500/10 ring-red-500/20",
      icon: <AlertTriangle className="size-3" />,
      label: "Critical",
    },
    high: {
      color: "text-orange-400 bg-orange-500/10 ring-orange-500/20",
      icon: <ShieldAlert className="size-3" />,
      label: "High",
    },
    medium: {
      color: "text-yellow-400 bg-yellow-500/10 ring-yellow-500/20",
      icon: <Zap className="size-3" />,
      label: "Medium",
    },
    low: {
      color: "text-green-400 bg-green-500/10 ring-green-500/20",
      icon: <Lightbulb className="size-3" />,
      label: "Low",
    },
    info: {
      color: "text-blue-400 bg-blue-500/10 ring-blue-500/20",
      icon: <Sparkles className="size-3" />,
      label: "Info",
    },
  };
  const cfg = map[level?.toLowerCase()] ?? map.info;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ring-1",
        cfg.color
      )}
    >
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

// ─── Empty state for chat ─────────────────────────────────────────────────────
function EmptyChatState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
      <div className="relative">
        <div className="grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-primary/20 to-primary/5 ring-1 ring-primary/20">
          <Bot className="size-7 text-primary" />
        </div>
        <div className="absolute -bottom-1 -right-1 grid size-5 place-items-center rounded-full bg-green-500/20 ring-1 ring-green-500/40">
          <div className="size-2 rounded-full bg-green-400 animate-pulse" />
        </div>
      </div>
      <div className="space-y-1.5">
        <h3 className="text-base font-semibold text-foreground">AI Assistant Ready</h3>
        <p className="text-xs text-muted-foreground leading-relaxed max-w-48">
          Paste your code on the left and hit{" "}
          <span className="text-primary font-medium">Run Review</span> to get real-time
          AI-powered insights.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 w-full max-w-xs mt-2">
        {[
          { icon: <ShieldAlert className="size-3.5" />, text: "Security vulnerabilities" },
          { icon: <Zap className="size-3.5" />, text: "Performance bottlenecks" },
          { icon: <Lightbulb className="size-3.5" />, text: "Clean code suggestions" },
        ].map(({ icon, text }) => (
          <div
            key={text}
            className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-card/40 px-3 py-2"
          >
            <span className="text-primary/70">{icon}</span>
            <span className="text-xs text-muted-foreground">{text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Main WorkspacePage ───────────────────────────────────────────────────────
export function WorkspacePage() {
  const { theme } = useTheme();
  const [code, setCode] = useState(() => localStorage.getItem("workspace_code") || "");
  const [language, setLanguage] = useState(() => localStorage.getItem("workspace_lang") || "javascript");
  const [model, setModel] = useState(() => localStorage.getItem("workspace_model") || "gemini");
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem("workspace_messages");
      if (saved) {
        return JSON.parse(saved).map((m: any) => ({ ...m, timestamp: new Date(m.timestamp) }));
      }
    } catch { /* ignore */ }
    return [];
  });
  const [isReviewing, setIsReviewing] = useState(false);
  const [severity, setSeverity] = useState<string | null>(null);
  const [apiKeyWarning, setApiKeyWarning] = useState<string | null>(null);
  const keyStatus = useApiKeyStatus();

  useEffect(() => {
    const selected = getModelOption(model);
    if (isProviderReady(keyStatus, selected.provider)) {
      setApiKeyWarning(null);
    }
  }, [model, keyStatus]);

  // Persist state
  useEffect(() => localStorage.setItem("workspace_code", code), [code]);
  useEffect(() => localStorage.setItem("workspace_lang", language), [language]);
  useEffect(() => localStorage.setItem("workspace_model", model), [model]);
  useEffect(() => localStorage.setItem("workspace_messages", JSON.stringify(messages)), [messages]);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Detect language from extension
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const detectedLang =
      LANGUAGES.find((l) => l.ext === ext)?.id ?? language;
    setLanguage(detectedLang);

    const reader = new FileReader();
    reader.onload = (ev) => {
      setCode(ev.target?.result as string);
    };
    reader.readAsText(file);
    // reset so same file can be re-uploaded
    e.target.value = "";
  };

  const handleClearCode = () => {
    setCode("");
    setMessages([]);
    setSeverity(null);
  };

  const formatReviewToMarkdown = (data: any) => {
    let md = `### AI Code Review Report\n\n`;
    md += `**Severity Verdict**: ${data.severity_level?.toUpperCase() ?? "INFO"}\n\n`;
    
    if (data.security_issues && data.security_issues.length > 0) {
      md += `#### 🛡️ Security Issues\n`;
      data.security_issues.forEach((issue: string) => {
        md += `* ${issue}\n`;
      });
      md += `\n`;
    } else {
      md += `#### 🛡️ Security Issues\n* ✅ No security vulnerabilities identified.\n\n`;
    }
    
    if (data.bugs && data.bugs.length > 0) {
      md += `#### 🐛 Bugs & Logical Errors\n`;
      data.bugs.forEach((bug: string) => {
        md += `* ${bug}\n`;
      });
      md += `\n`;
    } else {
      md += `#### 🐛 Bugs & Logical Errors\n* ✅ No logical bugs detected.\n\n`;
    }
    
    if (data.performance_tips && data.performance_tips.length > 0) {
      md += `#### ⚡ Performance Bottlenecks\n`;
      data.performance_tips.forEach((tip: string) => {
        md += `* ${tip}\n`;
      });
      md += `\n`;
    } else {
      md += `#### ⚡ Performance Bottlenecks\n* ✅ Code is optimized for execution.\n\n`;
    }
    
    if (data.clean_code_suggestions && data.clean_code_suggestions.length > 0) {
      md += `#### 💡 Maintainability & Refactoring\n`;
      data.clean_code_suggestions.forEach((suggestion: string) => {
        md += `* ${suggestion}\n`;
      });
      md += `\n`;
    } else {
      md += `#### 💡 Maintainability & Refactoring\n* ✅ Code conforms to clean standards.\n\n`;
    }
    
    return md;
  };

  const handlePRStart = (prUrl: string) => {
    setIsReviewing(true);
    setSeverity(null);
    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        content: `🔍 Import and analyze GitHub PR: ${prUrl}`,
        timestamp: new Date(),
      },
      {
        role: "assistant",
        content: "",
        isStreaming: true,
        timestamp: new Date(),
      },
    ]);
  };

  const handlePRComplete = (data: any, prUrl: string) => {
    const mdContent = formatReviewToMarkdown(data);
    setSeverity(data.severity_level);
    setIsReviewing(false);
    setMessages((prev) => {
      const updated = [...prev];
      const last = updated[updated.length - 1];
      if (last?.role === "assistant" && last.isStreaming) {
        updated[updated.length - 1] = {
          ...last,
          content: mdContent,
          isStreaming: false,
        };
      }
      return updated;
    });
  };

  const handlePRError = (errorMsg: string) => {
    setIsReviewing(false);
    setMessages((prev) => {
      const updated = [...prev];
      const last = updated[updated.length - 1];
      if (last?.role === "assistant" && last.isStreaming) {
        updated[updated.length - 1] = {
          ...last,
          content: `⚠️ **PR Import failed:** ${errorMsg}\n\nMake sure the PR is public and you have configured your \`GITHUB_ACCESS_TOKEN\` in the backend environment.`,
          isStreaming: false,
        };
      }
      return updated;
    });
  };

  const handleRunReview = useCallback(async () => {
    if (!code.trim() || isReviewing) return;

    const selected = getModelOption(model);
    if (!isProviderReady(keyStatus, selected.provider)) {
      setApiKeyWarning(
        `Missing ${selected.providerName} API key. Add your ${selected.providerName} API key in Settings before using ${selected.label}.`,
      );
      return;
    }

    setApiKeyWarning(null);

    // Cancel any in-flight request
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsReviewing(true);
    setSeverity(null);

    // Add user "trigger" message
    const userMsg: ChatMessage = {
      role: "user",
      content: `Review my ${LANGUAGES.find((l) => l.id === language)?.label ?? language} code snippet (${code.split("\n").length} lines)`,
      timestamp: new Date(),
    };

    // Placeholder assistant message for streaming
    const assistantMsg: ChatMessage = {
      role: "assistant",
      content: "",
      isStreaming: true,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    try {
      const token = await getIdToken();
      const res = await fetch(apiUrl("/analyze/snippet"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          code,
          language,
          preferred_model: model,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorBody = await res.json().catch(() => null);
        const keyErr = parseApiKeyError(errorBody);
        if (keyErr) {
          setApiKeyWarning(keyErr.message);
          if (keyErr.code === "MISSING_API_KEY") {
            void keyStatus.refresh();
          }
          setMessages((prev) => prev.slice(0, -2));
          return;
        }
        throw new Error(errorBody?.detail ?? errorBody?.message ?? `Server responded ${res.status}`);
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      if (!reader) throw new Error("No response body");

      let buffer = "";
      let currentEvent = "message";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.trim() === "") {
            currentEvent = "message";
          } else if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
            if (currentEvent === "done") {
              setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                if (last?.role === "assistant") {
                  updated[updated.length - 1] = { ...last, isStreaming: false };
                }
                return updated;
              });
            }
          } else if (line.startsWith("data: ")) {
            const raw = line.slice(6);
            if (!raw.trim()) continue;

            if (currentEvent === "error") {
              const keyErr = parseApiKeyError(raw);
              if (keyErr) {
                setApiKeyWarning(keyErr.message);
                if (keyErr.code === "MISSING_API_KEY") {
                  void keyStatus.refresh();
                }
                setMessages((prev) => {
                  const last = prev[prev.length - 1];
                  if (last?.role === "assistant" && !last.content) {
                    return prev.slice(0, -2);
                  }
                  return prev.map((m, idx) =>
                    idx === prev.length - 1 ? { ...m, isStreaming: false } : m
                  );
                });
              } else {
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  if (last?.role === "assistant") {
                    updated[updated.length - 1] = {
                      ...last,
                      content: `⚠️ **Review failed:** ${raw}`,
                      isStreaming: false,
                    };
                  }
                  return updated;
                });
              }
              continue;
            }

            // Unescape the newlines we escaped server-side
            const token = raw.replace(/\\n/g, "\n").replace(/\\\\/g, "\\");

            setMessages((prev) => {
              const updated = [...prev];
              const last = updated[updated.length - 1];
              if (last?.role === "assistant") {
                updated[updated.length - 1] = {
                  ...last,
                  content: last.content + token,
                };
              }
              return updated;
            });
          }
        }
      }
    } catch (err: unknown) {
      if ((err as { name?: string }).name === "AbortError") return;

      const errMsg =
        err instanceof Error ? err.message : "An unknown error occurred.";

      setMessages((prev) => {
        const updated = [...prev];
        const last = updated[updated.length - 1];
        if (last?.role === "assistant") {
          updated[updated.length - 1] = {
            ...last,
            content: `⚠️ **Review failed:** ${errMsg}\n\nMake sure the backend is running at \`${BACKEND_URL}\`.`,
            isStreaming: false,
          };
        }
        return updated;
      });
    } finally {
      setIsReviewing(false);
    }
  }, [code, language, model, isReviewing, keyStatus]);

  const handleStopStream = () => {
    abortRef.current?.abort();
    setMessages((prev) => {
      const updated = [...prev];
      const last = updated[updated.length - 1];
      if (last?.role === "assistant" && last.isStreaming) {
        updated[updated.length - 1] = {
          ...last,
          content: last.content + "\n\n*[Review stopped by user]*",
          isStreaming: false,
        };
      }
      return updated;
    });
    setIsReviewing(false);
  };

  return (
    <AppShell crumbs={[{ label: "BugLens", to: "/" }, { label: "Workspace" }]}>
      <div
        id="workspace-root"
        className="flex h-[calc(100vh-3.5rem)] overflow-hidden bg-background"
      >
        {/* ── LEFT PANE: Code Editor ─────────────────────────────────────── */}
        <div className="flex w-[55%] shrink-0 flex-col border-r border-border">
          {/* Editor toolbar */}
          <div className="flex items-center justify-between gap-2 border-b border-border bg-card/30 px-4 py-2 shrink-0">
            <div className="flex items-center gap-2">
              <Code2 className="size-4 text-primary/70" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Code Editor
              </span>
            </div>
            <div className="flex items-center gap-2">
              <LanguageSelector value={language} onChange={setLanguage} />
              {/* File upload */}
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".js,.ts,.jsx,.tsx,.py,.java,.rs,.go,.css,.html,.cpp,.cs,.rb,.php,.swift"
                onChange={handleFileUpload}
                id="file-upload-input"
              />
              <button
                id="upload-file-btn"
                onClick={() => fileInputRef.current?.click()}
                title="Upload a file"
                className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
              >
                <Upload className="size-3.5" />
                Upload
              </button>
              {code && (
                <button
                  id="clear-code-btn"
                  onClick={handleClearCode}
                  title="Clear editor"
                  className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card/50 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* CodeMirror editor area */}
          <div
            data-testid="workspace-editor-container"
            data-editor-theme={theme}
            className={cn(
              "relative flex-1 overflow-hidden",
              theme === "dark" ? "bg-[#1a1b26]" : "bg-card",
            )}
          >
            <CodeEditor value={code} onChange={setCode} language={language} />
            {!code && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="flex flex-col items-center gap-3 text-center">
                  <Code2
                    className={cn(
                      "size-10",
                      theme === "dark" ? "text-slate-400/50" : "text-slate-500/70",
                    )}
                  />
                  <p
                    className={cn(
                      "text-sm",
                      theme === "dark" ? "text-slate-300" : "text-slate-600",
                    )}
                  >
                    Paste code or upload a file to begin
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Editor footer — Run Review CTA */}
          <div className="shrink-0 border-t border-border bg-card/20 px-4 py-3 space-y-2">
            {apiKeyWarning && <ApiKeyWarning message={apiKeyWarning} />}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ModelSelector value={model} onChange={setModel} keyStatus={keyStatus} />
                {severity && <SeverityBadge level={severity} />}
                <span className="text-[11px] text-muted-foreground/50 font-mono">
                  {code.split("\n").length} lines · {code.length} chars
                </span>
              </div>

              {isReviewing ? (
                <Button
                  id="stop-review-btn"
                  size="sm"
                  variant="outline"
                  onClick={handleStopStream}
                  className="gap-2 border-destructive/40 text-destructive hover:bg-destructive/10"
                >
                  <X className="size-4" />
                  Stop
                </Button>
              ) : (
                <Button
                  id="run-review-btn"
                  size="sm"
                  onClick={handleRunReview}
                  disabled={!code.trim()}
                  className="gap-2 bg-primary text-primary-foreground shadow-lg shadow-primary/20 hover:bg-primary/90 hover:shadow-primary/30 transition-all duration-200"
                >
                  <Play className="size-4" />
                  Run Review
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* ── RIGHT PANE: Code Review AI Panel ───────────────────────── */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Panel header */}
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-card/30 px-4 py-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="size-4 text-primary/70" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Code Review
              </span>
            </div>

            {/* Live status indicator */}
            <div className="flex items-center gap-2">
              <div className="relative">
                <div className="grid size-5 place-items-center rounded-full bg-primary/15 ring-1 ring-primary/25">
                  <Bot className="size-3 text-primary" />
                </div>
                {isReviewing && (
                  <div className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-green-400 ring-1 ring-card animate-pulse" />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground">
                {isReviewing ? "Reviewing…" : "AI Ready"}
              </span>
              {messages.length > 0 && (
                <button
                  id="clear-chat-btn"
                  onClick={() => { setMessages([]); setSeverity(null); }}
                  title="Clear chat"
                  className="flex items-center gap-1 rounded-md border border-border/60 bg-card/50 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                >
                  <RotateCcw className="size-3" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Code Review chat */}
          <div className="flex flex-1 min-h-0 flex-col">
            <div className="px-4 pt-4 shrink-0">
              <ImportPR
                model={model}
                onStartAnalysis={handlePRStart}
                onAnalysisComplete={handlePRComplete}
                onError={handlePRError}
              />
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4 scrollbar-thin scrollbar-thumb-border/50">
              {messages.length === 0 ? (
                <EmptyChatState />
              ) : (
                messages.map((msg, i) => <ChatBubble key={i} msg={msg} />)
              )}
              {isReviewing && messages.length > 0 && (
                <div className="flex items-center gap-2 px-2">
                  <Loader2 className="size-3.5 text-primary animate-spin" />
                  <span className="text-[11px] text-muted-foreground animate-pulse">
                    BugLens is analyzing your code…
                  </span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Footer */}
            <div className="shrink-0 border-t border-border bg-card/20 px-4 py-2.5">
              <p className="text-center text-[11px] text-muted-foreground/50">
                Review results stream in real-time via SSE ·{" "}
                <span className="text-primary/50">
                  {getModelOption(model).label}
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
