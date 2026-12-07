// Fixed messages only: Google errors and request bodies can contain credentials.
export class ReconnectGoogleCalendar extends Error {}

export async function googleJson(url: string, init: RequestInit, deadline: number): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Google Calendar unavailable");
    let delay = 250 * 2 ** attempt + Math.floor(Math.random() * 100);
    let response: Response | undefined;
    let data;
    try {
      response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(Math.min(5000, remaining)) });
      data = await response.json();
    } catch {
      if (response?.ok) throw new Error("Incomplete Google response");
      // Network errors and non-JSON error responses use the same retry policy.
    }
    if (response?.ok) return data;
    const status = response?.status;
    const reasons = data?.error?.errors;
    const rateLimited = status === 429 || (status === 403 && Array.isArray(reasons) &&
      reasons.some(item => ["rateLimitExceeded", "userRateLimitExceeded"].includes(item?.reason)));
    if (!rateLimited && (status === 401 || status === 403 || data?.error === "invalid_grant")) {
      throw new ReconnectGoogleCalendar();
    }
    if (status !== undefined && !rateLimited && (status < 500 || status > 599)) throw new Error("Google request failed");
    const hint = response?.headers?.get("retry-after");
    if (hint) {
      const wait = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
      if (!Number.isNaN(wait)) delay = Math.max(delay, wait);
    }
    // Leave longer Retry-After intervals to a later sync.
    if (attempt >= 2 || delay > 2000 || Date.now() + delay >= deadline) throw new Error("Google Calendar unavailable");
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
