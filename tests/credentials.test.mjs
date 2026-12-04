import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { loadApiKey, readZshVariable } from "../mods/zai-quota/credentials.js";

const run = promisify(execFile);

function load({ settings = null, fileKey = null, auth = null, env = {}, readZshEnv } = {}) {
  const files = {
    "/app/zai-quota.json": settings,
    "/app/zai-api-key": fileKey,
    "/home/.local/share/opencode/auth.json": auth,
  };
  return loadApiKey({
    appDir: "/app",
    userDir: "/home",
    readTextFile: async path => files[path],
    readZshEnv,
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
  assert.equal(result.diagnostic, "Configured API key variable is not set in Herdr’s environment");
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

test("reads the selected variable from zsh when configured", async () => {
  assert.deepEqual(await load({
    settings: '{"apiKeyEnv":"Z_AI_API_KEY","apiKeyShell":"zsh"}',
    env: { Z_AI_API_KEY: "synthetic-inherited-key" },
    readZshEnv: async name => name === "Z_AI_API_KEY" ? "synthetic-zsh-key\n" : null,
  }), { key: "synthetic-zsh-key" });
});

test("reads a real interactive .zshrc variable without including startup output", async t => {
  try {
    await run("zsh", ["--version"]);
  } catch (error) {
    if (error.code === "ENOENT") return t.skip("zsh is not installed");
    throw error;
  }
  const dotDir = await mkdtemp(join(tmpdir(), "zai-zsh-test-"));
  t.after(() => rm(dotDir, { recursive: true, force: true }));
  await writeFile(join(dotDir, ".zshrc"), 'print -r -- startup-message\nZ_AI_API_KEY="synthetic-zsh-key"\n');
  const execute = async (command, args) => {
    const result = await run(command, args, { env: { ...process.env, ZDOTDIR: dotDir } });
    return { code: 0, stdout: result.stdout };
  };
  assert.equal(await readZshVariable(execute, "Z_AI_API_KEY"), "synthetic-zsh-key");
  assert.equal(await readZshVariable(execute, "ZAI_QUOTA_TEST_UNSET"), null);
});
