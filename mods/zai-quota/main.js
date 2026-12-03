import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, checking, exec, home, notify, props, readTextFile, theme, window } from "herdr";
import { loadApiKey, readZshVariable } from "./credentials.js";
import { getQuotaAlerts, parseQuota, quotaSeverity } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;
const BAR_WIDTH = 46;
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

function quotaBar(t, period, remaining, message, refresh) {
  const stale = Boolean(message);
  const severity = remaining === undefined || stale ? 0 : quotaSeverity(remaining);
  const color = stale ? t.dim : [t.accent, t.ansi3, t.ansi1, t.ansi1][severity];
  const value = remaining === undefined ? "—" : `${remaining}%`;
  const detail = remaining === undefined ? "Quota unavailable" : `${value} left`;
  const tooltip = `${WINDOWS[period]}: ${detail}. ${message || "Click to refresh."}`;

  return h_flex().id(`quota-${period}`).relative().w(BAR_WIDTH).h(18).flex_none()
    .justify_center().items_center().rounded(9).overflow_hidden()
    .bg(t.foreground + "10").border_1().border_color(severity ? color + "80" : t.foreground + "22")
    .cursor_pointer().tooltip(tooltip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(refresh)
    .when(remaining > 0, bar => bar.child(div().absolute().left(0).top(0).h_full()
      .w((BAR_WIDTH - 2) * remaining / 100).rounded(8).bg(color + "72")))
    .child(div().relative().text_size(10.5).font_semibold().text_color(stale ? t.muted : t.foreground).child(value));
}

export default class ZaiQuota extends View {
  init(_props, cx) {
    this.limits = [];
    this.pending = false;
    this.shellKey = null;
    this.message = "Loading quota";
    if (checking()) return;

    this.refresh(cx);
    cx.timer.every(REFRESH_MS, timerCx => this.refresh(timerCx));
  }

  readZshEnv(name) {
    if (this.shellKey?.name !== name) {
      this.shellKey = { name, reading: readZshVariable(exec, name) };
    }
    return this.shellKey.reading;
  }

  refresh(cx, reloadKey = false) {
    if (this.pending) return;
    if (reloadKey) this.shellKey = null;
    this.pending = true;
    cx.spawn(async taskCx => {
      try {
        const { key, error } = await loadApiKey({
          appDir: appHome(), userDir: home(), readTextFile, readEnv,
          readZshEnv: name => this.readZshEnv(name),
        });
        if (error) {
          this.limits = [];
          this.message = error;
          return;
        }

        const response = await fetch(QUOTA_URL, { headers: { Authorization: `Bearer ${key}` } });
        if (!response.ok) {
          this.message = `Z.ai quota unavailable (HTTP ${response.status})`;
          return;
        }

        this.limits = parseQuota(await response.json());
        this.message = this.limits.length ? "" : "Z.ai returned no Coding Plan quota windows";
        notifyQuota(this.limits);
      } catch {
        this.message = "Could not refresh Z.ai quota";
      } finally {
        this.pending = false;
        taskCx.notify();
      }
    });
  }

  render() {
    const t = theme();
    const floating = Boolean(props()?.overlay);
    const message = this.message && this.limits.length ? `${this.message}. Showing the last reading.` : this.message;
    const title = floating ? "Z.ai Quota. Drag to move." : "Z.ai Quota";

    return h_flex().id("zai-quota").size_full().justify_end().items_center().px(7).gap(7)
      .when(floating, el => el.rounded(14).bg(t.popover + "f6").border_1().border_color(t.foreground + "30"))
      .when(!floating, el => el.bg(t.chrome).border_t(1).border_color(t.border))
      .child(div().id("quota-title").flex_none().font_semibold().text_size(11).text_color(message ? t.dim : t.foreground)
        .tooltip(message || title).child("z.ai"))
      .children(Object.keys(WINDOWS).map(period => quotaBar(t, period,
        this.limits.find(limit => limit.period === period)?.remaining, message, (_event, cx) => this.refresh(cx, true))));
  }
}
