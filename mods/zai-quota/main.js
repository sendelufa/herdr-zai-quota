import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, notify, openOverlay, props, readTextFile, setShared, shared, theme, window } from "herdr";
import { loadApiKey, readZshVariable } from "./credentials.js";
import { appendDiagnostic, formatDiagnostic, requestQuota } from "./diagnostics.js";
import { getQuotaAlerts, quotaSeverity, resetInfo, showCountdowns } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;
const TIMEOUT_MS = 30_000;
const LOG_KEY = "zai-quota.diagnostics";
const PIN_KEY = "zai-quota.pinTimers";
const BAR_WIDTH = 43;
const REVEAL = { duration: 160, easing: "ease-out" };
const WINDOWS = { "5h": "5-hour", "7d": "Weekly" };

async function readEnv(name) {
  const options = { timeout: 5000 };
  const result = window()?.platform === "windows"
    ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::Write([Environment]::GetEnvironmentVariable('${name}'))`], options)
    : await exec("printenv", [name], options);
  return result.code === 0 ? result.stdout : null;
}

function notifyQuota(limits) {
  const previous = {};
  for (const { period } of limits) {
    previous[period] = Number(localStorage.getItem(`quota-severity-${period}`));
  }

  const alerts = getQuotaAlerts(limits, previous);
  if (alerts.length) {
    const severity = Math.max(...alerts.map(({ remaining }) => quotaSeverity(remaining)));
    notify({
      title: severity === 3 ? "Z.ai quota exhausted" : "Z.ai quota running low",
      body: alerts.map(({ period, remaining }) => `${period}: ${remaining}% left`).join(" · "),
      level: severity >= 2 ? "error" : "warning",
    });
  }

  for (const { period, remaining } of limits) {
    const severity = quotaSeverity(remaining);
    if (previous[period] !== severity) localStorage.setItem(`quota-severity-${period}`, String(severity));
  }
}

function quotaBar(t, { period, remaining, local, countdown }, showTimes, message, refresh) {
  const stale = Boolean(message);
  const severity = remaining === undefined || stale ? 0 : quotaSeverity(remaining);
  const color = stale ? t.dim : [t.accent, t.ansi3, t.ansi1, t.ansi1][severity];
  const value = remaining === undefined ? "—" : `${remaining}%`;
  const detail = remaining === undefined ? "Quota unavailable" : `${value} left`;
  const reset = local ? ` Resets ${local} (local time).` : "";
  const tooltip = `${WINDOWS[period]}: ${detail}.${reset} ${message || "Click to refresh."} Triple-click for diagnostics.`;

  // Keep the pointer target stationary while the contents slide up or down.
  return div().id(`quota-${period}`).relative().w(BAR_WIDTH).h(27).flex_none().overflow_hidden()
    .cursor_pointer().tooltip(tooltip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(refresh)
    .child(v_flex().id(`quota-content-${period}`).absolute().left(0).w_full().items_center().gap(1)
      .top(showTimes ? 1.5 : 6.5).transition("top", REVEAL)
      .child(div().text_size(11).line_height("11px").font_semibold()
        .text_color(stale ? t.muted : severity ? color : t.foreground)
        .child(value))
      .child(div().w_full().h(2).rounded(1).bg(t.foreground + "18")
        .child(div().id(`quota-fill-${period}`).h_full().rounded(1).bg(color)
          .w(BAR_WIDTH * (remaining ?? 0) / 100).transition("width", { duration: 240, easing: "ease-out" })))
      .child(div().id(`quota-time-${period}`).text_size(8).line_height("9px").text_color(t.muted)
        .opacity(showTimes ? 1 : 0).transition("opacity", REVEAL)
        .child(countdown)));
}

function readDiagnosticLog() {
  const log = shared(LOG_KEY);
  return Array.isArray(log) ? log : null;
}

export default class ZaiQuota extends View {
  init(_props, cx) {
    this.copied = false;
    if (props()?.diagnostics) return;
    this.limits = [];
    this.hovered = false;
    this.pending = null;
    this.shellKey = null;
    this.message = "";
    if (checking()) return;

    this.log = readDiagnosticLog() ?? [];
    this.refresh(cx);
    cx.timer.every(REFRESH_MS, timerCx => this.refresh(timerCx));
  }

  async readZshEnv(name, attempt) {
    if (this.pending !== attempt) return null;
    if (this.shellKey?.name === name) return this.shellKey.key;
    const key = await readZshVariable(exec, name);
    if (key && this.pending === attempt) this.shellKey = { name, key };
    return key;
  }

  addDiagnostic(level, message) {
    this.log = appendDiagnostic(readDiagnosticLog() ?? this.log, level, message, new Date().toISOString());
    setShared(LOG_KEY, this.log);
  }

  expire(cx, attempt) {
    if (this.pending !== attempt) return;
    this.pending = null;
    attempt.task.cancel();
    this.message = attempt.requesting
      ? "Request to api.z.ai timed out. Retrying automatically."
      : "Reading Z.ai credentials timed out. Retrying automatically.";
    this.addDiagnostic("Error", this.message);
    cx.notify();
  }

  refresh(cx, reloadKey = false) {
    // On wake, the periodic tick can run before the overdue timeout.
    if (this.pending) {
      if (Date.now() < this.pending.deadline) return;
      this.expire(cx, this.pending);
    }
    if (reloadKey) this.shellKey = null;
    const attempt = { deadline: Date.now() + TIMEOUT_MS, requesting: false };
    this.pending = attempt;
    const timeout = cx.timer.after(TIMEOUT_MS, timerCx => this.expire(timerCx, attempt));
    attempt.task = cx.spawn(async taskCx => {
      try {
        const credentials = await loadApiKey({
          appDir: appHome(), userDir: home(), readTextFile, readEnv,
          readZshEnv: name => this.readZshEnv(name, attempt),
        }).catch(() => ({ error: "Could not read local credential files" }));
        if (this.pending !== attempt) return;
        if (credentials.error) {
          this.limits = [];
          this.message = credentials.error;
          this.addDiagnostic("Error", credentials.diagnostic ?? this.message);
          return;
        }

        attempt.requesting = true;
        const result = await requestQuota(() => fetch(QUOTA_URL, { headers: { Authorization: `Bearer ${credentials.key}` } }));
        if (this.pending !== attempt) return;
        if (result.error) {
          this.message = result.error;
          this.addDiagnostic("Error", this.message);
          return;
        }

        this.limits = result.limits;
        this.message = "";
        if (this.limits.length === 1) {
          this.addDiagnostic("Warning", `Z.ai returned only the ${this.limits[0].period} quota`);
        } else {
          this.addDiagnostic("OK", "Both quota windows refreshed");
        }
        notifyQuota(this.limits);
      } catch {
        if (this.pending !== attempt) return;
        this.message = "Could not refresh Z.ai quota";
        this.addDiagnostic("Error", this.message);
      } finally {
        if (this.pending === attempt) {
          this.pending = null;
          timeout.cancel();
          taskCx.notify();
        }
      }
    });
  }

  click(event, cx, refresh) {
    if (event.click_count === 3) {
      const entries = this.log ?? [];
      openOverlay({ mod: "zai-quota", kind: "dialog", width: 460, height: Math.min(280, 100 + 34 * entries.length),
        props: { diagnostics: true, entries } });
    } else if (refresh && event.click_count === 1) {
      this.refresh(cx, true);
    } else if (!refresh && (event.click_count === 1 || event.click_count === 2)) {
      // The second press restores the original mode before a diagnostics triple-click.
      setShared(PIN_KEY, !shared(PIN_KEY));
    }
  }

  renderDiagnostics(t, { entries, overlay }) {
    const button = (id, label, action) => div().id(id).px(9).py(5).rounded(5)
      .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click(action).child(label);
    return v_flex().size_full().p(14).gap(10).text_color(t.foreground)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(14).font_semibold().child("Z.ai Quota diagnostics"))
        .child(button("quota-log-close", "Close", () => closeOverlay(overlay))))
      .child(v_flex().id("quota-log-entries").flex_1().min_h(0).gap(6).overflow_y_scrollbar()
        .children(entries.map(entry => div().flex_none().text_size(12)
          .text_color(entry.level === "Error" ? t.ansi1 : entry.level === "Warning" ? t.ansi3 : t.muted)
          .child(formatDiagnostic(entry))))
        .when(!entries.length, el => el.child(div().text_size(12).text_color(t.muted).child("No refresh results yet."))))
      .when(Boolean(entries.length), el => el.child(h_flex().justify_end()
        .child(button("quota-log-copy", this.copied ? "Copied" : "Copy log", (_event, cx) => {
          cx.write_to_clipboard(entries.map(formatDiagnostic).join("\n"));
          this.copied = true;
          cx.notify();
        }))));
  }

  render() {
    const t = theme();
    const currentProps = props();
    if (currentProps?.diagnostics) return this.renderDiagnostics(t, currentProps);
    const floating = Boolean(currentProps?.overlay);
    const message = this.message && this.limits.length ? `${this.message}. Showing the last reading.` : this.message;
    const title = floating ? "Z.ai Quota. Drag to move." : "Z.ai Quota";
    const issueColor = this.message ? t.ansi1 : this.limits.length === 1 ? t.ansi3 : null;
    const hint = message || (this.pending && !this.limits.length ? "Loading quota." : title);
    const pinned = shared(PIN_KEY) === true;
    const action = pinned ? "Click to unpin timers." : "Click to pin both timers.";
    const now = Date.now();
    const bars = Object.keys(WINDOWS).map(period => {
      const limit = this.limits.find(item => item.period === period);
      return { period, remaining: limit?.remaining, ...resetInfo(limit, now) };
    });
    const showTimes = showCountdowns(this.limits, pinned, this.hovered, now);

    return h_flex().id("zai-quota").size_full().justify_end().items_center().px(7).gap(7)
      .when(floating, el => el.rounded(9).bg(t.popover).border_1().border_color(t.border))
      .when(!floating, el => el.bg(t.chrome).border_t(1).border_color(t.border))
      .child(h_flex().id("quota-title").relative().size(18).flex_none().items_center().justify_center()
        .rounded(4).bg("#252931").cursor_pointer()
        .when(pinned, el => el.border_1().border_color(t.accent))
        .tooltip(`${hint} ${action} Triple-click for diagnostics.`)
        .on_click((event, cx) => this.click(event, cx, false))
        .child(image("mods/zai-quota/invite_logo.webp").size(13))
        .when(Boolean(issueColor), el => el.child(h_flex().absolute().top(-3).right(-4).size(10)
          .items_center().justify_center().rounded(5).bg(t.popover).text_size(9).font_semibold()
          .text_color(issueColor).child("!"))))
      .child(h_flex().id("quota-bars").gap(7).flex_none()
        .on_hover((hovered, cx) => {
          this.hovered = hovered;
          cx.notify();
        })
        .children(bars.map(bar => quotaBar(t, bar, showTimes, message,
          (event, cx) => this.click(event, cx, true)))));
  }
}
