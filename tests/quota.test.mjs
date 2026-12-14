import assert from "node:assert/strict";
import { test } from "node:test";

import { getQuotaAlerts, parseQuota, quotaSeverity, resetInfo } from "../mods/zai-quota/quota.js";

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

test("keeps each reset with its own quota and ignores invalid timestamps", () => {
  const reset = Date.UTC(2026, 11, 14, 14);
  const data = { data: { limits: [
    { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 97, nextResetTime: reset + 86400000 },
    { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 60, nextResetTime: reset },
  ] } };
  assert.deepEqual(parseQuota(data), [
    { period: "5h", remaining: 40, resetAt: reset },
    { period: "7d", remaining: 3, resetAt: reset + 86400000 },
  ]);
  for (const bad of [null, 0, -1, "bad", Infinity, 1e17]) {
    data.data.limits[1].nextResetTime = bad;
    assert.deepEqual(parseQuota(data)[0], { period: "5h", remaining: 40 });
  }
});

test("shows the countdown below 20% or on hover, with the reset in local time", () => {
  const resetAt = new Date(2026, 11, 15, 0, 5).getTime();
  const now = resetAt - 135 * 60000;
  for (const remaining of [0, 5, 19, 20, 72, 100]) {
    for (const hovered of [false, true]) {
      const info = resetInfo({ remaining, resetAt }, hovered, now);
      assert.equal(info.visible, remaining < 20 || hovered);
      // Leaving the bar fades the existing label out, so keep its text.
      assert.equal(info.countdown, "2h 15m");
      assert.equal(info.local, "15.12.2026 00:05");
    }
  }
});

test("formats days, minutes and the last minute, hiding unavailable and expired resets", () => {
  const now = Date.now();
  const label = ms => resetInfo({ remaining: 0, resetAt: now + ms }, false, now).countdown;
  assert.equal(label(91 * 3600000), "3d 19h");
  assert.equal(label(24 * 3600000), "1d");
  assert.equal(label(3600000), "1h");
  assert.equal(label(60000), "1m");
  assert.equal(label(59999), "<1m");
  assert.equal(label(0), "");
  assert.equal(label(-1), "");
  const hidden = { countdown: "", local: "", visible: false };
  assert.deepEqual(resetInfo(undefined, true, now), hidden);
  assert.deepEqual(resetInfo({ remaining: 0 }, false, now), hidden);
  assert.deepEqual(resetInfo({ remaining: 0, resetAt: now }, true, now), hidden);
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
