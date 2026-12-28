import { describe, expect, it } from "vitest";
import { OpenDesignAdapter } from "../src/adapters/opendesign.js";
import { AdapterError, type Fetcher } from "../src/adapters/base.js";

const workspace = "ws_personal_TEST";
/** 构造一份合成的 Ultra 套餐响应：只有 7 天窗口，另带 USD 钱包余额（数值均为测试占位值）。 */
function ultraPayload(tier = "ultra_400") {
  return {
    schemaVersion: 1,
    workspaceId: workspace,
    workspaceMemberId: "test-member-not-for-display",
    modelId: null,
    balanceUsd: "12.5",
    billingMode: "shared",
    codingPlan: {
      workspaceId: workspace,
      eligible: true,
      tier,
      windows: [
        {
          policyId: "sample-ultra-week",
          durationSeconds: 604800,
          resetMode: "anchored_recurring",
          usedCredits: "25",
          remainingCredits: "75",
          limitCredits: "100",
          resetsAt: "2030-01-06T00:00:00Z",
        },
      ],
    },
  };
}
/** 模拟固定账单接口：校验请求目标与 Cookie 认证头后返回给定响应。 */
function billingClient(payload: unknown): Fetcher {
  return async (url, init) => {
    expect(url).toBe(
      `https://amr-api.open-design.ai/api/v1/workspaces/${workspace}/billing/funding-check`,
    );
    expect(new Headers(init?.headers).get("Cookie")).toBe("test-session=1");
    return Response.json(payload);
  };
}
const credentials = { cookie: "test-session=1", workspace_id: workspace };

describe("OpenDesign adapter Ultra tier", () => {
  it('shows an Ultra plan as "OpenDesign Ultra" without a price', async () => {
    const [result] = await new OpenDesignAdapter().fetch(
      credentials,
      "cookie",
      billingClient(ultraPayload()),
    );
    expect(result.plan).toBe("OpenDesign Ultra");
    expect(result.source).toBe("opendesign_billing");
    expect(result.metrics).toHaveLength(2);
    const [week, wallet] = result.metrics;
    expect(week.id).toMatch(/^opendesign-604800-[0-9a-f]{16}$/);
    expect(week).toMatchObject({
      label: "长周期",
      kind: "quota",
      unit: "%",
      used: 25,
      remaining: 75,
      used_percent: 25,
      window: "week",
      resets_at: "2030-01-06T00:00:00Z",
    });
    expect(wallet).toMatchObject({
      id: "opendesign-wallet",
      label: "钱包余额",
      kind: "balance",
      unit: "USD",
      currency: "USD",
      remaining: 12.5,
    });
  });
  it("still rejects a tier that is not an individual plan", async () => {
    await expect(
      new OpenDesignAdapter().fetch(
        credentials,
        "cookie",
        billingClient(ultraPayload("enterprise")),
      ),
    ).rejects.toThrowError(new AdapterError("subscription_unavailable"));
  });
});
