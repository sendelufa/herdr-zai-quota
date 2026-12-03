import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, notify, props, readTextFile, theme, window } from "herdr";
import { loadApiKey } from "./credentials.js";
import { getQuotaAlerts, parseQuota, quotaSeverity } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;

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

function quotaBar(t, { period, remaining }, stale, compact = false) {
  const severity = quotaSeverity(remaining);
  const color = stale ? t.dim : [t.accent, t.ansi3, t.ansi1, t.ansi1][severity];
  const labelColor = stale ? t.dim : severity ? color : t.foreground;
  const width = compact ? 72 : 130;
  const periodLabel = compact ? period : period === "5h" ? "5-hour" : "Weekly";

  return v_flex().flex_none().w(width).gap(compact ? 2 : 6)
    .child(h_flex().justify_between().items_center()
      .child(div().text_size(compact ? 10.5 : 11).text_color(severity ? labelColor : t.muted)
        .child(severity ? `! ${periodLabel}` : periodLabel))
      .child(div().font_semibold().text_size(compact ? 10.5 : 16).text_color(labelColor).child(`${remaining}%`)))
    .child(div().h(compact ? 4 : 6).rounded(3).bg(t.input).overflow_hidden()
      .when(remaining > 0, track => track.child(div().h_full().w(width * remaining / 100).rounded(3).bg(color))));
}

function cardButton(t, id, label, symbol, action) {
  return h_flex().id(id).size(24).items_center().justify_center().rounded(6)
    .text_size(16).text_color(t.muted).cursor_pointer().tooltip(label)
    .hover(style => style.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(action).child(symbol);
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

  renderCard(t, overlay) {
    const stale = Boolean(this.message && this.limits.length);

    return v_flex().w_full().p(14).gap(10)
      .child(h_flex().items_center().gap(4)
        .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Z.ai Quota"))
        .child(cardButton(t, "quota-refresh", "Refresh quota", "↻", (_event, cx) => this.refresh(cx)))
        .child(cardButton(t, "quota-close", "Close", "×", () => closeOverlay(overlay))))
      .when(Boolean(this.limits.length), el => el.child(h_flex().gap(14)
        .children(this.limits.map(limit => quotaBar(t, limit, stale)))))
      .when(Boolean(this.message), el => el.child(div().text_size(11).text_color(t.muted)
        .child(stale ? `${this.message}. Showing the last reading.` : this.message)));
  }

  renderInline(t) {
    const hasQuota = this.limits.length > 0;
    const stale = hasQuota && Boolean(this.message);
    const label = hasQuota ? (stale ? "Z.ai*" : "Z.ai") : "Z.ai —";
    const tooltip = stale ? `${this.message}. Showing the last reading.` : this.message || "Remaining Z.ai Coding Plan quota. Click to refresh.";

    return h_flex().id("zai-quota").size_full().justify_end().items_center().px(12).gap(9)
      .bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer()
      .tooltip(tooltip).on_click((_event, cx) => this.refresh(cx))
      .child(div().flex_none().font_semibold().text_size(11).text_color(this.message ? t.dim : t.muted).child(label))
      .children(this.limits.map(limit => quotaBar(t, limit, stale, true)));
  }

  render() {
    const t = theme();
    const overlay = props()?.overlay;
    return overlay ? this.renderCard(t, overlay) : this.renderInline(t);
  }
}
