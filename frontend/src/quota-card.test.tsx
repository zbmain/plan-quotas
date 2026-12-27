import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AccountCard,
  AccountMetrics,
  historyRows,
  MetricView,
  metricReading,
} from "./App";
import type { Account, History, Metric } from "./types";

const quota: Metric = {
  id: "weekly",
  label: "周额度",
  kind: "quota",
  unit: "%",
  window: "week",
};

describe("quota cards", () => {
  it("keeps a disabled account visible and labels it 已禁用", () => {
    const html = renderToStaticMarkup(
      <AccountCard
        account={{
          id: "disabled-account",
          provider: "glm",
          alias: "禁用测试",
          enabled: false,
          status: "disabled",
        }}
        index={0}
        displayMode="used"
        expanded={false}
        onExpand={() => undefined}
        range="24h"
        onRange={() => undefined}
      />,
    );
    expect(html).toContain("禁用测试");
    expect(html).toContain("已禁用");
    expect(html).not.toContain("已暂停");
  });
  it("shows OpenAI grant usage as a percentage without a duplicate currency label", () => {
    const metric: Metric = {
      id: "openai-grant-example",
      label: "额度包",
      kind: "quota",
      unit: "USD",
      currency: "USD",
      used: 0.0012567,
      limit: 72,
      remaining: 71.9987433,
      used_percent: 0.0017454,
    };
    const html = renderToStaticMarkup(<MetricView metric={metric} />);
    expect(html).toContain('class="metric-value">0%');
    expect(html).toContain("剩余 100%");
    expect(html).toContain("总额 72 USD");
    expect(html).not.toContain("美元");
    expect(metricReading({ ...metric, used: 0, used_percent: 0 }).value).toBe(
      "0%",
    );
    expect(metricReading({ ...metric, used: 18, used_percent: 25 }).value).toBe(
      "25%",
    );
    const remaining = renderToStaticMarkup(
      <MetricView metric={metric} displayMode="remaining" />,
    );
    expect(remaining).toContain('class="metric-value">100%');
    expect(remaining).toContain("已用 0%");
    expect(remaining).toContain("总额 72 USD");
    expect(
      metricReading(
        {
          ...metric,
          used: null,
          used_percent: null,
          remaining: null,
          limit: null,
        },
        "remaining",
      ).value,
    ).toBe("暂无数据");
  });
  it("hides expired OpenAI grants from cards and history choices", () => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const metrics: Metric[] = [
      {
        id: "openai-grant-expired",
        label: "已过期额度包",
        kind: "quota",
        resets_at: new Date(now - hour).toISOString(),
      },
      {
        id: "openai-grant-active",
        label: "额度包（2026-11-30 起）",
        kind: "quota",
        resets_at: new Date(now + hour).toISOString(),
      },
      {
        id: "openai-grant-undated",
        label: "额度包（2026-11-08 起）",
        kind: "quota",
        resets_at: null,
      },
      {
        id: "openai-credit-balance",
        label: "API 可用额度",
        kind: "balance",
        currency: "USD",
        remaining: 3,
      },
    ];
    const history: History = {
      account_id: "openai-account",
      range: "24h",
      points: [
        {
          timestamp: new Date(now - 2 * hour).toISOString(),
          gap: false,
          reset: false,
          metrics,
        },
      ],
    };
    const html = renderToStaticMarkup(
      <AccountCard
        account={{
          id: history.account_id,
          provider: "openai",
          alias: "OpenAI",
          enabled: false,
          status: "disabled",
          data: { metrics },
        }}
        metrics={metrics}
        index={0}
        displayMode="used"
        expanded
        onExpand={() => undefined}
        history={history}
        range={history.range}
        onRange={() => undefined}
      />,
    );
    expect(html).toContain("选择历史指标");
    expect(html).toContain("额度包（2026-11-30 起）");
    expect(html).not.toContain("额度包（2026-11-08 起）");
    expect(html).toContain("API 可用额度");
    expect(html).not.toContain("已过期额度包");
  });
  it("shows only the most recently started OpenAI grant on the card", () => {
    const metrics: Metric[] = [
      {
        id: "openai-grant-newer",
        label: "额度包（2026-11-30 起）",
        kind: "quota",
        unit: "USD",
        currency: "USD",
        used: 100,
        limit: 100,
        remaining: 0,
        used_percent: 100,
        resets_at: "2026-12-30T08:06:18Z",
      },
      {
        id: "openai-grant-older",
        label: "额度包（2026-11-08 起）",
        kind: "quota",
        unit: "USD",
        currency: "USD",
        used: 72,
        limit: 72,
        remaining: 0,
        used_percent: 100,
        resets_at: null,
      },
    ];
    // 两种顺序都应选中最近开始的那个额度包，而不是列表末尾。
    for (const ordered of [metrics, [...metrics].reverse()])
      for (const withStarts of [false, true]) {
        const input = ordered.map((metric) =>
          withStarts
            ? {
                ...metric,
                starts_at: metric.label.includes("11-30")
                  ? "2026-11-30T00:00:00Z"
                  : "2026-11-08T00:00:00Z",
              }
            : metric,
        );
        const html = renderToStaticMarkup(
          <AccountMetrics metrics={input} provider="openai" />,
        );
        expect(html).toContain("额度包（2026-11-30 起）");
        expect(html).not.toContain("额度包（2026-11-08 起）");
      }
  });
  it.each([
    "minimax",
    "glm",
    "kimi",
    "deepseek",
    "volcengine",
    "aliyun",
    "openai",
    "codex",
    "claude",
    "cursor",
    "opencode",
    "opendesign",
    "antigravity",
  ])("renders integer percentage and preserves counts for %s", (provider) => {
    const metrics: Metric[] = [
      {
        id: "quota",
        label: "百分比额度",
        kind: "quota",
        unit: "%",
        used: 12.6,
        remaining: 87.4,
        limit: 100,
        used_percent: 12.6,
      },
      {
        id: "calls",
        label: "次数额度",
        kind: "quota",
        unit: "次",
        used: 12,
        remaining: 988,
        limit: 1000,
      },
    ];
    const used = renderToStaticMarkup(
      <AccountMetrics
        metrics={metrics}
        provider={provider}
        displayMode="used"
      />,
    );
    const remaining = renderToStaticMarkup(
      <AccountMetrics
        metrics={metrics}
        provider={provider}
        displayMode="remaining"
      />,
    );
    expect(used).toContain('class="metric-value">13%');
    expect(remaining).toContain('class="metric-value">87%');
    expect(used).toContain('class="metric-value">12 次');
    expect(remaining).toContain('class="metric-value">988 次');
  });
  it.each([
    ["minimax", "5h"],
    ["glm", "300m"],
    ["kimi", "300 TIME_UNIT_MINUTE"],
    ["opendesign", "18000s"],
    ["codex", "5h"],
    ["claude", "5 小时"],
    ["opencode", "5h"],
  ])(
    "defaults %s history to its short cycle even when other metrics come first",
    (provider, window) => {
      const metrics: Metric[] = [
        { ...quota, used: 40 },
        {
          id: "mcp-pool",
          label: "MCP 调用次数",
          kind: "quota",
          unit: "次",
          window: "5h",
          used: 4,
        },
        {
          id: "short",
          label: "套餐额度",
          kind: "quota",
          unit: "%",
          window,
          used: 12,
        },
      ];
      const html = renderToStaticMarkup(
        <AccountCard
          account={{
            id: "history-account",
            provider,
            alias: "测试账号",
            enabled: true,
            data: { metrics },
          }}
          index={0}
          displayMode="used"
          expanded
          onExpand={() => undefined}
          history={{
            account_id: "history-account",
            range: "24h",
            points: [
              {
                timestamp: "2026-11-07T00:00:00Z",
                gap: false,
                reset: false,
                metrics,
              },
            ],
          }}
          range="24h"
          onRange={() => undefined}
        />,
      );
      expect(html).toContain(
        '<option value="short" selected="">短周期</option>',
      );
      expect(html).not.toContain('<option value="weekly" selected="">');
      expect(html).not.toContain('<option value="mcp-pool" selected="">');
      expect(html).toContain('<button class="active">24 小时</button>');
    },
  );

  it("keeps actual balance history available when a channel has no short cycle", () => {
    const metrics: Metric[] = [
      {
        id: "balance",
        label: "总余额",
        kind: "balance",
        currency: "CNY",
        remaining: 12,
      },
      {
        id: "gift",
        label: "赠送余额",
        kind: "balance",
        currency: "CNY",
        remaining: 0,
      },
    ];
    const html = renderToStaticMarkup(
      <AccountCard
        account={{
          id: "balance-account",
          provider: "deepseek",
          alias: "余额账号",
          enabled: true,
          data: { metrics },
        }}
        index={0}
        displayMode="used"
        expanded
        onExpand={() => undefined}
        history={{
          account_id: "balance-account",
          range: "24h",
          points: [
            {
              timestamp: "2026-11-07T00:00:00Z",
              gap: false,
              reset: false,
              metrics,
            },
          ],
        }}
        range="24h"
        onRange={() => undefined}
      />,
    );
    expect(html).toContain(
      '<option value="balance" selected="">总余额</option>',
    );
    expect(html).toContain('<button class="active">24 小时</button>');
    expect(html).not.toContain("短周期");
  });

  it("keeps small OpenDesign percentages in percentage units in both display modes", () => {
    const metric: Metric = {
      id: "od-small-use",
      label: "短周期",
      kind: "quota",
      unit: "%",
      window: "5h",
      used: 0.625,
      limit: 100,
      remaining: 99.375,
      used_percent: 0.625,
    };
    expect(metricReading(metric, "used").value).toBe("1%");
    expect(metricReading(metric, "remaining").value).toBe("99%");
  });

  it("renders OpenDesign plan windows in both modes and keeps a zero USD wallet separate", () => {
    const metrics: Metric[] = [
      {
        id: "od-short",
        label: "短周期",
        window: "5h",
        used: 25,
        remaining: 75,
      },
      {
        id: "od-week",
        label: "长周期",
        window: "week",
        used: 2,
        remaining: 98,
      },
    ].map((metric) => ({
      ...metric,
      kind: "quota" as const,
      unit: "%",
      limit: 100,
      used_percent: metric.used,
      resets_at: null,
    }));
    const wallet: Metric = {
      id: "opendesign-wallet",
      label: "钱包余额",
      kind: "balance",
      unit: "USD",
      currency: "USD",
      remaining: 0,
    };
    for (const mode of ["used", "remaining"] as const) {
      const html = renderToStaticMarkup(
        <AccountCard
          account={{
            id: "opendesign-sample",
            provider: "opendesign",
            alias: "设计账号",
            enabled: true,
            status: "ok",
            data: { plan: "OpenDesign Go", metrics: [...metrics, wallet] },
          }}
          index={0}
          displayMode={mode}
          expanded={false}
          onExpand={() => undefined}
          range="24h"
          onRange={() => undefined}
        />,
      );
      for (const text of [
        "OpenDesign",
        "设计账号",
        'data-provider="opendesign"',
        "短周期",
        ">5h<",
        "长周期",
        ">week<",
        "钱包余额",
      ]) {
        expect(html).toContain(text);
      }
      expect(html).toMatch(/<img[^>]+src="[^"]*opendesign[^"]*"/);
      expect(html).not.toContain(">OD<");
      expect(html).toContain(
        `aria-valuetext="${mode === "used" ? "已用 25%" : "剩余 75%"}"`,
      );
      expect(html).not.toContain("额度用尽");
      expect(html).not.toContain("联网搜索");
      expect(html).not.toContain("MCP 调用");
      expect(html).not.toContain("Tokens");
      expect(html).toContain('title="OpenDesign Go">OpenDesign Go</span>');
    }
    expect(metricReading(wallet, "used")).toEqual(
      metricReading(wallet, "remaining"),
    );
    const weeklyOnly = renderToStaticMarkup(
      <AccountMetrics metrics={[metrics[1], wallet]} provider="opendesign" />,
    );
    expect(weeklyOnly).toContain(">week<");
    expect(weeklyOnly).not.toContain("5h");
  });

  it("keeps OpenDesign unknown percentages and fixed 30-day periods distinct from month", () => {
    const metric: Metric = {
      id: "od-other",
      label: "周期额度",
      kind: "quota",
      unit: "%",
      window: "30d",
      used: null,
      remaining: null,
      used_percent: null,
      resets_at: null,
    };
    for (const mode of ["used", "remaining"] as const) {
      const html = renderToStaticMarkup(
        <AccountMetrics
          metrics={[metric]}
          provider="opendesign"
          displayMode={mode}
        />,
      );
      expect(html).toContain("暂无数据");
      expect(html).toContain("30 天");
      expect(html).not.toContain("month");
      expect(html).not.toContain('class="metric-value">0%');
    }
  });

  it("shows only the GLM aggregate MCP pool in both modes", () => {
    const metrics: Metric[] = [
      {
        id: "glm-0",
        label: "MCP 调用次数",
        kind: "quota",
        unit: "次",
        used: 40,
        limit: 100,
        remaining: 60,
      },
      {
        id: "glm-mcp-search-prime",
        label: "联网搜索调用次数",
        kind: "quota",
        unit: "次",
        used: 4,
        quota_scope: "shared",
        tool: "web_search",
        availability: "available",
      },
      {
        id: "glm-mcp-web-reader",
        label: "网页阅读调用次数",
        kind: "quota",
        unit: "次",
        used: 7,
      },
    ];
    for (const displayMode of ["used", "remaining"] as const) {
      const html = renderToStaticMarkup(
        <AccountMetrics
          metrics={metrics}
          provider="glm"
          displayMode={displayMode}
        />,
      );
      expect(html).toContain("MCP 调用次数");
      expect(html).toContain(displayMode === "used" ? "40 次" : "60 次");
      expect(html).not.toContain("联网搜索");
      expect(html).not.toContain("网页读取");
      expect(html).not.toContain("调用明细");
    }
    const otherProvider = renderToStaticMarkup(
      <AccountMetrics metrics={metrics.slice(1, 2)} provider="minimax" />,
    );
    expect(otherProvider).toContain("联网搜索调用次数");
    expect(otherProvider).toContain("4 次");
  });

  it("hides GLM legacy detail metrics in history choices and plotted rows", () => {
    const history: History = {
      account_id: "glm-account",
      range: "24h",
      points: [
        {
          timestamp: "2026-10-31T12:00:00Z",
          gap: false,
          reset: false,
          metrics: [
            {
              id: "glm-0",
              label: "MCP 调用次数",
              kind: "quota",
              used: 40,
              unit: "次",
            },
            {
              id: "glm-mcp-search-prime",
              label: "联网搜索调用次数",
              kind: "quota",
              used: 4,
              unit: "次",
            },
          ],
        },
      ],
    };
    expect(
      history.points[0].metrics.filter((metric) => metric.id === "glm-0"),
    ).toHaveLength(1);
    expect(
      historyRows(history, "glm-mcp-search-prime", "glm")[0].value,
    ).toBeNull();
    expect(
      historyRows(history, "glm-mcp-search-prime", "minimax")[0].value,
    ).toBe(4);
    const html = renderToStaticMarkup(
      <AccountCard
        account={{
          id: "glm-account",
          provider: "glm",
          alias: "用户自定义别名",
          enabled: true,
          status: "ok",
          data: { metrics: history.points[0].metrics },
        }}
        index={0}
        displayMode="used"
        expanded
        onExpand={() => undefined}
        history={history}
        range="24h"
        onRange={() => undefined}
      />,
    );
    expect(html).toContain("用户自定义别名");
    expect(html).not.toContain("联网搜索调用次数");
    expect(html).not.toContain("选择历史指标");
  });
  it("hides the MiniMax shared search row because it has no independent allowance", () => {
    const metrics: Metric[] = ["5h", "week"].map((window) => ({
      id: `minimax-web-search-${window}`,
      label: "联网搜索",
      kind: "quota",
      unit: "次",
      window,
      quota_scope: "shared",
      tool: "web_search",
      shared_quota_ids: [`${window}-quota`],
      availability: "unavailable",
      note: "共享套餐额度，独立用量暂无数据",
    }));
    for (const displayMode of ["used", "remaining"] as const) {
      const html = renderToStaticMarkup(
        <AccountMetrics
          metrics={metrics}
          provider="minimax"
          displayMode={displayMode}
        />,
      );
      expect(html).not.toContain("联网搜索");
      expect(html).not.toContain("共享套餐额度，独立用量暂无数据");
      expect(html).not.toContain("剩余 0 次");
    }
  });

  it("shows all OpenCode windows and switches quotas without changing wallet balance", () => {
    const metrics: Metric[] = [
      { id: "opencode-rolling", label: "短周期", window: "5h", used: 0.5 },
      { id: "opencode-weekly", label: "长周期", window: "week", used: 25 },
      { id: "opencode-monthly", label: "月周期", window: "month", used: 90 },
    ].map((metric) => ({
      ...metric,
      kind: "quota" as const,
      unit: "%",
      limit: 100,
      remaining: 100 - metric.used,
      used_percent: metric.used,
    }));
    const balance: Metric = {
      id: "opencode-balance",
      label: "账户余额",
      kind: "balance",
      unit: "USD",
      currency: "USD",
      remaining: 27.5,
    };
    metrics.push(balance);
    const used = renderToStaticMarkup(
      <AccountMetrics metrics={metrics} provider="opencode" />,
    );
    const remaining = renderToStaticMarkup(
      <AccountMetrics
        metrics={metrics}
        provider="opencode"
        displayMode="remaining"
      />,
    );
    for (const label of ["短周期", "长周期", "月周期", "账户余额"]) {
      expect(used).toContain(label);
    }
    for (const window of ["5h", "week", "month"]) {
      expect(used).toContain(`>${window}<`);
    }
    expect(used).toContain('class="metric-value">1%');
    expect(remaining).toContain('class="metric-value">100%');
    expect(used).toContain('aria-valuetext="已用 1%"');
    expect(remaining).toContain('aria-valuetext="剩余 100%"');
    expect(metricReading(balance, "used")).toEqual(
      metricReading(balance, "remaining"),
    );
  });

  /** Show provided plan names beside aliases and leave missing plan metadata empty. */
  it("keeps provider validation records out of public account cards", () => {
    const accounts: Account[] = [
      {
        id: "glm-account",
        provider: "glm",
        alias: "智谱账号",
        enabled: true,
        status: "ok",
        verification: "not_tested",
        data: {
          plan: "GLM Coding Plan",
          fetched_at: "2026-10-26T15:00:00Z",
          metrics: [{ ...quota, used: 25 }],
        },
      },
      {
        id: "deepseek-account",
        provider: "deepseek",
        alias: "DeepSeek 余额",
        enabled: true,
        status: "ok",
        verification: "not_tested",
        data: {
          plan: null,
          fetched_at: "2026-10-26T15:00:00Z",
          metrics: [
            {
              id: "balance",
              label: "总余额",
              kind: "balance",
              remaining: 12.5,
              currency: "CNY",
            },
          ],
        },
      },
      {
        id: "minimax-account",
        provider: "minimax",
        alias: "MiniMax 账号",
        enabled: true,
        status: "ok",
        verification: "verified",
        data: {
          plan: "MiniMax Coding Plan",
          fetched_at: "2026-10-26T15:00:00Z",
          metrics: [{ ...quota, used: 25 }],
        },
      },
      {
        id: "opendesign-account",
        provider: "opendesign",
        alias: "OpenDesign Go",
        enabled: true,
        status: "ok",
        data: {
          plan: "OpenDesign Go",
          metrics: [{ ...quota, used: 25 }],
        },
      },
    ];
    const cards = accounts.map((account, index) =>
      renderToStaticMarkup(
        <AccountCard
          account={account}
          index={index}
          displayMode="used"
          expanded={false}
          onExpand={() => undefined}
          range="24h"
          onRange={() => undefined}
        />,
      ),
    );
    for (const [index, card] of cards.entries()) {
      expect(card).toContain("采集正常");
      expect(card).not.toMatch(/尚未实测|接入已实测|订阅计划/);
      expect(card).not.toContain('class="plan-line"');
      expect(card.indexOf(`title="${accounts[index].alias}"`)).toBeLessThan(
        card.indexOf('class="provider-name"'),
      );
    }
    expect(cards[0]).toContain(
      'title="GLM Coding Plan">GLM Coding Plan</span>',
    );
    expect(cards[1]).toContain("总余额");
    expect(cards[1]).not.toContain('class="account-plan"');
    expect(cards[2]).toContain("MiniMax Coding Plan");
    expect(cards[3].match(/>OpenDesign Go<\/span>/g)).toHaveLength(2);
  });

  it("renders legacy windows with unified cycle badges without changing stored values", () => {
    const html = renderToStaticMarkup(
      <MetricView metric={{ ...quota, remaining: 75, used: 25, limit: 100 }} />,
    );
    expect(html).toContain("长周期");
    expect(html).toContain(">week<");
    expect(html).toContain("75%");
    expect(quota.window).toBe("week");
  });

  it("shows Kimi's real five-hour and seven-day used percentages in that order", () => {
    const metrics: Metric[] = [
      {
        id: "coding",
        label: "Coding Plan",
        kind: "quota",
        unit: "quota",
        used: 2,
        limit: 100,
        remaining: 98,
        used_percent: 2,
        window: "套餐周期",
      },
      {
        id: "limit_0",
        label: "速率限制",
        kind: "quota",
        unit: "quota",
        used: 12,
        limit: 100,
        remaining: 88,
        used_percent: 12,
        window: "300 TIME_UNIT_MINUTE",
      },
    ];
    const html = renderToStaticMarkup(
      <AccountMetrics metrics={metrics} provider="kimi" />,
    );
    expect(html.indexOf("短周期")).toBeLessThan(html.indexOf("长周期"));
    expect(html).toContain(">5h<");
    expect(html).toContain(">week<");
    expect(html).not.toContain("5 小时用量");
    expect(html).not.toContain("7 天用量");
    expect(html).toContain("12%");
    expect(html).toContain("2%");
    expect(html).toContain('class="metric-value">12%');
    expect(html).toContain('class="metric-value">2%');
    const remaining = renderToStaticMarkup(
      <AccountMetrics
        metrics={metrics}
        provider="kimi"
        displayMode="remaining"
      />,
    );
    expect(remaining).toContain('class="metric-value">88%');
    expect(remaining).toContain('class="metric-value">98%');
    expect(remaining).toContain('aria-valuetext="剩余 88%"');
    expect(html).not.toContain("12 次");
  });

  it("shows Kimi's monthly pool as its own card after the short and long cycles", () => {
    const metrics: Metric[] = [
      {
        id: "limit_0",
        label: "5 小时用量",
        kind: "quota",
        unit: "%",
        used: 0,
        limit: 100,
        remaining: 100,
        used_percent: 0,
        window: "5h",
      },
      {
        id: "coding",
        label: "7 天用量",
        kind: "quota",
        unit: "quota",
        used: 2,
        limit: 100,
        remaining: 98,
        used_percent: 2,
        window: "7d",
      },
      {
        id: "limit_month_total",
        label: "月周期",
        kind: "quota",
        unit: "%",
        used: 57.61,
        limit: 100,
        remaining: 42.39,
        used_percent: 57.61,
        window: "month",
      },
    ];
    const html = renderToStaticMarkup(
      <AccountMetrics metrics={metrics} provider="kimi" />,
    );
    expect(html.indexOf("短周期")).toBeLessThan(html.indexOf("长周期"));
    expect(html.indexOf("长周期")).toBeLessThan(html.indexOf("月周期"));
    expect(html).toContain(">month<");
    expect(html).toContain('class="metric-value">58%');
  });

  it("defaults every provider to used and switches the primary reading and progress together", () => {
    const miniMaxMetric: Metric = {
      id: "weekly",
      label: "长周期",
      kind: "quota",
      unit: "%",
      used: 25,
      limit: 100,
      remaining: 75,
      used_percent: 25,
      window: "week",
    };
    const html = renderToStaticMarkup(<MetricView metric={miniMaxMetric} />);
    expect(metricReading(miniMaxMetric)).toEqual({
      label: "已用量",
      value: "25%",
    });
    expect(html).toContain('class="metric-value">25%');
    expect(html).toContain('aria-valuetext="已用 25%"');
    const remaining = renderToStaticMarkup(
      <MetricView metric={miniMaxMetric} displayMode="remaining" />,
    );
    expect(remaining).toContain('class="metric-value">75%');
    expect(remaining).toContain('aria-valuetext="剩余 75%"');
    expect(remaining).toContain('style="width:75%"');
  });

  it("distinguishes unknown quota from exhausted quota and does not invent counts", () => {
    expect(metricReading(quota).value).toBe("暂无数据");
    expect(metricReading({ ...quota, remaining: 0 }).value).toBe("100%");
    expect(metricReading({ ...quota, remaining: 0 }, "remaining").value).toBe(
      "0%",
    );
    expect(
      metricReading({ ...quota, unit: "tokens", used_percent: 37 }),
    ).toEqual({ label: "已用量", value: "37%" });
    const html = renderToStaticMarkup(<MetricView metric={quota} />);
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain("progress-mark");
    expect(html).toContain("暂无数据");
    expect(html).not.toContain("0%");
    const balance = renderToStaticMarkup(
      <MetricView metric={{ ...quota, kind: "balance", remaining: 10 }} />,
    );
    expect(balance).not.toContain('role="progressbar"');
    expect(balance).not.toContain("progress-mark");
  });

  it.each([
    [79.9, "normal"],
    [80, "warning"],
    [89.9, "warning"],
    [90, "critical"],
    [100, "critical"],
  ])(
    "shows the same threshold tone for %s%% used in both views",
    (used, tone) => {
      const metric = { ...quota, used_percent: used };
      const usedView = renderToStaticMarkup(<MetricView metric={metric} />);
      const remainingView = renderToStaticMarkup(
        <MetricView metric={metric} displayMode="remaining" />,
      );
      for (const html of [usedView, remainingView]) {
        expect(html).toContain(`data-tone="${tone}"`);
        expect(html).toContain(
          'aria-hidden="true" class="progress-mark warning-mark"',
        );
        expect(html).toContain(
          'aria-hidden="true" class="progress-mark severe-mark"',
        );
      }
      expect(usedView).toContain(
        'class="progress-mark warning-mark" style="left:80%"',
      );
      expect(usedView).toContain(
        'class="progress-mark severe-mark" style="left:90%"',
      );
      expect(remainingView).toContain(
        'class="progress-mark warning-mark" style="left:20%"',
      );
      expect(remainingView).toContain(
        'class="progress-mark severe-mark" style="left:10%"',
      );
      expect(usedView).toContain(`aria-valuenow="${used}"`);
      expect(remainingView).toContain(`aria-valuenow="${100 - used}"`);
    },
  );

  it("keeps a rounded reading on the correct side of a coloured tick", () => {
    for (const [used, threshold] of [
      [79.9, 80],
      [89.9, 90],
    ]) {
      const metric = { ...quota, used_percent: used };
      expect(metricReading(metric, "used").value).toBe(`<${threshold}%`);
      expect(metricReading(metric, "remaining").value).toBe(
        `>${100 - threshold}%`,
      );
    }
    expect(
      metricReading({ ...quota, used_percent: 99.9 }, "remaining").value,
    ).toBe("<1%");
  });

  it("displays MCP totals and per-tool observations without assigning each tool a limit", () => {
    const metrics: Metric[] = [
      {
        id: "glm-2",
        label: "MCP 调用次数",
        kind: "quota",
        unit: "次",
        used: 20,
        limit: 100,
        remaining: 80,
        window: "monthly",
      },
      {
        id: "glm-mcp-search-prime",
        label: "联网搜索调用次数",
        kind: "quota",
        unit: "次",
        used: 0,
        window: "monthly",
      },
    ];
    const html = renderToStaticMarkup(<AccountMetrics metrics={metrics} />);
    expect(html).toContain('aria-label="工具调用额度"');
    expect(html).toContain(">month<");
    expect(html).toContain("80 次");
    expect(html).toContain("0 次");
    expect(html.match(/总额 100 次/g)).toHaveLength(1);
    expect(html).toContain("渠道未提供单项上限");
    expect(html).toContain('class="metric-value">20 次');
    const remaining = renderToStaticMarkup(
      <AccountMetrics metrics={metrics} displayMode="remaining" />,
    );
    expect(remaining).toContain('class="metric-value">80 次');
    expect(remaining).toContain('aria-valuetext="剩余 80%"');
    expect(remaining).toContain("无法计算各工具的剩余次数");
    expect(remaining).toContain("<dd>暂无数据</dd>");
    expect(
      renderToStaticMarkup(<AccountMetrics metrics={[quota]} />),
    ).not.toContain("工具调用额度");
  });

  it("keeps overage values while capping only the visual progress", () => {
    const html = renderToStaticMarkup(
      <MetricView metric={{ ...quota, used_percent: 125 }} />,
    );
    expect(html).toContain("125%");
    expect(html).toContain("已超额度");
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('aria-valuetext="已用 125%"');
    const remaining = renderToStaticMarkup(
      <MetricView
        metric={{ ...quota, used_percent: 125 }}
        displayMode="remaining"
      />,
    );
    expect(remaining).toContain('class="metric-value">0%');
    expect(remaining).toContain('aria-valuenow="0"');
    expect(remaining).toContain('data-tone="critical"');
    expect(remaining).toContain("已超额度");
  });

  it("retains each currency and avoids repeating the reset word for overdue windows", () => {
    expect(
      metricReading({
        ...quota,
        kind: "balance",
        currency: "USD",
        remaining: 3.5,
      }).value,
    ).toBe("$3.5");
    expect(
      metricReading(
        { ...quota, kind: "balance", currency: "USD", remaining: 3.5 },
        "remaining",
      ).value,
    ).toBe("$3.5");
    const html = renderToStaticMarkup(
      <MetricView metric={{ ...quota, resets_at: "2020-01-01T00:00:00Z" }} />,
    );
    expect(html).toContain("即将重置");
    expect(html).not.toContain("即将重置重置");
  });
});

describe("account timestamp", () => {
  it.each([
    [{ status: "ok", stale: false }, "更新于"],
    [
      { status: "error", stale: true, stale_since: "2026-11-07T01:00:00Z" },
      "过期于",
    ],
    [{ status: "error", stale: true, stale_since: null }, "过期时间未知"],
  ])("renders the correct label for %o", (state, label) => {
    const html = renderToStaticMarkup(
      <AccountCard
        account={{
          id: "test",
          provider: "opendesign",
          alias: "测试",
          enabled: true,
          data: { metrics: [], fetched_at: "2026-11-07T00:00:00Z" },
          ...state,
        }}
        index={0}
        displayMode="used"
        expanded={false}
        onExpand={() => undefined}
        range="24h"
        onRange={() => undefined}
      />,
    );
    expect(html).toContain(label);
    expect(html).not.toContain("上次成功（已过期）");
  });
});
