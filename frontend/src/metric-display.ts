import type { Metric } from "./types";

/** 识别 OpenAI 的额度包行，它们的额度彼此独立而非相加。 */
function isGrantRow(metric: Metric): boolean {
  return metric.id.startsWith("openai-grant-");
}
/** 识别供应商只声明"共享套餐额度"的联网搜索行，它没有独立用量可展示。 */
function isSharedSearchRow(metric: Metric): boolean {
  return metric.id.startsWith("minimax-web-search-");
}
/** 隐藏过期 OpenAI 额度包、旧版 GLM 工具明细和 MiniMax 共享套餐的联网搜索说明。 */
export function filterProviderMetrics(
  metrics: Metric[],
  provider: string,
): Metric[] {
  if (provider === "glm")
    return metrics.filter((metric) => !metric.id.startsWith("glm-mcp-"));
  if (provider === "minimax")
    return metrics.filter((metric) => !isSharedSearchRow(metric));
  if (provider === "openai") {
    const now = Date.now();
    return metrics.filter((metric) => {
      if (!isGrantRow(metric) || !metric.resets_at) return true;
      const expiresAt = Date.parse(metric.resets_at);
      return !Number.isFinite(expiresAt) || expiresAt > now;
    });
  }
  return metrics;
}

/** 取额度包的起始时间，旧快照缺少 starts_at 时回退到标签中的“YYYY-MM-DD 起”。 */
function grantStartedAt(metric: Metric): number | null {
  const explicit = metric.starts_at ? Date.parse(metric.starts_at) : NaN;
  if (Number.isFinite(explicit)) return explicit;
  const fromLabel = metric.label.match(/（(\d{4}-\d{2}-\d{2})\s*起）/);
  const parsed = fromLabel ? Date.parse(fromLabel[1]) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}
/** 额度包各自独立且卡片上重复占位，只保留最近开始的一个额度包。 */
export function keepLastGrant(metrics: Metric[]): Metric[] {
  const grants = metrics.filter(isGrantRow);
  if (grants.length < 2) return metrics;
  // 上游按新到旧返回额度包，列表末尾反而是最旧的一个，因此按起始时间判断。
  let latest = grants[0];
  let latestStarted = grantStartedAt(latest);
  for (const grant of grants.slice(1)) {
    const started = grantStartedAt(grant);
    if (started == null) continue;
    if (latestStarted == null || started > latestStarted) {
      latest = grant;
      latestStarted = started;
    }
  }
  return metrics.filter(
    (metric) => !isGrantRow(metric) || metric.id === latest.id,
  );
}

