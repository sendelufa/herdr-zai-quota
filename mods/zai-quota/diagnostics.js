import { parseQuota } from "./quota.js";

const LOG_LIMIT = 12;

function serviceError(code) {
  if (code === 401 || code === 403) return `Z.ai rejected the API key (${code})`;
  if (code === 429) return "Z.ai rate-limited the quota request (429)";
  if (code >= 500) return `Z.ai server error (${code})`;
  return code ? `Z.ai quota request failed (${code})` : "Z.ai rejected the quota request";
}

export async function requestQuota(request) {
  let response;
  try {
    response = await request();
  } catch (error) {
    const timeout = /timed?\s*out|timeout/i.test(error?.message ?? String(error));
    return { error: timeout ? "Request to api.z.ai timed out" : "Could not reach api.z.ai" };
  }
  if (!response.ok) return { error: serviceError(response.status) };

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { error: "Z.ai returned invalid JSON" };
  }
  const code = /^\d{3}$/.test(String(payload?.code)) ? Number(payload.code) : 0;
  if (payload?.success === false || code >= 400) return { error: serviceError(code >= 400 ? code : 0) };
  if (!Array.isArray(payload?.data?.limits)) return { error: "Z.ai returned an unexpected quota format" };

  const limits = parseQuota(payload);
  return limits.length ? { limits } : { error: "Z.ai returned no Coding Plan quota windows" };
}

export function appendDiagnostic(entries, level, message, time) {
  const last = entries[0];
  const repeated = last?.level === level && last.message === message;
  return [{ level, message, time, count: repeated ? last.count + 1 : 1 },
    ...entries.slice(repeated ? 1 : 0)].slice(0, LOG_LIMIT);
}

export function formatDiagnostic({ level, message, time, count }) {
  return `${time.slice(0, 19).replace("T", " ")} UTC  ${level}  ${message}${count > 1 ? ` ×${count}` : ""}`;
}
