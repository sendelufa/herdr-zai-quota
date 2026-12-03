import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, notify, props, readTextFile, theme, window } from "herdr";
import { loadApiKey, readZshVariable } from "./credentials.js";
import { getQuotaAlerts, parseQuota, quotaSeverity } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;
const BAR_WIDTH = 43;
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

  return v_flex().id(`quota-${period}`).w(BAR_WIDTH).h(21).flex_none()
    .justify_center().items_center().gap(2)
    .cursor_pointer().tooltip(tooltip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(refresh)
    .child(div().text_size(11).font_semibold().text_color(stale ? t.muted : severity ? color : t.foreground)
      .child(value))
    .child(div().w_full().h(2).rounded(1).bg(t.foreground + "18")
      .when(remaining > 0, track => track.child(div().h_full()
        .w(BAR_WIDTH * remaining / 100).rounded(1).bg(color))));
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
      .when(floating, el => el.rounded(9).bg(t.popover).border_1().border_color(t.border))
      .when(!floating, el => el.bg(t.chrome).border_t(1).border_color(t.border))
      .child(h_flex().id("quota-title").size(18).flex_none().items_center().justify_center()
        .rounded(4).bg("#252931").tooltip(message || title)
        .child(image("mods/zai-quota/invite_logo.webp").size(13)))
      .children(Object.keys(WINDOWS).map(period => quotaBar(t, period,
        this.limits.find(limit => limit.period === period)?.remaining, message, (_event, cx) => this.refresh(cx, true))));
  }
}
