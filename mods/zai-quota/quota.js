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
    return [{ period, remaining: Math.round(100 - used) }];
  });
}

export function quotaSeverity(remaining) {
  if (remaining === 0) return 3;
  if (remaining <= 5) return 2;
  return remaining <= 20 ? 1 : 0;
}

export function getQuotaAlerts(limits, previous) {
  return limits.filter(({ period, remaining }) => quotaSeverity(remaining) > (previous[period] ?? 0));
}
