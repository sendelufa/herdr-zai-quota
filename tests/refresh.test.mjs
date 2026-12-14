import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Load the real widget with only the native Herdr bindings stubbed out.
const modules = {
  "gpui-kit": "export class View {} export let div, image;",
  "gpui-base": "export let h_flex, v_flex;",
  herdr: `
    export let closeOverlay, theme, window;
    export const openOverlay = spec => globalThis.dialog = spec;
    export const props = () => ({}), checking = () => false, notify = () => {};
    export const appHome = () => "/app", home = () => "/home";
    export const shared = key => globalThis.state.get(key);
    export const setShared = (key, value) => globalThis.state.set(key, value);
    export const readTextFile = path => globalThis.readFile(path);
    export const exec = () => globalThis.runShell();
  `,
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (!Object.hasOwn(modules, name)) return next(name, context);
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[name]) };
  },
});
const { default: ZaiQuota } = await import("../mods/zai-quota/main.js");
hooks.deregister();

const settle = () => new Promise(resolve => setImmediate(resolve));
const success = percentage => ({ ok: true, json: async () => ({ data: { limits: [
  { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage },
  { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage },
] } }) });

function start(t, request, shell) {
  globalThis.state = new Map();
  globalThis.dialog = null;
  globalThis.readFile = async path => path.endsWith(".json")
    ? shell ? '{"apiKeyEnv":"TEST_KEY","apiKeyShell":"zsh"}' : null
    : "test-key";
  globalThis.runShell = shell;
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  t.mock.method(globalThis, "fetch", request);
  const widget = new ZaiQuota();
  const cx = {
    notify() {},
    spawn(task) {
      task(cx);
      // Simulate a host that can still deliver a response after cancellation.
      return { cancel() {} };
    },
    timer: {
      every(ms, run) {
        assert.equal(ms, 60_000);
        cx.tick = () => run(cx);
      },
      after(ms, run) {
        assert.equal(ms, 30_000);
        cx.timeout = () => run(cx);
        return { cancel() { cx.timeout = null; } };
      },
    },
  };
  widget.init({}, cx);
  return { widget, cx };
}

test("Z toggles the saved timer preference, triple-click preserves it and bars only refresh", async t => {
  const { widget, cx } = start(t, () => success(10));
  await settle();
  const logo = count => widget.click({ click_count: count }, cx, false);
  const pinned = () => globalThis.state.get("zai-quota.pinTimers");
  logo(1);
  assert.equal(pinned(), true);
  for (const count of [1, 2, 3]) logo(count);
  assert.equal(globalThis.dialog.props.diagnostics, true);
  assert.equal(pinned(), true);
  assert.equal(fetch.mock.callCount(), 1);
  widget.click({ click_count: 1 }, cx, true);
  await settle();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(pinned(), true);
  logo(1);
  assert.equal(pinned(), false);
  for (const count of [1, 2, 3]) logo(count);
  assert.equal(pinned(), false);
});

test("a hung request cannot block later polls or overwrite a newer reading", async t => {
  const slow = Promise.withResolvers();
  const replies = [success(10), slow.promise, success(30)];
  const { widget, cx } = start(t, () => replies.shift());
  await settle();
  assert.equal(widget.limits[0].remaining, 90);
  assert.ok(!cx.timeout);
  cx.tick();
  await settle();
  widget.refresh(cx, true);
  await settle();
  assert.equal(fetch.mock.callCount(), 2);
  cx.timeout();
  assert.match(widget.log[0].message, /timed out/);
  assert.equal(widget.limits[0].remaining, 90);
  cx.tick();
  await settle();
  assert.equal(widget.limits[0].remaining, 70);
  assert.equal(widget.message, "");
  slow.resolve(success(100));
  await settle();
  assert.equal(widget.limits[0].remaining, 70);
  assert.equal(widget.log[0].level, "OK");
  assert.equal(widget.log[0].count, 1);
});

test("repeated stalled response bodies time out and manual refresh recovers", async t => {
  const { widget, cx } = start(t, () => ({ ok: true, json: () => new Promise(() => {}) }));
  await settle();
  cx.timeout();
  cx.tick();
  await settle();
  cx.timeout();
  assert.equal(widget.log[0].count, 2);
  fetch.mock.mockImplementation(() => success(40));
  widget.refresh(cx, true);
  await settle();
  assert.equal(widget.limits[0].remaining, 60);
});

test("after two days asleep a poll can recover before the overdue timeout fires", async t => {
  const now = Date.now();
  const replies = [new Promise(() => {}), success(25)];
  const { widget, cx } = start(t, () => replies.shift());
  await settle();
  const oldTimeout = cx.timeout;
  t.mock.method(Date, "now", () => now + 2 * 86_400_000);
  cx.tick();
  oldTimeout();
  await settle();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(widget.limits[0].remaining, 75);
  assert.deepEqual(widget.log.map(entry => entry.level), ["OK", "Error"]);
});

test("a stalled or failed zsh read is retried and only a valid key is cached", async t => {
  const slow = Promise.withResolvers();
  const reads = [slow.promise, { code: 1 }, { code: 0, stdout: "test-key" }];
  const { widget, cx } = start(t, () => success(20), () => reads.shift());
  await settle();
  cx.timeout();
  cx.tick();
  await settle();
  assert.match(widget.message, /zsh/);
  cx.tick();
  await settle();
  slow.resolve({ code: 0, stdout: "old-key" });
  await settle();
  cx.tick();
  await settle();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[1].arguments[1].headers.Authorization, "Bearer test-key");
  assert.equal(widget.log[0].count, 2);
});
