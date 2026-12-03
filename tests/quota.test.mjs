import assert from "node:assert/strict";
import { test } from "node:test";

import { parseQuota } from "../mods/zai-quota/quota.js";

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
