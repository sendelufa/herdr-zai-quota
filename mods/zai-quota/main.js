import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, notify, readTextFile, theme, window } from "herdr";
import { loadApiKey } from "./credentials.js";
import { getQuotaAlerts, parseQuota, quotaSeverity } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;
const BAR_WIDTH = 72;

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

function quotaBar(t, { period, remaining }, stale) {
  const severity = quotaSeverity(remaining);
  const color = stale ? t.dim : [t.accent, t.ansi3, t.ansi1, t.ansi1][severity];
  const labelColor = stale ? t.dim : severity ? color : t.foreground;

  return v_flex().flex_none().w(BAR_WIDTH).gap(2)
    .child(h_flex().justify_between().text_size(10.5)
      .child(div().text_color(severity ? labelColor : t.muted).child(severity ? `! ${period}` : period))
      .child(div().font_semibold().text_color(labelColor).child(`${remaining}%`)))
    .child(div().h(4).rounded(2).bg(t.input).overflow_hidden()
      .when(remaining > 0, track => track.child(div().h_full().w(BAR_WIDTH * remaining / 100).rounded(2).bg(color))));
}

export default class ZaiQuota extends View {
  init(_props, cx) {
    this.limits = [];
    this.pending = false;
    this.message = "Loading quota";
    if (checking()) return;

    this.refresh(cx);
    cx.timer.every(REFRESH_MS, timerCx => this.refresh(timerCx));
  }

  refresh(cx) {
    if (this.pending) return;
    this.pending = true;
    cx.spawn(async taskCx => {
      try {
        const { key, error } = await loadApiKey({ appDir: appHome(), userDir: home(), readTextFile, readEnv });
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
    const hasQuota = this.limits.length > 0;
    const stale = hasQuota && Boolean(this.message);
    const label = hasQuota ? (stale ? "Z.ai*" : "Z.ai") : "Z.ai —";
    const tooltip = stale ? `${this.message}. Showing the last reading.` : this.message || "Remaining Z.ai Coding Plan quota. Click to refresh.";

    return h_flex().id("zai-quota").size_full().justify_end().items_center().px(12).gap(9)
      .bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer()
      .tooltip(tooltip).on_click((_event, cx) => this.refresh(cx))
      .child(div().flex_none().font_semibold().text_size(11).text_color(this.message ? t.dim : t.muted).child(label))
      .children(this.limits.map(limit => quotaBar(t, limit, stale)));
  }
}
