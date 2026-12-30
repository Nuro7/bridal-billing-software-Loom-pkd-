export interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

const pendingActions = new Map<string,string>();

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const { idempotencyKey, headers, ...rest } = options;
  const actionFingerprint = idempotencyKey ? `${rest.method ?? "GET"}:${path}:${typeof rest.body === "string" ? rest.body : ""}` : null;
  const stableKey = actionFingerprint ? pendingActions.get(actionFingerprint) ?? idempotencyKey : undefined;
  if (actionFingerprint && stableKey) pendingActions.set(actionFingerprint,stableKey);
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      ...(rest.body && !(rest.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...(stableKey ? { "Idempotency-Key": stableKey } : {}),
      ...headers,
    },
    ...rest,
  });

  if (!res.ok) {
    if (actionFingerprint && res.status < 500) pendingActions.delete(actionFingerprint);
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as ApiErrorBody;
      if (body.error?.message) msg = body.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  const result = await res.json() as T;
  if (actionFingerprint) pendingActions.delete(actionFingerprint);
  return result;
}

const wholeRupees = new Intl.NumberFormat("en-IN", {style:"currency", currency:"INR", minimumFractionDigits:0});
const fractionalRupees = new Intl.NumberFormat("en-IN", {style:"currency", currency:"INR", minimumFractionDigits:2});
const dateFormat = new Intl.DateTimeFormat("en-IN", {dateStyle:"medium", timeZone:"Asia/Kolkata"});
const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Kolkata"});

export function fmtINR(paise: number | string | null | undefined, fallback = "Unallocated"): string {
  if (paise === null || paise === undefined) return fallback;
  const n = typeof paise === "string" ? Number(paise) : paise;
  if (!Number.isFinite(n)) return fallback;
  return (n % 100 === 0 ? wholeRupees : fractionalRupees).format((n || 0) / 100);
}

export function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  return dateFormat.format(new Date(value));
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return dateTimeFormat.format(new Date(value));
}
