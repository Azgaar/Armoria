// Aggregate activity and resource timings, never COAs, seeds, filenames or full URLs.
type Activity = "generated" | "url_updates" | "fmg_syncs" | "export_attempts";
type Counts = Record<string, number>;
type Tracker = {track: (name: string, data: Record<string, string | number>) => unknown};
type Resource = Pick<PerformanceResourceTiming, "name" | "transferSize" | "decodedBodySize" | "workerStart">;

export function entrySource(search: string): string {
  const params = new URLSearchParams(search);
  if (params.get("from") === "FMG") return "fmg";
  if (params.has("coa")) return "coa_link";
  if (params.has("seed")) return "seed_link";
  return "gallery";
}

export class UsageCounts {
  private counts: Counts = {};

  add(key: string, amount = 1): void {
    this.counts[key] = (this.counts[key] || 0) + amount;
  }

  resource(entry: Resource, origin: string): void {
    let url: URL;
    try {
      url = new URL(entry.name);
    } catch {
      return;
    }
    // Excludes analytics itself, external fonts, blob exports and data URLs.
    if (!/^https?:$/.test(url.protocol) || url.origin !== origin) return;
    const path = url.pathname;
    const kind = /\/api(?:\/|$)/.test(path)
      ? "api"
      : /\/charges\//.test(path)
        ? "charges"
        : /\/(?:__data\.json|__route\.js)$/.test(path) || path.endsWith(".html") || path.endsWith("/")
          ? "page_data"
          : "assets";
    this.add(`resources_${kind}`);
    this.add("transfer_bytes", entry.transferSize);
    // A service worker may itself fetch from the network. Zero transfer is not a CDN hit metric.
    if (entry.workerStart > 0) this.add("service_worker_resources");
    else if (entry.transferSize > 0) this.add("network_resources");
    else if (entry.decodedBodySize > 0) this.add("local_cache_resources");
    else this.add("unknown_delivery_resources");
  }

  take(): Counts {
    const counts = this.counts;
    this.counts = {};
    return counts;
  }
}

let active: UsageCounts | undefined;

// No-op on the server and in development; generation also runs in the API renderer.
export function countUsage(activity: Activity): void {
  active?.add(activity);
}

export function startUsageTracking(): void {
  if (active || typeof window === "undefined") return;
  if (!["armoria.azgaarsfmg.com", "armoria.vercel.app", "azgaar.github.io"].includes(location.hostname)) return;
  const counts = (active = new UsageCounts());
  const source = entrySource(location.search);
  let since = performance.now();
  counts.add("opens");
  let observer: PerformanceObserver | undefined;
  try {
    observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) counts.resource(entry as PerformanceResourceTiming, location.origin);
    });
    observer.observe({type: "resource", buffered: true});
  } catch {
    // Activity counters still work when resource timing is unavailable.
  }

  function flush() {
    for (const entry of observer?.takeRecords() || []) counts.resource(entry as PerformanceResourceTiming, location.origin);
    const tracker = (window as Window & {umami?: Tracker}).umami;
    const data = counts.take();
    const now = performance.now();
    const seconds = Math.round((now - since) / 1000);
    since = now;
    if (!tracker || !Object.keys(data).length) return;
    try {
      // Analytics failure must not affect editing. No retries or per-resource events.
      void Promise.resolve(tracker.track("usage_summary", {schema: 1, source, seconds, ...data})).catch(() => {});
    } catch {
      // Blocked or unavailable analytics is optional.
    }
  }

  window.setInterval(flush, 60_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
}
