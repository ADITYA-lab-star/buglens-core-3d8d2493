import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bug,
  CalendarRange,
  CheckCircle2,
  FileCode2,
  FolderGit2,
  Gauge,
  Info,
  Paintbrush,
  RefreshCw,
  ShieldAlert,
  Wrench,
  WifiOff,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "@/components/app-shell";
import { useTheme } from "@/components/theme-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  apiFetch,
  type CodeHealthInsights,
  type InsightCategory,
  type InsightSeverity,
  type InsightsDays,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const DAY_OPTIONS: readonly InsightsDays[] = [7, 30, 90];

const SEVERITY_META: Record<
  InsightSeverity,
  {
    label: string;
    color: string;
    badgeClass: string;
    Icon: React.ElementType;
  }
> = {
  critical: {
    label: "Critical",
    color: "#dc2626",
    badgeClass: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
    Icon: AlertOctagon,
  },
  high: {
    label: "High",
    color: "#ea580c",
    badgeClass: "border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
    Icon: AlertTriangle,
  },
  medium: {
    label: "Medium",
    color: "#ca8a04",
    badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    Icon: Info,
  },
  low: {
    label: "Low",
    color: "#2563eb",
    badgeClass: "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300",
    Icon: CheckCircle2,
  },
};

const CATEGORY_META: Record<
  InsightCategory,
  {
    label: string;
    color: string;
    Icon: React.ElementType;
  }
> = {
  bug: {
    label: "Bug",
    color: "#e11d48",
    Icon: Bug,
  },
  security: {
    label: "Security",
    color: "#d97706",
    Icon: ShieldAlert,
  },
  performance: {
    label: "Performance",
    color: "#0284c7",
    Icon: Gauge,
  },
  maintainability: {
    label: "Maintainability",
    color: "#7c3aed",
    Icon: Wrench,
  },
  style: {
    label: "Style",
    color: "#059669",
    Icon: Paintbrush,
  },
};

function SeverityBadge({ severity }: { severity: InsightSeverity }) {
  const meta = SEVERITY_META[severity];
  const Icon = meta.Icon;
  return (
    <Badge variant="outline" className={cn("gap-1 font-medium shadow-none", meta.badgeClass)}>
      <Icon className="size-3" aria-hidden="true" />
      <span>{meta.label}</span>
    </Badge>
  );
}

function formatAxisDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[1]}/${parts[2]}`;
}

function InsightsLoadingState() {
  return (
    <div
      data-testid="analytics-loading"
      role="status"
      aria-label="Loading Code Health Insights"
      className="space-y-6"
    >
      <div className="h-10 w-64 animate-pulse rounded-lg bg-muted/50" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-64 animate-pulse rounded-xl border border-border/60 bg-card/50 p-6"
          />
        ))}
      </div>
    </div>
  );
}

export function Analytics() {
  const { theme } = useTheme();
  const isLight = theme === "light";

  const [days, setDays] = useState<InsightsDays>(30);
  const [data, setData] = useState<CodeHealthInsights | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadInsights = useCallback(async (selectedDays: InsightsDays) => {
    const reqId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await apiFetch<CodeHealthInsights>(`/analytics/insights?days=${selectedDays}`);
      if (reqId !== requestIdRef.current) return;
      setData(result);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load Code Health Insights.");
    } finally {
      if (reqId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadInsights(days);
  }, [days, loadInsights]);

  const axisStroke = isLight ? "#475569" : "#94a3b8";
  const gridStroke = isLight ? "#e2e8f0" : "rgba(255, 255, 255, 0.08)";
  const tooltipStyle: React.CSSProperties = isLight
    ? {
        backgroundColor: "#ffffff",
        borderColor: "#cbd5e1",
        color: "#0f172a",
        borderRadius: "8px",
        fontSize: "12px",
      }
    : {
        backgroundColor: "#18181b",
        borderColor: "#3f3f46",
        color: "#f8fafc",
        borderRadius: "8px",
        fontSize: "12px",
      };

  const categoryRows = useMemo(() => {
    if (!data) return [];
    return (Object.keys(CATEGORY_META) as InsightCategory[]).map((key) => ({
      key,
      label: CATEGORY_META[key].label,
      count: data.counts_by_category[key] ?? 0,
      color: CATEGORY_META[key].color,
      Icon: CATEGORY_META[key].Icon,
    }));
  }, [data]);

  const trendChartData = useMemo(() => {
    if (!data) return [];
    return data.trend.map((pt) => ({
      ...pt,
      shortDate: formatAxisDate(pt.date),
    }));
  }, [data]);

  const activeDaysWithReviews = useMemo(() => {
    if (!data) return 0;
    return data.trend.filter((pt) => pt.analyzed_reviews > 0).length;
  }, [data]);

  const hasReliableTrend = (data?.analyzed_reviews_count ?? 0) >= 3 && activeDaysWithReviews >= 2;

  const topThreeIssues = (data?.top_recurring_issues ?? []).slice(0, 3);

  return (
    <AppShell crumbs={[{ label: "BugLens", to: "/" }, { label: "Code Health Insights" }]}>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 space-y-6 animate-in fade-in duration-300">
        {/* Header + 7 / 30 / 90 day filter */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Code Health Insights</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Recurring issues, severity distribution over time, and code hotspots across your
              analyzed reviews.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Date range filter"
              className="inline-flex items-center rounded-lg border border-border bg-card p-1"
            >
              {DAY_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setDays(opt)}
                  aria-pressed={days === opt}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    days === opt
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {opt} days
                </button>
              ))}
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadInsights(days)}
              disabled={isLoading}
              className="gap-1.5 text-xs"
            >
              <RefreshCw
                className={cn("size-3.5", isLoading && "animate-spin")}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        </div>

        {/* Loading state */}
        {isLoading && <InsightsLoadingState />}

        {/* Error state with Retry */}
        {!isLoading && error && (
          <Card data-testid="analytics-error" className="border-destructive/40 bg-destructive/5">
            <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <WifiOff className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-destructive">
                    Unable to load Code Health Insights
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground break-words">{error}</p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void loadInsights(days)}
                className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
              >
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Empty state linking to Reviews */}
        {!isLoading && !error && data && data.analyzed_reviews_count === 0 && (
          <Card data-testid="analytics-empty" className="border-dashed border-border bg-muted/20">
            <CardContent className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <BarChart3 className="size-10 text-muted-foreground/60" aria-hidden="true" />
              <h2 className="mt-4 text-lg font-semibold">
                No analyzed insights in the last {data.days} days
              </h2>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                Run a snippet review or import a pull request in Reviews to collect structured
                findings on bugs, security risks, and code hotspots.
              </p>
              {data.unanalyzed_reviews_count > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Note: {data.unanalyzed_reviews_count} earlier or unanalyzed review
                  {data.unanalyzed_reviews_count === 1 ? " is" : "s are"} excluded because
                  structured findings were not available.
                </p>
              )}
              <Button asChild className="mt-6 gap-2">
                <Link to="/workspace">
                  Go to Reviews
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Populated Code Health Insights */}
        {!isLoading && !error && data && data.analyzed_reviews_count > 0 && (
          <div data-testid="analytics-populated" className="space-y-6">
            {/* Basis note: how many reviews the numbers reflect */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/70 px-4 py-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <CalendarRange className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  Numbers based on{" "}
                  <strong className="font-semibold text-foreground">
                    {data.analyzed_reviews_count} analyzed review
                    {data.analyzed_reviews_count === 1 ? "" : "s"}
                  </strong>{" "}
                  in the last {data.days} days ({data.total_findings_count} finding
                  {data.total_findings_count === 1 ? "" : "s"} total).
                </span>
              </div>
              {data.unanalyzed_reviews_count > 0 && (
                <span>
                  {data.unanalyzed_reviews_count} unanalyzed review
                  {data.unanalyzed_reviews_count === 1 ? "" : "s"} excluded (not counted as clean).
                </span>
              )}
            </div>

            {/* Row 1: Fix these first + Findings over time */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle className="text-base">Fix these first</CardTitle>
                  <CardDescription>
                    Top 3 recurring issues ranked by severity and frequency.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {topThreeIssues.length === 0 ? (
                    <div className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-muted/20 p-4 text-sm text-muted-foreground">
                      <CheckCircle2
                        className="size-4 shrink-0 text-emerald-500"
                        aria-hidden="true"
                      />
                      <span>No recurring issues detected in this window.</span>
                    </div>
                  ) : (
                    <ol className="space-y-3">
                      {topThreeIssues.map((issue, idx) => {
                        const catMeta = CATEGORY_META[issue.category];
                        return (
                          <li
                            key={`${issue.category}-${issue.title}`}
                            className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/20 p-3.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-muted-foreground">
                                  Priority #{idx + 1}
                                </p>
                                <p className="mt-0.5 text-sm font-semibold text-foreground break-words">
                                  {issue.title}
                                </p>
                              </div>
                              <Badge variant="secondary" className="shrink-0 font-mono text-xs">
                                {issue.count}x
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <SeverityBadge severity={issue.severity} />
                              <Badge variant="outline" className="gap-1 text-xs">
                                <catMeta.Icon className="size-3" aria-hidden="true" />
                                <span>{catMeta.label}</span>
                              </Badge>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </CardContent>
              </Card>

              <Card className="lg:col-span-7">
                <CardHeader>
                  <CardTitle className="text-base">Findings over time by severity</CardTitle>
                  <CardDescription>
                    Daily findings across your {data.days}-day window, stacked by severity.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {!hasReliableTrend && (
                    <div
                      data-testid="low-sample-trend-note"
                      className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground"
                    >
                      <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span>
                        Not enough analyzed reviews across separate days to establish a reliable
                        trend yet. Showing recorded daily counts only.
                      </span>
                    </div>
                  )}

                  <div className="h-64 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minHeight={220}>
                      <BarChart
                        data={trendChartData}
                        margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                        <XAxis
                          dataKey="shortDate"
                          tick={{ fill: axisStroke, fontSize: 11 }}
                          stroke={axisStroke}
                          minTickGap={16}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: axisStroke, fontSize: 11 }}
                          stroke={axisStroke}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "12px" }} />
                        {(["critical", "high", "medium", "low"] as InsightSeverity[]).map((sev) => (
                          <Bar
                            key={sev}
                            dataKey={sev}
                            name={SEVERITY_META[sev].label}
                            stackId="severity"
                            fill={SEVERITY_META[sev].color}
                          />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Accessible non-color summary of severity totals */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(["critical", "high", "medium", "low"] as InsightSeverity[]).map((sev) => {
                      const meta = SEVERITY_META[sev];
                      const Icon = meta.Icon;
                      return (
                        <div
                          key={sev}
                          className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs"
                        >
                          <span className="flex items-center gap-1.5 font-medium">
                            <Icon className="size-3.5" aria-hidden="true" />
                            {meta.label}
                          </span>
                          <span className="font-mono font-semibold text-foreground">
                            {data.counts_by_severity[sev] ?? 0}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Row 2: Category breakdown + Hotspots */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-6">
                <CardHeader>
                  <CardTitle className="text-base">Breakdown by category</CardTitle>
                  <CardDescription>
                    Distribution of findings across bug, security, performance, maintainability, and
                    style.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="h-56 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minHeight={200}>
                      <BarChart
                        data={categoryRows}
                        layout="vertical"
                        margin={{ top: 4, right: 16, left: 24, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          tick={{ fill: axisStroke, fontSize: 11 }}
                          stroke={axisStroke}
                        />
                        <YAxis
                          type="category"
                          dataKey="label"
                          width={105}
                          tick={{ fill: axisStroke, fontSize: 12 }}
                          stroke={axisStroke}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Bar dataKey="count" name="Findings" radius={[0, 4, 4, 0]}>
                          {categoryRows.map((entry) => (
                            <Cell key={entry.key} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Text & icon list so category meaning never relies on color alone */}
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {categoryRows.map((row) => (
                      <li
                        key={row.key}
                        className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <row.Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                          <span>{row.label}</span>
                        </span>
                        <span className="font-mono font-semibold text-foreground">{row.count}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>

              <Card className="lg:col-span-6">
                <CardHeader>
                  <CardTitle className="text-base">Hotspot files & repositories</CardTitle>
                  <CardDescription>
                    Locations accumulating the most findings in this period.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {data.top_hotspots.length === 0 ? (
                    <div className="rounded-lg border border-border/60 bg-muted/20 p-4 text-sm text-muted-foreground">
                      No named files or repositories were attached to these findings yet.
                    </div>
                  ) : (
                    <ul className="space-y-3">
                      {data.top_hotspots.map((hotspot) => {
                        const isFile = hotspot.kind === "file";
                        return (
                          <li
                            key={`${hotspot.kind}-${hotspot.name}`}
                            className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/20 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {isFile ? (
                                <FileCode2
                                  className="size-4 shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FolderGit2
                                  className="size-4 shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-mono text-xs sm:text-sm font-semibold text-foreground">
                                  {hotspot.name}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {isFile ? "File" : "Repository"} · {hotspot.critical_high_count}{" "}
                                  critical/high
                                </p>
                              </div>
                            </div>
                            <Badge variant="outline" className="w-fit shrink-0 font-mono text-xs">
                              {hotspot.findings_count} finding
                              {hotspot.findings_count === 1 ? "" : "s"}
                            </Badge>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
