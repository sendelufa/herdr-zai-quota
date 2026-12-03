import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, checking, exec, home, readTextFile, theme, window } from "herdr";
import { loadApiKey } from "./credentials.js";
import { parseQuota } from "./quota.js";

const QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";
const REFRESH_MS = 60_000;

async function readEnv(name) {
  const options = { timeout: 5000 };
  const result = window()?.platform === "windows"
    ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::Write([Environment]::GetEnvironmentVariable('${name}'))`], options)
    : await exec("printenv", [name], options);
  return result.code === 0 ? result.stdout : null;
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
    const quota = this.limits.map(({ period, remaining }) => `${period} ${remaining}%`).join(" · ");
    const stale = quota && this.message;
    const label = quota ? `Z.ai left ${quota}${stale ? " *" : ""}` : "Z.ai —";
    const tooltip = stale ? `${this.message}. Showing the last reading.` : this.message || "Remaining Z.ai Coding Plan quota";

    return h_flex().size_full().justify_end().items_center().px(14)
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8)
      .child(div().id("zai-quota").text_color(this.message ? t.dim : t.muted)
        .tooltip(tooltip).on_click((_event, cx) => this.refresh(cx)).child(label));
  }
}
