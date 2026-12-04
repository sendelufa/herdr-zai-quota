import assert from "node:assert/strict";
import { test } from "node:test";
import { appendDiagnostic, formatDiagnostic, requestQuota } from "../mods/zai-quota/diagnostics.js";

const response = (data, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => data,
});

test("distinguishes connection and timeout failures without exposing exception text", async () => {
  const failure = message => async () => { throw new Error(message); };
  assert.deepEqual(await requestQuota(failure("DNS failure; synthetic-secret")), {
    error: "Could not reach api.z.ai",
  });
  assert.deepEqual(await requestQuota(failure("Request timed out; synthetic-secret")), {
    error: "Request to api.z.ai timed out",
  });
});

test("reports HTTP and API errors without exposing response text", async () => {
  for (const result of [response({ msg: "synthetic-secret" }, 401), response({ success: false, code: 401, msg: "synthetic-secret" })]) {
    assert.deepEqual(await requestQuota(async () => result), { error: "Z.ai rejected the API key (401)" });
  }
  assert.deepEqual(await requestQuota(async () => response({}, 429)), { error: "Z.ai rate-limited the quota request (429)" });
});

test("distinguishes invalid JSON, an unexpected schema and a valid response with no limits", async () => {
  assert.deepEqual(await requestQuota(async () => ({ ...response({}), json: async () => { throw new Error("synthetic-secret"); } })), {
    error: "Z.ai returned invalid JSON",
  });
  assert.deepEqual(await requestQuota(async () => response({ data: {} })), { error: "Z.ai returned an unexpected quota format" });
  assert.deepEqual(await requestQuota(async () => response({ data: { limits: [] } })), { error: "Z.ai returned no Coding Plan quota windows" });
});

test("retains a supported quota window in a partial response", async () => {
  const result = await requestQuota(async () => response({ data: { limits: [
    { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 80 },
  ] } }));
  assert.deepEqual(result, { limits: [{ period: "5h", remaining: 20 }] });
});

test("groups consecutive duplicates and limits history to the latest 12 distinct entries", () => {
  let entries = [];
  for (let index = 0; index < 15; index++) {
    entries = appendDiagnostic(entries, "Error", `Failure ${index}`, `2026-12-04T08:03:${index}Z`);
  }
  entries = appendDiagnostic(entries, "Error", "Failure 14", "2026-12-04T08:04:00Z");
  assert.equal(entries.length, 12);
  assert.equal(entries.at(-1).message, "Failure 3");
  assert.equal(formatDiagnostic(entries[0]), "2026-12-04 08:04:00 UTC  Error  Failure 14 ×2");
});
