# Performance rollout

This change reduces avoidable request work and adds opt-in sampled request duration logs. No production latency benchmark has been performed.

## Deploy
- Deploy the backend before the frontend. The new mention endpoint, notification type and explicit reaction state support are backward compatible with older clients.
- Run the existing community-indexes script against the intended database before enabling the new client. It now includes the partial unique reply retry-ID index. Never run against an unidentified database.
- New sign-ups explicitly initialize favorites and watchlist as public. Existing records and schema defaults remain unchanged, including legacy private accounts with missing fields. No privacy migration is needed.
- Set SCOUT_PERFORMANCE_LOG=1 only during a controlled measurement window. It samples 5% of API responses, recording method, static route template, group, status and elapsed milliseconds. It does not log arguments, identities or request contents. Disable after measuring.

## Request investigation
| Area | Change | Remaining measurements/work |
| --- | --- | --- |
| Authentication and middleware | Sample request timing | Measure cold/warm connection establishment, rate limiter, token verification, region and pool wait |
| Follows | Client updates shared edge/count now; existing transactional checks remain | Compare social summary lookup and edge transaction plans, concurrency and account sizes |
| Profile | Bounded aggregation results for owner stats; optional public activity preview omitted by new frontend | Explain facet, verify large-account performance and optimize timeline cursor/parallel reviews |
| Library | Existing shared membership cache retained | Replace capped whole-library reads with paginated cards and bulk membership queries; regression test older records |
| Discussions | Existing rating and thread data shared in client; explicit desired-state reactions, bounded mentions search | Measure aggregation and pagination, add durable retry/optimistic review drafts |
| Lists | Local reversible edits | Measure large-list updates and provider popularity calls |
| Notifications | Historical pages no longer poll | Measure event delivery, reconnect and per-tab rate |
| Messaging | Existing SSE and reconciliation retained | Verify connected latency, cross-device and real provider quota |
| Media/search | Smaller profile requests and conditional fallback | Measure actual provider latency, payload and search request fan-out |
| Admin | Existing authority checks retained | Profile directories, report queue and pagination |

## Validation
Use authorized test accounts and a replica set. Reproduce follow, media, profile and mentions with cold and warm sessions, 0/100/1000/5000 library items, English/Arabic, throttled mobile, and desktop. Compare sampled API p50/p95, request counts, network bytes, LCP/INP/CLS. Keep timing measurements free of account and content identifiers. Targets include visible feedback p95 under 100 ms and online message delivery under five seconds for 99% of connected messages. Those are acceptance targets, not measured results.

Mention syntax is limited to ten distinct valid handles per comment. Notifications share a unique source/recipient key. Replies additionally accept a client retry ID scoped to the author and root discussion, and targeted reply IDs must belong to that discussion. New notifications from mentions use the existing notification delivery mechanism.
