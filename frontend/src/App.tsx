import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { version as appVersion } from "../../package.json";
import { InfoAccessPanel } from "./InfoAccessPanel";
import { ProviderIcon } from "./ProviderIcon";
import { AccountSummary } from "./AccountSummary";
import { QuotaAlertSwitch } from "./QuotaAlertSwitch";
import { useQuotaAlerts } from "./useQuotaAlerts";
import { accountIsAvailable } from "./account-availability";
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  LoaderCircle,
  LogOut,
  Moon,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import type {
  Account,
  AdminSettings,
  Dashboard,
  History,
  Metric,
  Provider,
  PublicSettings,
} from "./types";
import {
  metricDisplayLabel,
  metricGroup,
  metricUnitLabel,
  metricWindowLabel,
  filterProviderMetrics,
  kimiDisplayMetric,
  defaultHistoryMetricId,
} from "./metric-display";
import {
  quotaReading,
  quotaProgress,
  progressSeverity,
  warningRemaining,
  severeRemaining,
  usedQuotaPercent,
  type QuotaDisplayMode,
} from "./quota-mode";

/** Send a same-origin API request and expose only the server's safe detail message. */
export const api = async <T,>(
  path: string,
  options: RequestInit = {},
): Promise<T> => {
  const headers = new Headers(options.headers);
  if (options.body != null && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  const body = await response
    .json()
    .catch(() => ({ detail: "服务暂时无法读取数据" }));
  if (!response.ok)
    throw new Error(body.detail || `请求失败 (${response.status})`);
  return body as T;
};
const providerNames: Record<string, string> = {
  minimax: "MiniMax",
  glm: "GLM",
  kimi: "Kimi",
  deepseek: "DeepSeek",
  volcengine: "火山引擎",
  aliyun: "阿里云百炼",
  openai: "OpenAI API",
  codex: "Codex",
  claude: "Claude",
  cursor: "Cursor",
  opencode: "OpenCode",
  opendesign: "OpenDesign",
  antigravity: "Google Antigravity",
};
const collectionIntervals = [
  { value: 0.5, label: "每 30 秒" },
  { value: 1, label: "每 1 分钟" },
  { value: 2, label: "每 2 分钟" },
  { value: 5, label: "每 5 分钟" },
] as const;
const statusLabel: Record<string, string> = {
  ok: "运行正常",
  pending: "等待采集",
  auth_required: "认证失效",
  rate_limited: "请求受限",
  error: "采集异常",
  disabled: "已禁用",
};
const connectionErrorLabel: Record<string, string> = {
  invalid_credentials: "认证信息无效，请检查认证方式和必填字段",
  auth_required: "认证已失效，请重新配置凭据",
  rate_limited: "渠道请求受限，请稍后再试",
  network_error: "暂时无法连接渠道服务",
  upstream_error: "渠道服务暂时不可用",
  invalid_response: "渠道返回的数据暂时无法识别",
  subscription_unavailable:
    "订阅暂不可用，请检查个人套餐、凭据权限和工作区配置",
};
/** Format an API timestamp for the dashboard's Asia/Shanghai display timezone. */
const formatTime = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        month: "numeric",
        day: "numeric",
        timeZone: "Asia/Shanghai",
      }).format(new Date(value))
    : "暂无记录";
/** Format a numeric reading without inventing values for missing measurements. */
const formatNumber = (v?: number | null) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(v);

/** Keep percentage labels compact without rounding a reading into the next alert band. */
function formatPercent(value: number, mode?: QuotaDisplayMode) {
  const rounded = Math.round(value);
  if (
    mode &&
    progressSeverity(value, mode) !== progressSeverity(rounded, mode)
  ) {
    if (rounded === 0 && value > 0) return "<1%";
    return `${value < rounded ? "<" : ">"}${rounded}%`;
  }
  return `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(value)}%`;
}

/** Format a history sample in the viewer's configured Asia/Shanghai timezone. */
export function formatHistoryTime(timestamp: string, range: string) {
  const date = new Date(timestamp);
  const options: Intl.DateTimeFormatOptions =
    range === "24h"
      ? { hour: "2-digit", minute: "2-digit" }
      : range === "7d"
        ? { month: "numeric", day: "numeric", hour: "2-digit" }
        : { month: "numeric", day: "numeric" };
  return date.toLocaleString("zh-CN", {
    ...options,
    timeZone: "Asia/Shanghai",
  });
}

/** Describe how long remains before a metric's next provider-reported reset. */
export function resetCountdown(resetsAt: string, now = Date.now()) {
  const remaining = new Date(resetsAt).getTime() - now;
  if (!Number.isFinite(remaining)) return "重置时间未知";
  if (remaining <= 0) return "即将重置";
  const minutes = Math.floor(remaining / 60_000);
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const remainder = minutes % 60;
  if (days > 0) return `${days} 天 ${hours} 小时后`;
  if (hours > 0) return `${hours} 小时 ${remainder} 分钟后`;
  return `${Math.max(1, remainder)} 分钟后`;
}

/** Preserve history gaps and add a null sample before quota resets to break the line. */
export function historyRows(
  history: History,
  metricId: string,
  provider?: string,
  displayMode: QuotaDisplayMode = "used",
) {
  const sampledRows = history.points.map((point) => {
    const storedMetric = filterProviderMetrics(
      point.metrics,
      provider ?? "",
    ).find((item) => item.id === metricId);
    const metric = storedMetric
      ? kimiDisplayMetric(storedMetric, provider ?? "")
      : undefined;
    return {
      timestamp: Date.parse(point.timestamp),
      value: point.gap
        ? null
        : historyMetricValue(metric, undefined, displayMode),
      unit:
        metric?.kind === "quota"
          ? quotaReading(metric, displayMode).unit
          : metric?.unit,
      gap: point.gap,
      reset: point.reset,
    };
  });
  // Never draw absolute counts and fallback percentages on the same history line.
  const seriesUnit = [...sampledRows]
    .reverse()
    .find((point) => point.value != null)?.unit;
  return sampledRows
    .map((point) =>
      point.unit === seriesUnit ? point : { ...point, value: null },
    )
    .flatMap((point) =>
      point.reset && point.value != null
        ? [{ ...point, value: null, resetBreak: true }, point]
        : [point],
    );
}

/** Choose the actual observed balance, cost, or quota reading for a history series. */
export function historyMetricValue(
  metric?: Metric,
  provider?: string,
  displayMode: QuotaDisplayMode = "used",
) {
  if (metric && provider === "kimi")
    metric = kimiDisplayMetric(metric, provider);
  if (!metric) return null;
  if (metric.kind === "quota") return quotaReading(metric, displayMode).value;
  if (metric.kind === "balance") return metric.remaining ?? metric.used ?? null;
  return metric.used ?? metric.remaining ?? null;
}

/** Name a history series according to whether it plots remaining, used, or cost. */
export function historySeriesLabel(
  metric?: Metric,
  provider?: string,
  displayMode: QuotaDisplayMode = "used",
) {
  if (!metric) return "额度";
  if (provider === "kimi") metric = kimiDisplayMetric(metric, provider);
  const label = metricDisplayLabel(metric);
  if (metric.kind === "quota") {
    const direction = displayMode === "used" ? "已用" : "剩余";
    const unit = quotaReading(metric, displayMode).unit;
    return `${label} · ${direction}${unit === "%" ? "比例" : ""}`;
  }
  if (metric.kind === "balance") return `${label} · 余额`;
  return `${label} · 本期消费`;
}

/** Format a metric using its own currency or unit, without combining unlike measures. */
export function metricValue(
  value: number | undefined | null,
  metric: Metric,
  mode?: QuotaDisplayMode,
) {
  if (value == null || !Number.isFinite(value)) return "暂无数据";
  if (metric.kind === "balance" || metric.kind === "cost")
    return `${metric.currency === "CNY" ? "¥" : metric.currency === "USD" ? "$" : metric.currency ? `${metric.currency} ` : ""}${formatNumber(value)}`;
  const unit = metricUnitLabel(metric.unit);
  if (unit === "%") return formatPercent(value, mode);
  return `${formatNumber(value)}${unit ? ` ${unit}` : ""}`;
}
/** Return the unbounded usage percentage as reported or derived from quota values. */
export function rawProgressOf(metric: Metric) {
  return usedQuotaPercent(metric);
}

