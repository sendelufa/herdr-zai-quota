import assert from "node:assert/strict";
import { test } from "node:test";

import { getQuotaAlerts, parseQuota, quotaSeverity } from "../mods/zai-quota/quota.js";

test("maps the weekly and five-hour windows by period and accepts credit and token plans", () => {
  const data = { code: 200, success: true, data: { limits: [
    { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage: 32 },
    { type: "TIME_LIMIT", unit: 3, number: 5, percentage: 90 },
    { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 0 },
  ] } };
  assert.deepEqual(parseQuota(data), [
    { period: "5h", remaining: 100 },
    { period: "7d", remaining: 68 },
  ]);
});

test("represents exhausted windows while ignoring absent percentages and unknown periods", () => {
  const data = { code: 200, data: { limits: [
    { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 105 },
    { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: null },
    { type: "CREDIT_LIMIT", unit: 3, number: 24, percentage: 10 },
  ] } };
  assert.deepEqual(parseQuota(data), [{ period: "5h", remaining: 0 }]);
});

test("treats a failed API envelope and missing limits as unavailable", () => {
  assert.deepEqual(parseQuota({ code: 401, success: false }), []);
  assert.deepEqual(parseQuota({ code: 200, data: {} }), []);
});

test("warns at 20%, marks 5% as critical and distinguishes exhaustion", () => {
  assert.deepEqual([21, 20, 6, 5, 1, 0].map(quotaSeverity), [0, 1, 1, 2, 2, 3]);
});

test("alerts only when an individual window moves to a worse severity", () => {
  const limits = [{ period: "5h", remaining: 5 }, { period: "7d", remaining: 16 }];
  assert.deepEqual(getQuotaAlerts(limits, { "5h": 1, "7d": 1 }), [{ period: "5h", remaining: 5 }]);
  assert.deepEqual(getQuotaAlerts(limits, { "5h": 2, "7d": 2 }), []);
  assert.deepEqual(getQuotaAlerts(limits, { "5h": 0, "7d": 1 }), [{ period: "5h", remaining: 5 }]);
  assert.deepEqual(getQuotaAlerts([{ period: "5h", remaining: 0 }], { "5h": 2 }), [{ period: "5h", remaining: 0 }]);
});