/** Normalize provider window spelling for comparison without altering stored data. */
function normalizedWindow(window?: string | null): string {
  return (window ?? "")
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

/** Identify only quota windows with a confirmed five-hour duration. */
export function isShortWindow(window?: string | null): boolean {
  const key = normalizedWindow(window).replace(/\s/g, "");
  return [
    "5h",
    "5hour",
    "5hours",
    "300m",
    "300min",
    "300mins",
    "300minute",
    "300minutes",
    "18000s",
    "18000sec",
    "18000seconds",
    "18000秒",
    "5小时",
    "300分钟",
  ].includes(key);
}

/** Identify weekly cycles using provider-reported week or seven-day aliases. */
export function isLongWindow(window?: string | null): boolean {
  const key = normalizedWindow(window).replace(/\s/g, "");
  return [
    "week",
    "weeks",
    "weekly",
    "7d",
    "7day",
    "7days",
    "7天",
    "1w",
    "1week",
    "1周",
    "168hour",
    "168hours",
    "10080m",
    "10080minute",
    "10080minutes",
    "10080分钟",
    "604800s",
    "604800seconds",
    "周",
    "每周",
  ].includes(key);
}

/** Recognize a calendar-month allowance without treating a fixed 30 days as a month. */
function isMonthlyWindow(window?: string | null): boolean {
  const key = normalizedWindow(window).replace(/\s/g, "");
  return ["month", "monthly", "每月", "月", "1mo", "1month", "1个月"].includes(
    key,
  );
}

/** Parse a Kimi window in either its current duration format or a legacy label. */
function kimiWindowKind(metric: Metric): "short" | "long" | "month" | null {
  const key = normalizedWindow(metric.window).replace(/\s/g, "");
  if (isShortWindow(metric.window) || key === "300timeunitminute")
    return "short";
  if (
    isLongWindow(metric.window) ||
    key === "10080timeunitminute" ||
    (metric.id === "coding" && key === "套餐周期")
  )
    return "long";
  if (isMonthlyWindow(metric.window)) return "month";
  return null;
}

/** Present Kimi's provider quota counters as percentages while preserving stored values. */
export function kimiDisplayMetric(metric: Metric, provider: string): Metric {
  if (provider !== "kimi" || metric.kind !== "quota") return metric;
  const cycle = kimiWindowKind(metric);
  if (!cycle) return metric;

  let usedPercent = metric.used_percent ?? null;
  if (
    usedPercent == null &&
    metric.used != null &&
    metric.limit != null &&
    metric.limit > 0
  )
    usedPercent = (metric.used / metric.limit) * 100;
  if (
    usedPercent == null &&
    metric.remaining != null &&
    metric.limit != null &&
    metric.limit > 0
  )
    usedPercent = ((metric.limit - metric.remaining) / metric.limit) * 100;

  return {
    ...metric,
    label:
      cycle === "short" ? "短周期" : cycle === "long" ? "长周期" : "月周期",
    window: cycle === "short" ? "5h" : cycle === "long" ? "7d" : "month",
    unit: "%",
    used: usedPercent,
    limit: usedPercent == null ? null : 100,
    remaining: null,
    used_percent: usedPercent,
  };
}

/** Prefer a confirmed short model window in history, falling back to an actual available metric. */
export function defaultHistoryMetricId(
  metrics: Metric[],
  provider: string,
): string {
  const short = metrics.find((metric) => {
    const display = kimiDisplayMetric(metric, provider);
    return metricGroup(display) === "periodic" && isShortWindow(display.window);
  });
  return (short ?? metrics[0])?.id ?? "";
}

/** Keep known model-specific quota names distinct while translating their cadence. */
function modelSpecificLabel(label: string): string | null {
  const model = label.match(/\b(Sonnet|Opus|Gemini|DeepSeek)\b/i)?.[1];
  if (!model) return null;
  const normalizedModel: Record<string, string> = {
    sonnet: "Sonnet",
    opus: "Opus",
    gemini: "Gemini",
    deepseek: "DeepSeek",
  };
  const modelName = normalizedModel[model.toLocaleLowerCase("en-US")];
  if (/(?:\b7\s*days?\b|7\s*天|\bweekly\b|\bweek\b)/i.test(label))
    return `${modelName} 长周期`;
  if (/\b(5\s*h(?:ours?)?|300\s*(?:m|minutes?))\b/i.test(label))
    return `${modelName} 短周期`;
  const remainder = label.replace(new RegExp(model, "i"), "").trim();
  if (!remainder) return modelName;
  if (/^(quota|usage|limit)$/i.test(remainder)) return `${modelName} 额度`;
  const localizedRemainder = remainder
    .replace(/\bquota\b/gi, "额度")
    .replace(/\busage\b/gi, "用量")
    .replace(/\blimit\b/gi, "限额");
  return `${modelName} ${localizedRemainder}`;
}

/** Translate metric names using their provider-reported windows for consistent Chinese labels. */
export function metricDisplayLabel(metric: Metric): string {
  const source = metric.label.trim();
  if (metricGroup(metric) === "tool") {
    const toolKey = source
      .toLocaleLowerCase("en-US")
      .replace(/[._-]+/g, " ")
      .trim();
    const toolLabels: Record<string, string> = {
      mcp: "MCP 调用次数",
      "mcp calls": "MCP 调用次数",
      "mcp requests": "MCP 调用次数",
      "web search": "联网搜索次数",
      "web searches": "联网搜索次数",
      "web reader": "网页读取次数",
      "image generation": "图像生成次数",
      "image generations": "图像生成次数",
      "image analysis": "图像分析次数",
    };
    if (toolLabels[toolKey]) return toolLabels[toolKey];
    return source
      .replace(/\bweb\b/gi, "网页")
      .replace(/\bsearch(es)?\b/gi, "搜索")
      .replace(/\breader\b/gi, "读取")
      .replace(/\bimage(s)?\b/gi, "图像")
      .replace(/\bgeneration(s)?\b/gi, "生成")
      .replace(/\banalysis\b/gi, "分析")
      .replace(/\bcalls?\b/gi, "调用次数")
      .replace(/\brequests?\b/gi, "调用次数");
  }

  const modelLabel = modelSpecificLabel(source);
  if (modelLabel) return modelLabel;
  if (metric.kind === "quota" && isShortWindow(metric.window)) return "短周期";
  if (metric.kind === "quota" && isLongWindow(metric.window)) return "长周期";

  const genericQuota =
    /^(?:glm\s+)?(?:coding\s+plan|quota|额度|套餐(?:额度)?)$/i.test(source);
  if (genericQuota && isMonthlyWindow(metric.window)) return "月周期";

  const key = source
    .toLocaleLowerCase("en-US")
    .replace(/[._-]+/g, " ")
    .trim();
  const known: Record<string, string> = {
    "coding plan": "套餐额度",
    "glm coding plan": "套餐额度",
    quota: "套餐额度",
    周额度: "长周期",
    "weekly quota": "长周期",
    长周期: "长周期",
    短周期: "短周期",
    "session quota": "会话额度",
    "5 小时": "短周期",
    "7 天": "长周期",
    每周: "长周期",
    每月: "月周期",
    月度额度: "月周期",
    "cursor models": "Cursor 模型额度",
    "other models": "其他模型额度",
    主要额度: "主要额度",
    次要额度: "次要额度",
    速率限制: "调用额度",
    usage: "用量",
    "model quota": "模型额度",
    overall: "总用量",
  };
  if (known[key]) return known[key];

  return source
    .replace(/\bCoding\s+Plan\b/gi, "套餐")
    .replace(/\busage\b/gi, "用量")
    .replace(/\bquota\b/gi, "额度")
    .replace(/\brequests?\b/gi, "调用次数")
    .replace(/\bsearch(es)?\b/gi, "搜索")
    .replace(/\bweb\b/gi, "网页")
    .replace(/\breader\b/gi, "读取")
    .replace(/\bimages?\b/gi, "图像")
    .replace(/\brate\s+limit\b/gi, "调用额度")
    .replace(/\bother\b/gi, "其他")
    .replace(/\btotal\b/gi, "总")
    .replace(/\bmodels?\b/gi, "模型")
    .replace(/\bauto\b/gi, "自动")
    .replace(/\bpercent(age)?\b/gi, "比例")
    .replace(/\bspend(ing)?\b/gi, "消费")
    .replace(/\bplan\b/gi, "套餐")
    .replace(/\bapi\b/gi, "API")
    .replace(/\bgpt\b/gi, "GPT");
}

/** Translate common provider cadence aliases and durations without guessing unknown periods. */
export function metricWindowLabel(window?: string | null): string {
  if (!window) return "";
  const source = window.trim();
  const key = normalizedWindow(source);
  const modelWeek = source.match(/^(Sonnet|Opus)\s+7\s*天$/i);
  if (modelWeek) return "week";
  if (key === "session") return "会话";
  if (isShortWindow(source)) return "5h";
  if (isLongWindow(source)) return "week";
  if (isMonthlyWindow(source)) return "month";
  if (/^(daily|day)$/i.test(key)) return "每日";
  if (/^(yearly|annual|annually|year)$/i.test(key)) return "每年";
  if (/^(billing cycle|账单周期)$/i.test(key)) return "账单周期";
  if (/^(payg|pay as you go)$/i.test(key)) return "按量付费";
  if (/^(primary window|主要额度)$/i.test(key)) return "主要额度";
  if (/^(secondary window|次要额度)$/i.test(key)) return "次要额度";
  if (/^(model quota|模型额度)$/i.test(key)) return "模型额度";
  if (/^(套餐周期|速率窗口|账单月)$/i.test(source)) return source;
  if (/^quota\s*\d*$/i.test(key)) return "其他周期";

  const compact = key
    .replace(/\s/g, "")
    .match(
      /^(\d+(?:\.\d+)?)(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?|mo|months?)$/i,
    );
  if (compact) {
    const amount = compact[1];
    const unit = compact[2].toLocaleLowerCase("en-US");
    if (/^(s|sec|secs|seconds?)$/.test(unit)) return `${amount} 秒`;
    if (/^(m|min|mins|minutes?)$/.test(unit)) return `${amount} 分钟`;
    if (/^(h|hr|hrs|hours?)$/.test(unit)) return `${amount} 小时`;
    if (/^(d|days?)$/.test(unit)) return `${amount} 天`;
    if (/^(w|weeks?)$/.test(unit)) return `${amount} 周`;
    return `${amount} 个月`;
  }

  if (/^[\u3400-\u9fff\p{P}\p{N}\s·%]+$/u.test(source)) return source;
  if (/^(sonnet|opus|gemini|deepseek)\b/i.test(source)) return source;
  return "自定义周期";
}

/** Map provider units to Chinese while preserving percentages and currency codes. */
export function metricUnitLabel(unit?: string | null): string {
  if (!unit) return "";
  const key = unit.trim().toLocaleLowerCase("en-US");
  const known: Record<string, string> = {
    "%": "%",
    次: "次",
    次数: "次",
    request: "次",
    requests: "次",
    calls: "次",
    call: "次",
    tokens: "令牌",
    token: "令牌",
    quota: "额度",
    cny: "CNY",
    usd: "USD",
    rmb: "CNY",
    images: "张",
    image: "张",
  };
  return known[key] ?? (/^[\u3400-\u9fff%]+$/u.test(unit) ? unit : "单位未知");
}

/** Group actual tool-call quotas without treating generic request counters as MCP usage. */
export function metricGroup(
  metric: Metric,
): "periodic" | "tool" | "balance" | "other" {
  if (metric.kind === "balance" || metric.kind === "cost") return "balance";
  const text = `${metric.id} ${metric.label}`.toLocaleLowerCase("en-US");
  const hasProviderToolId =
    /(?:^|[^a-z0-9])(?:mcp|time_limit|web_reader|zread|search_prime|image_generation)(?:$|[^a-z0-9])/.test(
      text,
    );
  const hasChineseToolLabel =
    /MCP|联网搜索|网页(?:阅读|读取)|仓库检索|图像(?:生成|分析)|搜索次数/i.test(
      text,
    );
  if (hasProviderToolId || hasChineseToolLabel) return "tool";
  if (metric.kind === "quota") return "periodic";
  return "other";
}