/** Clamp a usage percentage for the visual progress bar while preserving raw readings elsewhere. */
export function progressOf(metric: Metric) {
  const percentage = rawProgressOf(metric);
  return percentage == null ? null : Math.max(0, Math.min(100, percentage));
}

/** Build create or update payloads matching the account API's separate schemas. */
export function buildAccountPayload(
  draft: {
    provider: string;
    alias: string;
    auth_type: string;
    credentials: Record<string, string>;
  },
  editing: boolean,
  order: number,
) {
  const credentials = Object.fromEntries(
    Object.entries(draft.credentials).filter(
      ([, value]) => value.trim() !== "",
    ),
  );
  if (editing) {
    return {
      alias: draft.alias,
      auth_type: draft.auth_type,
      ...(Object.keys(credentials).length ? { credentials } : {}),
    };
  }
  return {
    provider: draft.provider,
    alias: draft.alias,
    auth_type: draft.auth_type,
    credentials,
    enabled: true,
    order,
  };
}
/** Append new accounts after existing sort values, even when values have gaps. */
export function nextAccountOrder(accounts: Account[]): number {
  return Math.min(
    100000,
    Math.max(-1, ...accounts.map((a) => a.order ?? 0)) + 1,
  );
}
/** Convert the supported auth identifiers into human-readable labels. */
function authName(auth: string) {
  return (
    (
      {
        api_key: "API Key",
        cookie: "Cookie",
        oauth: "OAuth",
        jwt: "JWT",
        aksk: "Access Key / Secret Key",
        control_key: "账户凭据（Control Key）",
      } as Record<string, string>
    )[auth] || auth
  );
}

