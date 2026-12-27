import { describe, expect, it } from "vitest";
import { KimiAdapter } from "../src/adapters/china-extra.js";
import type { Fetcher } from "../src/adapters/base.js";

/** 构造只返回 Kimi Coding API 用量的模拟上游。 */
function kimiClient(payload: unknown): Fetcher {
  return async (url) => {
    expect(url).toBe("https://api.kimi.com/coding/v1/usages");
    return Response.json(payload);
  };
}

describe("Kimi adapter", () => {
  it("exposes the monthly pool as its own cycle", async () => {
    const [result] = await new KimiAdapter().fetch(
      { api_key: "test-key" },
      "api_key",
      kimiClient({
        usage: {
          limit: "100",
          remaining: "100",
          resetTime: "2026-12-28T03:26:41Z",
        },
        limits: [
          {
            window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
            detail: {
              limit: "100",
              remaining: "100",
              resetTime: "2026-12-27T11:26:41Z",
            },
          },
        ],
        usages: {
          limit_5h: { used_ratio: 0, reset_time: "2026-12-27T11:26:41Z" },
          limit_month_total: {
            used_ratio: 0.5761,
            reset_time: "2027-01-09T03:28:41Z",
          },
          limit_month_code: {
            used_ratio: 0.0426,
            reset_time: "2027-01-09T03:28:41Z",
          },
        },
      }),
    );
    const monthly = result.metrics.find((metric) => metric.window === "month");
    expect(monthly).toMatchObject({
      id: "limit_month_total",
      label: "月周期",
      unit: "%",
      limit: 100,
      resets_at: "2027-01-09T03:28:41Z",
    });
    expect(monthly?.used).toBeCloseTo(57.61);
    expect(monthly?.used_percent).toBeCloseTo(57.61);
    // The Code share is a breakdown of the same pool, never a second window.
    expect(
      result.metrics.filter((metric) => metric.window === "month"),
    ).toHaveLength(1);
    expect(result.metrics.map((metric) => metric.window)).toEqual([
      "5h",
      "7d",
      "month",
    ]);
  });

  it("keeps a more exhausted counted window over its ratio pool", async () => {
    const [result] = await new KimiAdapter().fetch(
      { api_key: "test-key" },
      "api_key",
      kimiClient({
        limits: [
          {
            window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
            detail: {
              limit: "100",
              used: "25",
              remaining: "75",
              resetTime: "2026-12-27T11:26:41Z",
            },
          },
        ],
        usages: {
          limit_5h: { used_ratio: 0.1, reset_time: "2026-12-27T11:26:41Z" },
        },
      }),
    );
    expect(result.metrics[0]).toMatchObject({
      id: "limit_0",
      window: "5h",
      used: 25,
      used_percent: 25,
    });
  });

  it("rejects a response without any supported window", async () => {
    await expect(
      new KimiAdapter().fetch(
        { api_key: "test-key" },
        "api_key",
        kimiClient({ usages: { limit_month_code: { used_ratio: 0.5 } } }),
      ),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });
});
