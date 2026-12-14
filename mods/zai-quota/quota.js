const periods = [
  { period: "5h", unit: 3, number: 5 },
  { period: "7d", unit: 6, number: 1 },
];

export function parseQuota(payload) {
  const limits = payload?.data?.limits;
  if (payload?.success === false || !Array.isArray(limits)) return [];

  return periods.flatMap(({ period, unit, number }) => {
    const limit = limits.find(row =>
      (row?.type === "CREDIT_LIMIT" || row?.type === "TOKENS_LIMIT") &&
      row.unit === unit && row.number === number && Number.isFinite(row.percentage)
    );
    if (!limit) return [];

    const used = Math.min(100, Math.max(0, limit.percentage));
    const quota = { period, remaining: Math.round(100 - used) };
    const resetAt = limit.nextResetTime;
    if (Number.isSafeInteger(resetAt) && resetAt > 0 && Number.isFinite(new Date(resetAt).getTime())) {
      quota.resetAt = resetAt;
    }
    return [quota];
  });
}

function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h` + (minutes % 60 ? ` ${minutes % 60}m` : "");
  return `${Math.floor(hours / 24)}d` + (hours % 24 ? ` ${hours % 24}h` : "");
}

export function showCountdowns(limits, pinned, hovered, now) {
  return (pinned || hovered || limits.some(limit => limit.remaining < 20))
    && limits.some(limit => limit.resetAt > now);
}

export function resetInfo(limit, now) {
  if (!(limit?.resetAt > now)) return { local: "", countdown: "" };
  const date = new Date(limit.resetAt);
  const pad = n => String(n).padStart(2, "0");
  const day = `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  return {
    local: `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
    countdown: duration(limit.resetAt - now),
  };
}

export function quotaSeverity(remaining) {
  if (remaining === 0) return 3;
  if (remaining <= 5) return 2;
  return remaining <= 20 ? 1 : 0;
}

export function getQuotaAlerts(limits, previous) {
  return limits.filter(({ period, remaining }) => quotaSeverity(remaining) > (previous[period] ?? 0));
}