/** Render the public quota overview and route the administrator path to its control panel. */
function App() {
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">(
    () => {
      try {
        const saved = localStorage.getItem("pq-theme");
        return saved === "light" || saved === "dark" ? saved : "system";
      } catch {
        return "system";
      }
    },
  );
  const [dark, setDark] = useState(
    () =>
      themeMode === "dark" ||
      (themeMode === "system" &&
        matchMedia("(prefers-color-scheme: dark)").matches),
  );
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [pageTitle, setPageTitle] = useState(document.title);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedProvider, setSelectedProvider] = useState("all");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [displayMode, setDisplayMode] = useState<QuotaDisplayMode>("used");
  const [refreshSeconds, setRefreshSeconds] = useState(30);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, History>>({});
  const [range, setRange] = useState<Record<string, string>>({});
  const historyRequests = useRef<Record<string, number>>({});
  const [page, setPage] = useState(
    location.pathname.startsWith("/admin") ? "admin" : "home",
  );
  const alerts = useQuotaAlerts();
  const { checkDashboard } = alerts;
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const [data, settings] = await Promise.all([
        api<Dashboard>("/api/public/dashboard"),
        api<PublicSettings>("/api/public/settings"),
      ]);
      setDashboard(data);
      setSelectedProvider((provider) =>
        data.accounts.some((account) => account.provider === provider)
          ? provider
          : "all",
      );
      void checkDashboard(data);
      setPageTitle(settings.page_title);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "暂时无法连接服务");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [checkDashboard]);
  useEffect(() => {
    void refresh();
  }, [page, refresh]);
  useEffect(() => {
    if (page !== "home" || !alerts.enabled) return;
    /** Refresh suspended tabs as soon as they become visible or return from the page cache. */
    const resume = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [page, alerts.enabled, refresh]);
  useEffect(() => {
    const id = setInterval(() => void refresh(), refreshSeconds * 1000);
    return () => clearInterval(id);
  }, [refresh, refreshSeconds]);
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);
  useEffect(() => {
    const media = matchMedia("(max-width: 850px)");
    /** 避免屏幕收窄后被隐藏的搜索条件继续筛选账号。 */
    const clearHiddenSearch = () => {
      if (media.matches) setQuery("");
    };
    clearHiddenSearch();
    media.addEventListener("change", clearHiddenSearch);
    return () => media.removeEventListener("change", clearHiddenSearch);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#101815" : "#f6f8f7");
    try {
      localStorage.setItem("pq-theme", themeMode);
    } catch {
      /* 禁止本地存储时，本次会话仍可切换主题。 */
    }
  }, [dark, themeMode]);
  useEffect(() => {
    if (themeMode === "system") {
      const media = matchMedia("(prefers-color-scheme: dark)");
      const sync = () => setDark(media.matches);
      media.addEventListener("change", sync);
      return () => media.removeEventListener("change", sync);
    }
  }, [themeMode]);
  useEffect(() => {
    const fn = () =>
      setPage(location.pathname.startsWith("/admin") ? "admin" : "home");
    addEventListener("popstate", fn);
    return () => removeEventListener("popstate", fn);
  }, []);
  const navigate = (to: "home" | "admin") => {
    window.history.pushState({}, "", to === "admin" ? "/admin" : "/");
    setPage(to);
  };
  const cycleTheme = () => {
    const next =
      themeMode === "system"
        ? "light"
        : themeMode === "light"
          ? "dark"
          : "system";
    setThemeMode(next);
    setDark(
      next === "dark" ||
        (next === "system" &&
          matchMedia("(prefers-color-scheme: dark)").matches),
    );
  };
  const accounts = dashboard?.accounts || [];
  const availability = new Map(
    accounts.map((account) => {
      const row = dashboard?.list?.find((item) => item.id === account.id);
      return [
        account.id,
        accountIsAvailable(
          account,
          row ? [...row.token, ...row.tools, ...row.balances] : undefined,
        ),
      ];
    }),
  );
  const availableCount = [...availability.values()].filter(Boolean).length;
  const providers = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.provider))),
    [accounts],
  );
  const visible = accounts.filter(
    (a) =>
      (selectedProvider === "all" || a.provider === selectedProvider) &&
      (!query ||
        `${a.alias} ${providerNames[a.provider] || a.provider}`
          .toLowerCase()
          .includes(query.toLowerCase())) &&
      (statusFilter === "all" ||
        availability.get(a.id) === (statusFilter === "available")),
  );
  /** Keep each account's latest requested range when history responses arrive out of order. */
  const loadHistory = async (id: string, period: string) => {
    const requestId = (historyRequests.current[id] ?? 0) + 1;
    historyRequests.current[id] = requestId;
    setRange((previous) => ({ ...previous, [id]: period }));
    try {
      const result = await api<History>(
        `/api/public/accounts/${id}/history?range=${period}`,
      );
      if (historyRequests.current[id] === requestId)
        setHistory((previous) => ({ ...previous, [id]: result }));
    } catch {
      if (historyRequests.current[id] === requestId)
        setHistory((previous) => ({
          ...previous,
          [id]: { account_id: id, range: period, points: [] },
        }));
    }
  };
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <button
            className="brand"
            aria-label="返回用量面板"
            onClick={() => navigate("home")}
          >
            <span className="brand-icon">
              <picture>
                <source
                  srcSet="/assets/favicon.svg"
                  media="(prefers-reduced-motion: reduce)"
                />
                <img
                  src="/assets/brand-gauge.gif"
                  alt=""
                  width="32"
                  height="32"
                />
              </picture>
            </span>
            <span className="brand-word">plan-quotas</span>
            <span className="brand-divider" />
            <span className="brand-caption">Token Plan · 仪表盘</span>
          </button>
          <div className="header-right">
            <span className={`live-indicator${loadError ? " is-error" : ""}`}>
              <i />
              {loadError
                ? "面板连接异常"
                : accountsNeedAttention(dashboard?.accounts)
                  ? "部分账号需关注"
                  : "用量定时采集"}
            </span>
            <button
              className="icon-button theme-toggle"
              aria-label={`切换主题，当前${themeMode === "system" ? "跟随系统" : themeMode === "dark" ? "深色" : "浅色"}`}
              onClick={cycleTheme}
            >
              {themeMode === "system" ? (
                <Monitor size={17} />
              ) : dark ? (
                <Moon size={17} />
              ) : (
                <Sun size={17} />
              )}
            </button>
            <button
              className="header-link"
              aria-label="管理面板"
              onClick={() => navigate("admin")}
            >
              <Shield size={15} /> 管理面板 <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </header>
      {page === "admin" ? (
        <Admin
          onBack={() => navigate("home")}
          onPageTitleChange={setPageTitle}
        />
      ) : (
        <main className="page-wrap">
          <div className="hero-row">
            <h1>订阅状态</h1>
            <QuotaAlertSwitch
              enabled={alerts.enabled}
              pending={alerts.pending}
              hint={alerts.hint}
              onToggle={async () => {
                if (await alerts.toggle()) void refresh();
              }}
            />
          </div>
          <AccountSummary
            total={dashboard ? accounts.length : undefined}
            available={dashboard ? availableCount : undefined}
            loading={loading && !dashboard}
          />
          <section className="accounts-section">
            <div className="section-head">
              <div className="section-title-line">
                <h2>账号清单</h2>
                <span className="count-pill">{visible.length}</span>
              </div>
              <div className="toolbar">
                <label className="search-box">
                  <Search size={15} />
                  <input
                    aria-label="搜索账号"
                    placeholder="搜索账号"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button
                      aria-label="清除搜索内容"
                      onClick={() => setQuery("")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>
                <div className="quota-mode-control">
                  <span id="quota-display-mode-label">显示方式</span>
                  <div
                    className="quota-mode-options"
                    role="radiogroup"
                    aria-labelledby="quota-display-mode-label"
                  >
                    {(["used", "remaining"] as const).map((mode) => (
                      <label
                        key={mode}
                        className={displayMode === mode ? "is-selected" : ""}
                      >
                        <input
                          type="radio"
                          name="quota-display-mode"
                          value={mode}
                          checked={displayMode === mode}
                          onChange={() => setDisplayMode(mode)}
                        />
                        <span>{mode === "used" ? "已用量" : "剩余量"}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <select
                  aria-label="按渠道筛选"
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                >
                  <option value="all">所有渠道</option>
                  {providers.map((p) => (
                    <option key={p} value={p}>
                      {providerNames[p] || p}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="按状态筛选"
                  className={`availability-filter availability-${statusFilter}`}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">所有状态</option>
                  <option value="available">可用</option>
                  <option value="unavailable">不可用</option>
                </select>
              </div>
            </div>
            {loading ? (
              <div className="empty-state">
                <LoaderCircle className="spin" />
                <strong>正在读取用量</strong>
                <span>很快就好</span>
              </div>
            ) : loadError ? (
              <div className="empty-state error-state">
                <AlertCircle />
                <strong>暂时无法连接用量服务</strong>
                <span>{loadError}</span>
                <button
                  className="button secondary btn btn--secondary"
                  onClick={() => {
                    setLoading(true);
                    void refresh();
                  }}
                >
                  <RefreshCw size={14} />
                  重新加载
                </button>
              </div>
            ) : visible.length === 0 ? (
              <div className="empty-state">
                <div className="empty-art">
                  <Gauge size={28} />
                </div>
                <strong>
                  {accounts.length
                    ? "没有符合条件的账号"
                    : "你的用量面板已就绪"}
                </strong>
                <span>
                  {accounts.length
                    ? "试试调整搜索词或筛选条件"
                    : "尚未添加 AI 订阅账号。完成配置后，用量会显示在这里。"}
                </span>
                {!accounts.length && (
                  <button
                    className="button primary btn btn--primary"
                    onClick={() => navigate("admin")}
                  >
                    <Plus size={15} /> 添加第一个账号 <ArrowRight size={15} />
                  </button>
                )}
              </div>
            ) : (
              <div className="account-grid">
                {visible.map((a, i) => (
                  <AccountCard
                    key={a.id}
                    account={a}
                    metrics={
                      dashboard?.list?.find((row) => row.id === a.id)
                        ? [
                            ...(dashboard.list.find((row) => row.id === a.id)
                              ?.token || []),
                            ...(dashboard.list.find((row) => row.id === a.id)
                              ?.tools || []),
                            ...(dashboard.list.find((row) => row.id === a.id)
                              ?.balances || []),
                          ]
                        : undefined
                    }
                    index={i}
                    displayMode={displayMode}
                    expanded={expanded === a.id}
                    onExpand={() => {
                      setExpanded(expanded === a.id ? null : a.id);
                      if (expanded !== a.id) void loadHistory(a.id, "24h");
                    }}
                    history={
                      history[a.id]?.range === (range[a.id] || "24h")
                        ? history[a.id]
                        : undefined
                    }
                    range={range[a.id] || "24h"}
                    onRange={(p) => void loadHistory(a.id, p)}
                  />
                ))}
              </div>
            )}
          </section>
          <footer className="page-footer">
            <span
              className="footer-version"
              aria-label={`项目版本 v${appVersion}`}
            >
              v{appVersion}
            </span>
            <span className="footer-right">
              <span>
                公开只读面板｜页面每{" "}
                <button
                  className="refresh-interval-button"
                  type="button"
                  aria-label={`页面刷新间隔 ${refreshSeconds} 秒，点击切换`}
                  title="点击切换页面刷新间隔"
                  onClick={() =>
                    setRefreshSeconds((seconds) =>
                      seconds >= 180 ? 30 : seconds + 30,
                    )
                  }
                >
                  {refreshSeconds}
                </button>{" "}
                秒刷新
              </span>
            </span>
          </footer>
        </main>
      )}
    </div>
  );
}
/** Render a provider account, its independent metrics, and its sampled usage history. */
export function AccountCard({
  account: a,
  metrics,
  index: _index,
  displayMode,
  expanded,
  onExpand,
  history,
  range,
  onRange,
}: {
  account: Account;
  metrics?: Metric[];
  index: number;
  displayMode: QuotaDisplayMode;
  expanded: boolean;
  onExpand: () => void;
  history?: History;
  range: string;
  onRange: (v: string) => void;
}) {
  const [metricId, setMetricId] = useState("");
  const displayMetrics = filterProviderMetrics(
    metrics || a.data?.metrics || [],
    a.provider,
  );
  const displayHistory = history
    ? {
        ...history,
        points: history.points.map((point) => ({
          ...point,
          metrics: filterProviderMetrics(point.metrics, a.provider),
        })),
      }
    : undefined;
  const metricChoices = Array.from(
    new Map(
      (displayHistory?.points || [])
        .flatMap((point) => point.metrics)
        .map((metric) => [metric.id, metric]),
    ).values(),
  );
  const activeMetricId = metricChoices.some((metric) => metric.id === metricId)
    ? metricId
    : defaultHistoryMetricId(metricChoices, a.provider);
  const planName = a.data?.plan?.trim() || "";
  const collectionStatus =
    a.stale && a.status === "ok" ? "stale" : a.status || "pending";
  const CollectionStatusIcon =
    collectionStatus === "ok"
      ? CheckCircle2
      : ["pending", "disabled", "stale"].includes(collectionStatus)
        ? Clock3
        : collectionStatus === "auth_required"
          ? KeyRound
          : AlertCircle;
  return (
    <article className={`account-card ${a.stale ? "is-stale" : ""}`}>
      <div className="card-top">
        <ProviderIcon provider={a.provider} />
        <div className="account-title">
          <span className="account-alias" title={a.alias}>
            {a.alias}
          </span>
          <div className="account-meta">
            <span
              className="provider-name"
              title={providerNames[a.provider] || a.provider}
            >
              {providerNames[a.provider] || a.provider}
            </span>
            {planName && (
              <span className="account-plan" title={planName}>
                {planName}
              </span>
            )}
          </div>
        </div>
        <span className={`status-tag status-${collectionStatus}`}>
          <CollectionStatusIcon
            className="collection-status-icon"
            size={14}
            aria-hidden="true"
          />
          <span>
            {collectionStatus === "stale"
              ? "数据过期"
              : collectionStatus === "ok"
                ? "采集正常"
                : statusLabel[collectionStatus] || collectionStatus}
          </span>
        </span>
      </div>
      {!a.data && !displayMetrics.length ? (
        <div className="no-usage">
          <span className="no-usage-icon">
            <Activity size={16} />
          </span>
          <div>
            <strong>
              {a.status === "auth_required"
                ? "需要重新认证"
                : a.status === "pending"
                  ? "等待首次采集"
                  : "暂无用量数据"}
            </strong>
            <span>
              {a.error_code
                ? connectionErrorLabel[a.error_code] ||
                  "采集暂时失败，请联系管理员检查"
                : "首次采集完成后，用量信息会显示在这里"}
            </span>
          </div>
        </div>
      ) : (
        <AccountMetrics
          metrics={displayMetrics}
          provider={a.provider}
          displayMode={displayMode}
        />
      )}
      {a.provider === "openai" &&
        !displayMetrics.some((m) => m.id === "openai-credit-balance") && (
          <div className="no-metric">
            赠送额度和余额请在{" "}
            <a
              href="https://platform.openai.com/settings/organization/billing/overview"
              target="_blank"
              rel="noreferrer"
            >
              OpenAI 账单页面
            </a>{" "}
            查看。
          </div>
        )}
      <div className="card-foot">
        <span>
          <Clock3 size={12} />
          {a.stale
            ? a.stale_since
              ? `过期于 ${formatTime(a.stale_since)}`
              : "过期时间未知"
            : a.data?.fetched_at
              ? `更新于 ${formatTime(a.data.fetched_at)}`
              : "尚未采集"}
        </span>
        <button
          onClick={() => {
            if (!expanded) setMetricId("");
            onExpand();
          }}
          aria-expanded={expanded}
          aria-label={expanded ? "收起历史趋势" : "查看历史趋势"}
        >
          <Activity size={14} />
          {expanded ? "收起趋势" : "历史趋势"}
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      </div>
      {expanded && (
        <div className="history-panel">
          <div className="history-head">
            <strong>用量观测</strong>
            {metricChoices.length > 1 && (
              <select
                className="metric-picker"
                aria-label="选择历史指标"
                value={activeMetricId}
                onChange={(event) => setMetricId(event.target.value)}
              >
                {metricChoices.map((metric) => (
                  <option key={metric.id} value={metric.id}>
                    {metricDisplayLabel(kimiDisplayMetric(metric, a.provider))}
                  </option>
                ))}
              </select>
            )}
            <div className="range-tabs">
              {[
                ["24h", "24 小时"],
                ["7d", "7 天"],
                ["30d", "30 天"],
              ].map(([v, l]) => (
                <button
                  className={range === v ? "active" : ""}
                  key={v}
                  onClick={() => onRange(v)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          {displayHistory?.points.some(
            (point) => !point.gap && point.metrics.length,
          ) ? (
            <HistoryChart
              history={displayHistory}
              range={range}
              metricId={activeMetricId}
              provider={a.provider}
              displayMode={displayMode}
            />
          ) : displayHistory?.points.length ? (
            <div className="history-empty">采集完成后会逐步形成趋势</div>
          ) : (
            <div className="history-empty">
              {displayHistory ? "当前范围暂无历史记录" : "正在读取历史记录…"}
            </div>
          )}
          <small>历史记录反映定时采集时的额度变化，不代表精确消费账单。</small>
        </div>
      )}
    </article>
  );
}

/** Tell the dashboard header when any enabled account needs attention. */
function accountsNeedAttention(accounts?: Account[]) {
  return Boolean(
    accounts?.some(
      (account) =>
        account.enabled && (account.status !== "ok" || account.stale),
    ),
  );
}
/** Separate tool calls from subscription and balance metrics without adding absent quotas. */
export function AccountMetrics({
  metrics,
  provider = "",
  displayMode = "used",
}: {
  metrics: Metric[];
  provider?: string;
  displayMode?: QuotaDisplayMode;
}) {
  const displayMetrics = filterProviderMetrics(metrics, provider).map(
    (metric) => kimiDisplayMetric(metric, provider),
  );
  if (provider === "kimi") {
    displayMetrics.sort((left, right) => {
      const cycleOrder = (metric: Metric) =>
        metric.window === "5h" ? 0 : metric.window === "7d" ? 1 : 2;
      return cycleOrder(left) - cycleOrder(right);
    });
  }
  const regular = displayMetrics.filter(
    (metric) => metricGroup(metric) !== "tool",
  );
  let tools = displayMetrics.filter((metric) => metricGroup(metric) === "tool");
  if (provider === "minimax") {
    const sharedSearch = tools.filter((metric) => metric.tool === "web_search");
    let emittedSearch = false;
    tools = tools
      .filter((metric) => {
        if (metric.tool !== "web_search") return true;
        if (emittedSearch) return false;
        emittedSearch = true;
        return true;
      })
      .map((metric) => {
        if (metric.tool !== "web_search") return metric;
        return {
          ...metric,
          window: Array.from(
            new Set(sharedSearch.map((item) => item.window).filter(Boolean)),
          ).join(" / "),
          resets_at: null,
        };
      });
  }
  const toolDetails = tools.filter(
    (metric) =>
      metric.tool !== "web_search" &&
      metric.used != null &&
      metric.limit == null &&
      metric.remaining == null &&
      metric.used_percent == null,
  );
  const toolQuotas = tools.filter((metric) => !toolDetails.includes(metric));
  if (!displayMetrics.length)
    return <div className="no-metric">渠道尚未返回可展示的用量指标</div>;
  return (
    <div className="metric-list">
      {!!regular.length && (
        <div className="metric-grid">
          {regular.map((metric) => (
            <MetricView
              metric={metric}
              key={metric.id}
              displayMode={displayMode}
            />
          ))}
        </div>
      )}
      {!!tools.length && (
        <section className="tool-quotas" aria-label="工具调用额度">
          {!!toolQuotas.length && (
            <div className="metric-grid">
              {toolQuotas.map((metric) => (
                <MetricView
                  metric={metric}
                  key={metric.id}
                  displayMode={displayMode}
                />
              ))}
            </div>
          )}
          {!!toolDetails.length && (
            <details className="tool-breakdown">
              <summary>
                调用明细 <span>{toolDetails.length} 项</span>
                <ChevronDown size={14} />
              </summary>
              <p>
                {displayMode === "used"
                  ? "以下为各工具已用次数，渠道未提供单项上限。"
                  : "渠道未提供单项上限，无法计算各工具的剩余次数。"}
              </p>
              <dl>
                {toolDetails.map((metric) => (
                  <div key={metric.id}>
                    <dt>{metricDisplayLabel(metric)}</dt>
                    <dd>{metricReading(metric, displayMode).value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

/** Choose a truthful primary reading; percentage-only quotas never become invented call counts. */
export function metricReading(
  metric: Metric,
  displayMode: QuotaDisplayMode = "used",
) {
  if (metric.kind === "balance")
    return {
      label: "可用余额",
      value: metricValue(metric.remaining ?? metric.used, metric),
    };
  if (metric.kind === "cost")
    return { label: "本期消费", value: metricValue(metric.used, metric) };
  if (metric.id.startsWith("openai-grant-")) {
    const percent = quotaProgress(metric, displayMode);
    return {
      label: displayMode === "used" ? "已用量" : "剩余量",
      value: percent == null ? "暂无数据" : formatPercent(percent, displayMode),
    };
  }
  const reading = quotaReading(metric, displayMode);
  return {
    label: reading.label,
    value: metricValue(
      reading.value,
      { ...metric, unit: reading.unit },
      displayMode,
    ),
  };
}

/** Render a compact quota row; retain actual amounts and expose precise reset times on the countdown. */
export function MetricView({
  metric: m,
  displayMode = "used",
}: {
  metric: Metric;
  displayMode?: QuotaDisplayMode;
}) {
  const displayedPercent = quotaProgress(m, displayMode);
  const percent =
    displayedPercent == null
      ? null
      : Math.max(0, Math.min(100, displayedPercent));
  const reportedPercent = rawProgressOf(m);
  const sharedSearch = m.tool === "web_search" && m.quota_scope === "shared";
  const reading = metricReading(m, sharedSearch ? "used" : displayMode);
  const alternateMode = displayMode === "used" ? "remaining" : "used";
  const alternateReading = metricReading(m, alternateMode);
  const direction = displayMode === "used" ? "已用" : "剩余";
  const displayLabel = metricDisplayLabel(m);
  const windowLabel =
    sharedSearch && m.window?.includes(" / ")
      ? m.window.split(" / ").map(metricWindowLabel).join(" / ")
      : metricWindowLabel(m.window);
  const duplicateWindow = Boolean(
    windowLabel &&
    displayLabel.replaceAll(" ", "").includes(windowLabel.replaceAll(" ", "")),
  );
  const isQuota = m.kind === "quota";
  const sharedUnavailable =
    m.quota_scope === "shared" && m.availability === "unavailable";
  const glmSharedSearch =
    m.tool === "web_search" && m.quota_scope === "shared" && m.used != null;
  const severity =
    displayedPercent == null
      ? 0
      : progressSeverity(displayedPercent, displayMode);
  const warningMark =
    displayMode === "used" ? 100 - warningRemaining : warningRemaining;
  const severeMark =
    displayMode === "used" ? 100 - severeRemaining : severeRemaining;
  const tone =
    severity >= 2 ? "critical" : severity === 1 ? "warning" : "normal";
  const hasReset = Boolean(
    m.resets_at && Number.isFinite(Date.parse(m.resets_at)),
  );
  const expiration = m.id.startsWith("openai-grant-");
  const countdown = hasReset ? resetCountdown(m.resets_at!) : "";
  const resetLabel = hasReset
    ? countdown.endsWith("后")
      ? `${countdown}${expiration ? "到期" : "重置"}`
      : countdown
    : "重置时间暂无数据";
  const readingCaption = reading.label.startsWith("剩余")
    ? "剩余"
    : reading.label.startsWith("已用")
      ? "已用"
      : reading.label;
  const warning =
    (reportedPercent != null && reportedPercent > 100) ||
    (displayedPercent != null &&
      displayMode === "remaining" &&
      displayedPercent < 0)
      ? "已超额度"
      : severity === 3
        ? "额度用尽"
        : severity === 2
          ? "余量紧张"
          : "余量偏低";
  return (
    <div
      className={`metric-block${reading.value === "暂无数据" ? " quota-unknown" : ""}`}
      data-tone={tone}
    >
      <div className="metric-main">
        <div className="metric-label-row">
          <h3 className="metric-label">{displayLabel}</h3>
          {windowLabel && !duplicateWindow && (
            <span className="window-label">{windowLabel}</span>
          )}
        </div>
        <div
          className="metric-reading"
          aria-label={`${reading.label} ${reading.value}`}
        >
          {reading.value !== "暂无数据" && (
            <span className="reading-caption">{readingCaption}</span>
          )}
          <strong className="metric-value">{reading.value}</strong>
        </div>
      </div>
      {isQuota && !glmSharedSearch && percent != null && (
        <div
          className="progress-track"
          role="progressbar"
          aria-label={`${displayLabel}${direction}比例`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${direction} ${formatPercent(displayedPercent!, displayMode)}`}
        >
          <span className="progress-fill" style={{ width: `${percent}%` }} />
          <span
            aria-hidden="true"
            className="progress-mark warning-mark"
            style={{ left: `${warningMark}%` }}
          />
          <span
            aria-hidden="true"
            className="progress-mark severe-mark"
            style={{ left: `${severeMark}%` }}
          />
        </div>
      )}
      <div className="metric-secondary">
        <div className="metric-meta">
          {glmSharedSearch ? (
            <span>共享 MCP 额度 · 未提供独立上限</span>
          ) : sharedUnavailable ? (
            <span>{m.note || "共享套餐额度，独立用量暂无数据"}</span>
          ) : (
            <span>
              {isQuota
                ? `${alternateMode === "used" ? "已用" : "剩余"} ${alternateReading.value}`
                : m.kind === "balance"
                  ? "账户余额"
                  : m.kind === "cost"
                    ? "本周期消费"
                    : "已用暂无数据"}
            </span>
          )}
          {!glmSharedSearch &&
            !sharedUnavailable &&
            isQuota &&
            m.limit != null &&
            m.unit !== "%" && <span>{`总额 ${metricValue(m.limit, m)}`}</span>}
          {m.currency && !(expiration && m.currency === "USD") && (
            <span>
              {m.currency === "CNY"
                ? "人民币"
                : m.currency === "USD"
                  ? "美元"
                  : m.currency}
            </span>
          )}
          {severity > 0 && <span className="quota-warning">{warning}</span>}
        </div>
        {isQuota && (!sharedSearch || hasReset) && (
          <div className="metric-reset">
            <Clock3 size={11} aria-hidden="true" />
            {hasReset ? (
              <time
                dateTime={m.resets_at!}
                title={`${expiration ? "到期" : "重置"}时间：${formatTime(m.resets_at)}（北京时间）`}
                aria-label={`${expiration ? "到期" : "重置"}时间：${formatTime(m.resets_at)}，${resetLabel}`}
              >
                {resetLabel}
              </time>
            ) : (
              <span>{resetLabel}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
/** Plot one selected metric while preserving missing samples and reset breaks. */
function HistoryChart({
  history: h,
  range,
  metricId,
  provider,
  displayMode,
}: {
  history: History;
  range: string;
  metricId: string;
  provider: string;
  displayMode: QuotaDisplayMode;
}) {
  const storedSelectedMetric = h.points
    .flatMap((point) => point.metrics)
    .reverse()
    .find((metric) => metric.id === metricId);
  const selectedMetric = storedSelectedMetric
    ? kimiDisplayMetric(storedSelectedMetric, provider)
    : undefined;
  const rows = historyRows(h, metricId, provider, displayMode);
  const seriesUnit =
    [...rows].reverse().find((point) => point.value != null)?.unit ??
    selectedMetric?.unit;
  const resetPoints = rows.filter(
    (point) => point.reset && point.value != null,
  );
  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height={144}>
        <AreaChart
          data={rows}
          margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
        >
          <defs>
            <linearGradient
              id={`fill-${h.account_id}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop
                offset="0%"
                stopColor="var(--chart-color)"
                stopOpacity={0.22}
              />
              <stop
                offset="100%"
                stopColor="var(--chart-color)"
                stopOpacity={0.01}
              />
            </linearGradient>
          </defs>
          <CartesianGrid
            vertical={false}
            stroke="var(--line)"
            strokeDasharray="3 4"
          />
          <XAxis
            dataKey="timestamp"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(timestamp: number) =>
              formatHistoryTime(new Date(timestamp).toISOString(), range)
            }
            tick={{ fill: "var(--muted)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            minTickGap={28}
          />
          <Tooltip
            formatter={(value) =>
              selectedMetric
                ? metricValue(Number(value), {
                    ...selectedMetric,
                    unit: seriesUnit,
                  })
                : value
            }
            contentStyle={{
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              fontSize: 12,
            }}
            labelStyle={{ color: "var(--ink)" }}
            labelFormatter={(timestamp) =>
              formatHistoryTime(
                new Date(Number(timestamp)).toISOString(),
                range,
              )
            }
          />
          {resetPoints.map((point, index) => (
            <ReferenceDot
              key={`${point.timestamp}-${index}`}
              x={point.timestamp}
              y={point.value!}
              r={3.5}
              fill="var(--amber)"
              stroke="var(--surface)"
              strokeWidth={1.5}
            />
          ))}
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="value"
            name={historySeriesLabel(selectedMetric, provider, displayMode)}
            stroke="var(--chart-color)"
            fill={`url(#fill-${h.account_id})`}
            strokeWidth={2}
            connectNulls={false}
            dot={{ r: 2, fill: "var(--chart-color)", strokeWidth: 0 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Handle administrator authentication, provider credentials, collection settings, and MCP access. */
function Admin({
  onBack,
  onPageTitleChange,
}: {
  onBack: () => void;
  onPageTitleChange: (title: string) => void;
}) {
  const [csrf, setCsrf] = useState("");
  const [logged, setLogged] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [defaultPassword, setDefaultPassword] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [refreshingAccounts, setRefreshingAccounts] = useState<
    Record<string, boolean>
  >({});
  const [savingVisibility, setSavingVisibility] = useState<
    Record<string, boolean>
  >({});
  const activeRefreshes = useRef(new Set<string>());
  const [providers, setProviders] = useState<Provider[]>([]);
  const [interval, setIntervalValue] = useState(1);
  const [pendingSearch, setPendingSearch] = useState<Record<string, boolean>>(
    {},
  );
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [modal, setModal] = useState(false);
  const modalRef = useRef<HTMLDialogElement>(null);
  // 原生模态对话框负责焦点圈定和背景隔离，关闭后回到触发按钮。
  useEffect(() => {
    if (!modal || !modalRef.current) return;
    const dialog = modalRef.current;
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      opener?.focus({ preventScroll: true });
    };
  }, [modal]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [step, setStep] = useState(1);
  const [providerId, setProviderId] = useState("");
  const [alias, setAlias] = useState("");
  const [authType, setAuthType] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<
    "idle" | "testing" | "ok" | "error"
  >("idle");
  const [testError, setTestError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const adminApi = async <T,>(path: string, method = "GET", body?: unknown) =>
    api<T>(path, {
      method,
      headers: csrf ? { "X-CSRF-Token": csrf } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const loadAdmin = useCallback(async (tokenCsrf?: string) => {
    try {
      const session = await api<{
        csrf_token: string;
        default_password: boolean;
      }>("/api/admin/session");
      setCsrf(tokenCsrf || session.csrf_token);
      setDefaultPassword(session.default_password);
      setLogged(true);
      const [a, p, s] = await Promise.all([
        api<Account[]>("/api/admin/accounts"),
        api<Provider[]>("/api/public/providers"),
        api<AdminSettings>("/api/admin/settings"),
      ]);
      setAccounts(a);
      setProviders(p);
      setIntervalValue(s.interval_minutes);
      setTitleDraft(s.page_title);
    } catch {
      setLogged(false);
    }
  }, []);
  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);
  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    try {
      const r = await api<{ csrf_token: string; default_password: boolean }>(
        "/api/admin/login",
        { method: "POST", body: JSON.stringify({ password }) },
      );
      setCsrf(r.csrf_token);
      setDefaultPassword(r.default_password);
      setPassword("");
      await loadAdmin(r.csrf_token);
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : "登录失败");
    }
  };
  const logout = async () => {
    await adminApi("/api/admin/logout", "POST").catch(() => {});
    setLogged(false);
    setCsrf("");
  };
  const provider = providers.find((p) => p.id === providerId);
  const authTypes = provider?.auth_types || [];
  const fields = provider?.fields?.[authType] || [];
  const openNew = () => {
    setEditing(null);
    setStep(1);
    setProviderId("");
    setAlias("");
    setAuthType("");
    setCredentials({});
    setTestResult("idle");
    setModal(true);
  };
  const openEdit = (a: Account) => {
    setEditing(a);
    setStep(2);
    setProviderId(a.provider);
    setAlias(a.alias);
    setAuthType(a.auth_type || "");
    setCredentials({});
    setTestResult("idle");
    setModal(true);
  };
  const save = async () => {
    setBusy(true);
    try {
      const payload = buildAccountPayload(
        { provider: providerId, alias, auth_type: authType, credentials },
        Boolean(editing),
        nextAccountOrder(accounts),
      );
      if (editing)
        await adminApi(`/api/admin/accounts/${editing.id}`, "PATCH", payload);
      else await adminApi("/api/admin/accounts", "POST", payload);
      setModal(false);
      setNotice("账号配置已保存");
      await loadAdmin(csrf);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setTestResult("testing");
    setTestError("");
    try {
      const suppliedCredentials = Object.fromEntries(
        Object.entries(credentials).filter(([, value]) => value.trim() !== ""),
      );
      await adminApi("/api/admin/test", "POST", {
        provider: providerId,
        auth_type: authType,
        ...(Object.keys(suppliedCredentials).length
          ? { credentials: suppliedCredentials }
          : {}),
        ...(editing ? { account_id: editing.id } : {}),
      });
      setTestResult("ok");
    } catch (error) {
      setTestResult("error");
      const code = error instanceof Error ? error.message : "";
      setTestError(
        connectionErrorLabel[code] || "连接测试失败，请检查认证信息后重试",
      );
    }
  };
  /** Spin only the clicked account while collecting; reject repeat clicks and report actual status. */
  const refreshAccount = async (account: Account) => {
    if (activeRefreshes.current.has(account.id)) return;
    activeRefreshes.current.add(account.id);
    setRefreshingAccounts((previous) => ({ ...previous, [account.id]: true }));
    const started = performance.now();
    try {
      const result = await adminApi<{ status: string }>(
        `/api/admin/accounts/${account.id}/refresh`,
        "POST",
        {},
      );
      const messages: Record<string, string> = {
        ok: "刷新请求已完成",
        auth_required: "刷新失败：认证已失效，请更新账号凭据",
        rate_limited: "刷新受限，请稍后重试",
        error: "渠道采集失败，请检查账号配置或稍后重试",
        disabled: "账号已禁用，启用后可刷新",
      };
      setNotice(messages[result.status] || "刷新请求已完成");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "刷新失败，请稍后重试",
      );
    } finally {
      // Keep one visible turn even when a local request completes almost immediately.
      const remaining = 700 - (performance.now() - started);
      if (remaining > 0)
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
      activeRefreshes.current.delete(account.id);
      setRefreshingAccounts((previous) => {
        const next = { ...previous };
        delete next[account.id];
        return next;
      });
    }
  };

  const toggle = async (a: Account) => {
    try {
      await adminApi(`/api/admin/accounts/${a.id}`, "PATCH", {
        enabled: !a.enabled,
      });
      await loadAdmin(csrf);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "更新失败");
    }
  };
  /** Save dashboard visibility independently of the account's collection settings. */
  const toggleAccountVisibility = async (account: Account) => {
    const visible = account.visible === false;
    setSavingVisibility((old) => ({ ...old, [account.id]: true }));
    try {
      await adminApi(`/api/admin/accounts/${account.id}`, "PATCH", { visible });
      setAccounts((old) =>
        old.map((row) => (row.id === account.id ? { ...row, visible } : row)),
      );
      setNotice(visible ? "已在用量面板显示该账号" : "已将该账号设为不可见");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "更新可见性失败");
    } finally {
      setSavingVisibility((old) => ({ ...old, [account.id]: false }));
    }
  };
  const reorder = async (a: Account, delta: number) => {
    const sorted = [...accounts].sort(
      (x, y) => (x.order || 0) - (y.order || 0),
    );
    const ix = sorted.findIndex((x) => x.id === a.id),
      j = ix + delta;
    if (j < 0 || j >= sorted.length) return;
    [sorted[ix], sorted[j]] = [sorted[j], sorted[ix]];
    try {
      await Promise.all(
        sorted.map((x, i) =>
          adminApi(`/api/admin/accounts/${x.id}`, "PATCH", { order: i }),
        ),
      );
      await loadAdmin(csrf);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "排序失败");
    }
  };
  const remove = async (a: Account) => {
    if (!confirm(`确定删除「${a.alias}」？对应凭据、缓存和历史记录也会删除。`))
      return;
    try {
      await adminApi(`/api/admin/accounts/${a.id}`, "DELETE");
      await loadAdmin(csrf);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "删除失败");
    }
  };
  const saveSettings = async () => {
    try {
      await adminApi("/api/admin/settings", "PATCH", {
        interval_minutes: interval,
      });
      setNotice("采集周期已更新");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "设置保存失败");
    }
  };
  /** Persist the browser title and apply the server's normalized value immediately. */
  const savePageTitle = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingTitle) return;
    setSavingTitle(true);
    try {
      const saved = await adminApi<AdminSettings>(
        "/api/admin/settings",
        "PATCH",
        { page_title: titleDraft },
      );
      setTitleDraft(saved.page_title);
      onPageTitleChange(saved.page_title);
      setNotice("页面标题已保存");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "页面标题保存失败");
    } finally {
      setSavingTitle(false);
    }
  };
  /** 在弹窗首尾显式循环 Tab，避免浏览器把焦点移到页面之外的工具栏。 */
  const trapDialogFocus = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        !dialog.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  if (!logged)
    return (
      <main className="admin-login-wrap">
        <button className="back-link" onClick={onBack}>
          <ArrowLeft size={15} />
          返回用量面板
        </button>
        <form className="login-card" onSubmit={login}>
          <div className="login-emblem">
            <Shield size={22} />
          </div>
          <span className="eyebrow">管理员入口</span>
          <h1>欢迎回来。</h1>
          <p>登录后管理渠道账号、采集与 MCP 访问。</p>
          <label className="field-label">
            管理员密码
            <input
              autoFocus
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入管理密码"
            />
          </label>
          {loginError && (
            <div className="inline-error">
              <AlertCircle size={14} />
              {loginError}
            </div>
          )}
          <button className="button primary btn btn--primary login-submit">
            登录管理面板 <ArrowRight size={15} />
          </button>
          <span className="login-foot">
            <KeyRound size={13} />
            密码由部署环境中的 ADMIN_PASSWORD 设置
          </span>
        </form>
      </main>
    );
  return (
    <main className="admin-wrap">
      <div className="admin-top">
        <button className="back-link" onClick={onBack}>
          <ArrowLeft size={15} />
          用量面板
        </button>
        <div className="admin-top-right">
          <span className="admin-session">
            <span />
            管理员会话有效
          </span>
          <button className="logout-button" onClick={logout}>
            <LogOut size={14} />
            退出
          </button>
        </div>
      </div>
      <div className="admin-heading">
        <div>
          <h1>管理面板</h1>
          <p>管理订阅接入、采集节奏与远程 MCP。</p>
        </div>
        <button className="button primary btn btn--primary" onClick={openNew}>
          <Plus size={16} />
          添加渠道账号
        </button>
      </div>
      {defaultPassword && (
        <div className="security-notice">
          <Shield size={17} />
          <span>
            <strong>正在使用默认管理密码</strong>
            <small>请在部署配置中设置 ADMIN_PASSWORD，避免未授权访问。</small>
          </span>
        </div>
      )}
      <section className="admin-panel">
        <div className="panel-title">
          <div>
            <h2>渠道账号</h2>
            <p>启用的账号会定期采集用量数据</p>
          </div>
          <span className="count-pill">{accounts.length} 个</span>
        </div>
        {accounts.length === 0 ? (
          <div className="admin-empty">
            <div className="empty-art">
              <Command size={24} />
            </div>
            <strong>还没有接入渠道</strong>
            <span>添加第一个账号，开始汇总你的订阅用量。</span>
            <button
              className="button secondary btn btn--secondary"
              onClick={openNew}
            >
              <Plus size={14} />
              添加账号
            </button>
          </div>
        ) : (
          <div className="admin-account-list">
            {[...accounts]
              .sort((a, b) => (a.order || 0) - (b.order || 0))
              .map((a, i) => (
                <div
                  className={`admin-account-row ${!a.enabled ? "disabled-row" : ""}`}
                  key={a.id}
                >
                  <ProviderIcon provider={a.provider} />
                  <div className="admin-account-info">
                    <strong>{a.alias}</strong>
                    <span>
                      {providerNames[a.provider] || a.provider}
                      <i /> {authName(a.auth_type || "")}
                      <i />{" "}
                      <span
                        className={
                          a.credential_configured
                            ? "credential-on"
                            : "credential-off"
                        }
                      >
                        {a.credential_configured
                          ? "凭据已配置 · ••••••"
                          : "凭据待配置"}
                      </span>
                      {a.visible === false && (
                        <>
                          <i />
                          <span>不可见</span>
                        </>
                      )}
                    </span>
                  </div>
                  <span
                    className={`status-tag ${a.enabled ? "status-ok" : "status-disabled"}`}
                  >
                    <i />
                    {a.enabled ? "已启用" : "已禁用"}
                  </span>
                  <div className="row-actions">
                    <button
                      title="上移"
                      aria-label="上移账号"
                      disabled={i === 0}
                      onClick={() => void reorder(a, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      title="下移"
                      aria-label="下移账号"
                      disabled={i === accounts.length - 1}
                      onClick={() => void reorder(a, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      title={
                        refreshingAccounts[a.id] ? "正在刷新…" : "刷新用量"
                      }
                      aria-label="刷新账号用量"
                      aria-busy={!!refreshingAccounts[a.id]}
                      disabled={!!refreshingAccounts[a.id]}
                      onClick={() => void refreshAccount(a)}
                    >
                      <RefreshCw
                        size={14}
                        className={
                          refreshingAccounts[a.id]
                            ? "spin account-refresh-spin"
                            : undefined
                        }
                      />
                    </button>
                    <button
                      title="编辑"
                      aria-label={`编辑${a.alias}`}
                      onClick={() => openEdit(a)}
                    >
                      <Settings2 size={14} />
                    </button>
                    <button
                      type="button"
                      title={
                        a.visible === false
                          ? "在用量面板显示"
                          : "在用量面板隐藏"
                      }
                      aria-label={`在用量面板显示${a.alias}`}
                      aria-pressed={a.visible !== false}
                      disabled={savingVisibility[a.id]}
                      onClick={() => void toggleAccountVisibility(a)}
                    >
                      {a.visible === false ? (
                        <EyeOff size={14} />
                      ) : (
                        <Eye size={14} />
                      )}
                    </button>
                    <button
                      title={a.enabled ? "禁用" : "启用"}
                      aria-label={`${a.enabled ? "禁用" : "启用"}${a.alias}`}
                      onClick={() => void toggle(a)}
                    >
                      {a.enabled ? (
                        <span className="pause-symbol">Ⅱ</span>
                      ) : (
                        <Check size={15} />
                      )}
                    </button>
                    <button
                      title="删除"
                      aria-label={`删除${a.alias}`}
                      className="danger-action"
                      onClick={() => void remove(a)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
      <section className="admin-panel settings-panel">
        <div className="panel-title">
          <div>
            <h2>页面设置</h2>
            <p>自定义浏览器标签页中显示的标题</p>
          </div>
          <Settings2 size={18} className="panel-icon" />
        </div>
        <form className="page-title-form" onSubmit={savePageTitle}>
          <label className="field-label">
            页面标题
            <input
              type="text"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              maxLength={120}
              disabled={savingTitle}
              placeholder="留空恢复默认标题"
              aria-describedby="page-title-hint"
            />
            <small id="page-title-hint">
              留空恢复默认标题，最多 120 个字符。
            </small>
          </label>
          <button
            type="submit"
            className="button secondary btn btn--secondary small"
            disabled={savingTitle}
          >
            {savingTitle && <LoaderCircle size={13} className="spin" />}
            {savingTitle ? "保存中…" : "保存标题"}
          </button>
        </form>
      </section>
      <section className="admin-panel settings-panel">
        <div className="panel-title">
          <div>
            <h2>数据采集</h2>
            <p>服务端按所选周期查询渠道；页面每 30 秒读取结果</p>
          </div>
          <Clock3 size={18} className="panel-icon" />
        </div>
        <div className="setting-row">
          <div>
            <strong>自动采集周期</strong>
            <span>每个已启用账号独立采集，较短周期可能触发渠道限流</span>
          </div>
          <div className="setting-control">
            <select
              value={interval}
              onChange={(e) => setIntervalValue(Number(e.target.value))}
            >
              {!collectionIntervals.some(
                (option) => option.value === interval,
              ) && (
                <option value={interval} disabled>
                  旧设置：每 {interval} 分钟，请选择新周期
                </option>
              )}
              {collectionIntervals.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              className="button secondary btn btn--secondary small"
              onClick={() => void saveSettings()}
            >
              保存
            </button>
          </div>
        </div>
      </section>
      <InfoAccessPanel csrf={csrf} onNotice={setNotice} />
      <section
        className="admin-panel settings-panel"
        aria-labelledby="search-heading"
      >
        <div className="panel-title">
          <div>
            <h2 id="search-heading">联网搜索</h2>
            <p>选择参与搜索的账号，勾选后立即生效</p>
          </div>
          <Search size={18} className="panel-icon" />
        </div>
        <div className="mcp-search-list">
          <p className="info-access-hint">
            以下按实际尝试顺序排列；在账号列表调整排序，成功即停止。
          </p>
          {accounts
            .filter(
              (account) =>
                account.search_supported && account.credential_configured,
            )
            .map((account, index) => (
              <label className="search-account-row" key={account.id}>
                <span>
                  <strong>
                    {index + 1}. {account.alias}
                  </strong>
                  <small>
                    {providerNames[account.provider] || account.provider}{" "}
                    {!account.enabled
                      ? "（已禁用，不参与搜索）"
                      : account.search_enabled
                        ? "（参与搜索）"
                        : "（搜索未开启）"}
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(account.search_enabled)}
                  disabled={Boolean(pendingSearch[account.id])}
                  aria-label={`${account.alias} 联网搜索`}
                  onChange={async (event) => {
                    const enabled = event.target.checked;
                    setPendingSearch((old) => ({ ...old, [account.id]: true }));
                    try {
                      await adminApi(
                        `/api/admin/accounts/${account.id}`,
                        "PATCH",
                        { search_enabled: enabled },
                      );
                      setAccounts((old) =>
                        old.map((row) =>
                          row.id === account.id
                            ? { ...row, search_enabled: enabled }
                            : row,
                        ),
                      );
                      setNotice(
                        `${account.alias} 联网搜索已${enabled ? "启用" : "关闭"}`,
                      );
                    } catch (error) {
                      setNotice(
                        error instanceof Error
                          ? error.message
                          : "搜索开关更新失败",
                      );
                    } finally {
                      setPendingSearch((old) => ({
                        ...old,
                        [account.id]: false,
                      }));
                    }
                  }}
                />
              </label>
            ))}
          {!accounts.some(
            (account) =>
              account.search_supported && account.credential_configured,
          ) && (
            <p className="info-access-hint">
              暂无可选账号，请先配置支持联网搜索的 GLM 或 MiniMax API Key 账号。
            </p>
          )}
        </div>
      </section>
      <footer className="admin-footer">
        仪表盘 <span>·</span> 本地管理空间
      </footer>
      {modal && (
        <dialog
          ref={modalRef}
          className="modal-backdrop"
          aria-labelledby="config-dialog-title"
          onKeyDown={trapDialogFocus}
          onCancel={(event) => {
            event.preventDefault();
            setModal(false);
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal(false);
          }}
        >
          <div className="config-modal">
            <div className="modal-top">
              <div>
                <span className="eyebrow">
                  {editing ? "编辑接入" : "新增接入"} · STEP {step} OF 2
                </span>
                <h2 id="config-dialog-title">
                  {step === 1 ? "选择服务渠道" : "填写账号信息"}
                </h2>
              </div>
              <button
                className="icon-button"
                aria-label="关闭账号配置对话框"
                onClick={() => setModal(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="step-progress">
              <i className={step >= 1 ? "on" : ""} />
              <i className={step >= 2 ? "on" : ""} />
            </div>
            {step === 1 ? (
              <>
                <div className="provider-select-grid">
                  {providers.length ? (
                    providers.map((p) => (
                      <button
                        key={p.id}
                        autoFocus={providerId === p.id}
                        className={`provider-choice ${providerId === p.id ? "selected" : ""}`}
                        onClick={() => {
                          setProviderId(p.id);
                          setAlias(
                            (current) =>
                              current || (p.id === "glm" ? "GLM" : ""),
                          );
                          setAuthType("");
                        }}
                      >
                        <ProviderIcon provider={p.id} />
                        <span>{providerNames[p.id] || p.name}</span>
                        {providerId === p.id && <CheckCircle2 size={15} />}
                      </button>
                    ))
                  ) : (
                    <div className="no-provider">服务列表加载中…</div>
                  )}
                </div>
                <div className="modal-actions">
                  <button
                    className="button secondary btn btn--secondary"
                    onClick={() => setModal(false)}
                  >
                    取消
                  </button>
                  <button
                    className="button primary btn btn--primary"
                    disabled={!providerId}
                    onClick={() => setStep(2)}
                  >
                    继续 <ArrowRight size={14} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="form-scroll">
                  <label className="field-label">
                    账号别名
                    <input
                      autoFocus
                      value={alias}
                      onChange={(e) => setAlias(e.target.value)}
                      placeholder="例如：个人主账号"
                      maxLength={80}
                    />
                  </label>
                  <label className="field-label">
                    认证方式
                    <select
                      value={authType}
                      disabled={testResult === "testing"}
                      onChange={(e) => {
                        setAuthType(e.target.value);
                        setCredentials({});
                        setTestResult("idle");
                      }}
                    >
                      <option value="">选择认证方式</option>
                      {authTypes.map((t) => (
                        <option key={t} value={t}>
                          {authName(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {editing && authType && (
                    <p className="provider-help">
                      不修改凭据时全部留空；更新认证时，请重新填写全部必填项。
                    </p>
                  )}
                  {authType &&
                    fields.map((field) => (
                      <label className="field-label" key={field.key}>
                        {field.label}
                        {field.required && <i className="required-mark">*</i>}
                        {field.secret && (
                          <span className="secret-hint">
                            加密保存，不会回显
                          </span>
                        )}
                        <input
                          type={field.secret ? "password" : "text"}
                          value={credentials[field.key] || ""}
                          disabled={testResult === "testing"}
                          onChange={(e) => {
                            setCredentials({
                              ...credentials,
                              [field.key]: e.target.value,
                            });
                            setTestResult("idle");
                            setTestError("");
                          }}
                          placeholder={
                            editing &&
                            field.secret &&
                            editing.credential_configured
                              ? "已配置（不修改凭据时留空）"
                              : field.placeholder || `输入${field.label}`
                          }
                        />
                      </label>
                    ))}
                  {provider?.help && (
                    <div className="provider-help">
                      <CircleHelp size={14} />
                      {provider.help}
                      {provider.docs_url && (
                        <a
                          href={provider.docs_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          认证说明 <ArrowRight size={12} />
                        </a>
                      )}
                    </div>
                  )}
                  {testResult !== "idle" && (
                    <div className={`test-result ${testResult}`}>
                      <span>
                        {testResult === "testing" ? (
                          <LoaderCircle className="spin" size={15} />
                        ) : testResult === "ok" ? (
                          <CheckCircle2 size={15} />
                        ) : (
                          <AlertCircle size={15} />
                        )}
                      </span>
                      {testResult === "testing"
                        ? "正在测试连接…"
                        : testResult === "ok"
                          ? "连接成功，已读取到渠道数据"
                          : testError}
                    </div>
                  )}
                </div>
                <div className="modal-actions modal-actions-split">
                  <button
                    className="button secondary btn btn--secondary"
                    onClick={() => setStep(1)}
                  >
                    <ArrowLeft size={14} />
                    上一步
                  </button>
                  <div>
                    <button
                      className="button secondary btn btn--secondary test-button"
                      disabled={!authType || testResult === "testing"}
                      onClick={() => void test()}
                    >
                      <RefreshCw size={14} />
                      测试连接
                    </button>
                    <button
                      className="button primary btn btn--primary"
                      disabled={!alias.trim() || !authType || busy}
                      onClick={() => void save()}
                    >
                      {busy ? (
                        <LoaderCircle className="spin" size={15} />
                      ) : (
                        <Check size={15} />
                      )}
                      保存配置
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </dialog>
      )}
      {notice && (
        <div className="toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} aria-hidden="true" />
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      )}
    </main>
  );
}

export default App;
