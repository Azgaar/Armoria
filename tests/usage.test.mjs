import assert from "node:assert/strict";
import {test} from "node:test";
import {UsageCounts, countUsage, entrySource, startUsageTracking} from "../src/lib/scripts/usage.ts";

test("entry source is a fixed label, never a COA, seed or arbitrary from value", () => {
  assert.equal(entrySource("?from=FMG&coa=private&session=secret"), "fmg");
  assert.equal(entrySource("?coa=private"), "coa_link");
  assert.equal(entrySource("?seed=private"), "seed_link");
  assert.equal(entrySource("?from=private"), "gallery");
});

test("resource delivery separates network, local cache, service worker and unknown", () => {
  const counts = new UsageCounts();
  const origin = "https://armoria.azgaarsfmg.com";
  const resource = (path, transferSize, decodedBodySize, workerStart = 0) =>
    counts.resource({name: origin + path, transferSize, decodedBodySize, workerStart}, origin);
  resource("/charges/lion.svg", 500, 1200);
  resource("/charges/lion.svg", 0, 1200);
  resource("/api?coa=private", 300, 1000);
  resource("/__data.json?coa=private", 200, 500);
  resource("/_app/a.js", 0, 1000, 1);
  resource("/failed.svg", 0, 0);
  for (const name of ["https://stats.barrulus.com/api/send", "blob:private", "data:private", "invalid"])
    counts.resource({name, transferSize: 500, decodedBodySize: 1000, workerStart: 0}, origin);
  assert.deepEqual(counts.take(), {
    resources_charges: 2,
    transfer_bytes: 1000,
    network_resources: 3,
    local_cache_resources: 1,
    resources_api: 1,
    resources_page_data: 1,
    resources_assets: 2,
    service_worker_resources: 1,
    unknown_delivery_resources: 1
  });
  assert.deepEqual(counts.take(), {});
});

test("edits are batched, resource records drained, and missing or failed analytics stays optional", () => {
  startUsageTracking(); // server: no browser required
  countUsage("generated");
  const events = [];
  const listeners = {};
  let interval, callback;
  let pending = [];
  const originals = Object.fromEntries(
    ["window", "document", "location", "PerformanceObserver"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  );
  try {
    globalThis.location = new URL("https://armoria.azgaarsfmg.com/?from=FMG&coa=private");
    globalThis.document = {visibilityState: "hidden", addEventListener: (name, fn) => (listeners[name] = fn)};
    globalThis.window = {
      umami: {track: (name, data) => events.push({name, data})},
      setInterval: (fn, delay) => {
        assert.equal(delay, 60_000);
        interval = fn;
      },
      addEventListener: (name, fn) => (listeners[name] = fn)
    };
    globalThis.PerformanceObserver = class {
      constructor(fn) {
        callback = fn;
      }
      observe(options) {
        assert.deepEqual(options, {type: "resource", buffered: true});
      }
      takeRecords() {
        const records = pending;
        pending = [];
        return records;
      }
    };
    startUsageTracking();
    for (let i = 0; i < 100; i++) countUsage("url_updates");
    countUsage("generated");
    callback({
      getEntries: () => [{name: location.origin + "/charges/a.svg", transferSize: 400, decodedBodySize: 500, workerStart: 0}]
    });
    assert.equal(events.length, 0);
    interval();
    assert.equal(events.length, 1);
    assert.equal(events[0].name, "usage_summary");
    assert.equal(events[0].data.url_updates, 100);
    assert.equal(events[0].data.generated, 1);
    assert.equal(events[0].data.source, "fmg");
    assert.equal(events[0].data.network_resources, 1);
    assert.ok(!JSON.stringify(events).includes("private"));
    pending = [{name: location.origin + "/api?coa=private", transferSize: 800, decodedBodySize: 1000, workerStart: 0}];
    listeners.visibilitychange();
    listeners.pagehide();
    assert.equal(events.length, 2); // pagehide doesn't duplicate the hidden flush
    assert.equal(events[1].data.resources_api, 1);
    assert.equal(events[1].data.url_updates, undefined); // delta, not cumulative
    window.umami = undefined;
    countUsage("generated");
    interval();
    window.umami = {
      track() {
        throw new Error("blocked");
      }
    };
    countUsage("export_attempts");
    assert.doesNotThrow(interval);
  } finally {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
