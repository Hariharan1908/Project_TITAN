export const API_BASE = (import.meta.env?.VITE_API_BASE || "http://127.0.0.1:8000").replace(/\/$/, "");

type Options = { init?: RequestInit; timeoutMs: number; signal?: AbortSignal };

/** Calls the local backend with a deadline and turns every failure into a readable Error. */
export async function api(path: string, { init, timeoutMs, signal }: Options): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel);
  try {
    const response = await fetch(API_BASE + path, { ...init, signal: controller.signal });
    const data: unknown = await response.json().catch(() => null);
    const object = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
    if (!response.ok) {
      const detail = object?.detail;
      throw new Error(typeof detail === "string" ? detail : `Request failed (${response.status}).`);
    }
    if (!object) throw new Error("The backend sent an invalid response.");
    return object;
  } catch (error) {
    if (timedOut) throw new Error("The request timed out. Please try again.");
    if (signal?.aborted) throw new Error("Cancelled.");
    if (error instanceof TypeError) throw new Error("Cannot reach the TITAN backend. Check that it is running.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
