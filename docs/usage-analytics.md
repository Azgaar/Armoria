# Armoria usage diagnostics

The Umami script excludes query strings and hashes. Editing `?coa=...` must not
create page views or send the emblem, seed, or FMG session parameters to analytics.
Tracking is restricted to the production hostnames; the activity collector also
stays disabled in development builds.

The `usage_summary` custom event sends numeric **deltas**, once per minute while
there is activity, and on hiding/leaving the page. It does not send an event per
edit or per request. In Umami, select this event and inspect its properties:

| Property                     | Meaning                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `schema`                     | Payload version, initially 1                                                    |
| `source`                     | Initial entry: `fmg`, `coa_link`, `seed_link`, or `gallery`                     |
| `seconds`                    | Wall-clock seconds since the preceding flush                                    |
| `opens`                      | One per document startup                                                        |
| `generated`                  | Local generator invocations, including automatic gallery generation             |
| `url_updates`                | COA URL update attempts, including returning to the gallery                     |
| `fmg_syncs`                  | Emblem updates posted back to FMG                                               |
| `export_attempts`            | Calls to download, not guaranteed completed downloads                           |
| `resources_charges`          | Same-origin charge resource loads                                               |
| `resources_api`              | Same-origin `/api` resource loads                                               |
| `resources_page_data`        | Same-origin page/data loads (directory URLs, HTML, `__data.json`, `__route.js`) |
| `resources_assets`           | Other same-origin resource loads                                                |
| `transfer_bytes`             | Sum of browser-reported transferred bytes                                       |
| `network_resources`          | Non-service-worker resources with a positive transfer size                      |
| `local_cache_resources`      | Non-service-worker resources with a decoded body but zero transferred bytes     |
| `service_worker_resources`   | Resources handled by a service worker, which may itself use the network         |
| `unknown_delivery_resources` | Resources with neither reported transferred bytes nor decoded body size         |

Missing counters mean zero. Sum numeric values rather than counting summary events.
Compare `url_updates` with `resources_page_data` to investigate navigation requests,
and `generated` with `resources_charges` and `network_resources` to investigate
generation versus asset loading. Resource groups are URL-path heuristics; no paths
or query parameters are included in event data.

These are browser observations, **not hosting billing totals**. Initial document
navigation, bots, API-only clients, cross-origin resources, and the service
worker's internal fetches are not counted. Buffered resource entries include early
page assets where supported. Browser timing cannot distinguish CDN hits from CDN
misses; a CDN hit is still a network request. Service-worker delivery does not
prove that the network was avoided. Unloads, blocked analytics, or unavailable
resource timing can lose observations. There are no retries or persistent queues.

Validation: `node --test tests/usage.test.mjs`, `npm run check`, and the existing
generation and FMG-sync regression suites. The hosted tracker should also be
checked after deployment: editing should produce no extra page views, and a minute
of activity should produce one summary with counters rather than full URLs.
