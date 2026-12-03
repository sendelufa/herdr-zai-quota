import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { loadApiKey } from "../mods/zai-quota/credentials.js";

const run = promisify(execFile);

function load({ settings = null, fileKey = null, auth = null, env = {} } = {}) {
  const files = {
    "/app/zai-quota.json": settings,
    "/app/zai-api-key": fileKey,
    "/home/.local/share/opencode/auth.json": auth,
  };
  return loadApiKey({
    appDir: "/app",
    userDir: "/home",
    readTextFile: async path => files[path],
    readEnv: async name => {
      try {
        return (await run("printenv", [name], { env })).stdout;
      } catch (error) {
        if (error.code === 1) return null;
        throw error;
      }
    },
  });
}

test("reads the selected variable ahead of a key file", async () => {
  assert.deepEqual(await load({
    settings: '{"apiKeyEnv":"WORK_ZAI_TOKEN"}',
    env: { WORK_ZAI_TOKEN: "synthetic-env-key", ZAI_API_KEY: "other-env-key" },
    fileKey: "synthetic-file-key",
  }), { key: "synthetic-env-key" });
});

test("reports an unset selected variable instead of using another account", async () => {
  const result = await load({ settings: '{"apiKeyEnv":"WORK_ZAI_TOKEN"}', fileKey: "synthetic-file-key" });
  assert.equal(result.key, undefined);
  assert.match(result.error, /WORK_ZAI_TOKEN.*not set/);
});

test("rejects option-like variable names", async () => {
  const result = await load({ settings: '{"apiKeyEnv":"--help"}' });
  assert.equal(result.key, undefined);
  assert.match(result.error, /valid environment variable name/);
});

test("retains key file and OpenCode fallback without an environment selection", async () => {
  const auth = '{"zai":{"type":"api","key":"synthetic-opencode-key"}}';
  assert.deepEqual(await load({ fileKey: "synthetic-file-key\n", auth }), { key: "synthetic-file-key" });
  assert.deepEqual(await load({ auth }), { key: "synthetic-opencode-key" });
});
