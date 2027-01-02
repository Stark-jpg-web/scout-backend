# Performance rollout

This change reduces avoidable request work and adds opt-in sampled request duration logs. No production latency benchmark has been performed.

## Deploy
- Deploy the backend before the frontend. The new mention endpoint, notification type and explicit reaction state support are backward compatible with older clients.
- Run the existing community-indexes script against the intended database before enabling the new client. It includes the partial unique reply retry-ID index and the user + _id library cursor index. Never run against an unidentified database.
- New sign-ups explicitly initialize favorites and watchlist as public. Existing records and schema defaults remain unchanged, including legacy private accounts with missing fields. No privacy migration is needed.
- Set SCOUT_PERFORMANCE_LOG=1 only during a controlled measurement window. It samples 5% of API responses, recording method, static route template, group, status and elapsed milliseconds. It does not log arguments, identities or request contents. Disable after measuring.

## Request investigation
| Area | Change | Remaining measurements/work |
| --- | --- | --- |
| Authentication and middleware | Sample request timing | Measure cold/warm connection establishment, rate limiter, token verification, region and pool wait |
| Follows | Client updates shared edge/count now; existing transactional checks remain | Compare social summary lookup and edge transaction plans, concurrency and account sizes |
| Profile | Bounded aggregation results for owner stats; optional public activity preview omitted by new frontend | Explain facet, verify large-account performance and optimize timeline cursor/parallel reviews |
| Library | Cursor-based 500-row compact membership projections; 24-card server-filtered collection pages; old endpoint preserved for old clients | Explain indexes with large accounts; card offset paging and unanchored title search remain bounded but can get slower at deep offsets |
| Discussions | Existing rating and thread data shared in client; explicit desired-state reactions, bounded mentions search | Measure aggregation and pagination; reply retry IDs persist in drafts and pending review/reply previews reconcile with canonical responses |
| Lists | Local reversible edits and immediate pending title-add status | Measure large-list updates and provider popularity calls |
| Notifications | Historical pages no longer poll | Measure event delivery, reconnect and per-tab rate |
| Messaging | Existing SSE and reconciliation retained | Verify connected latency, cross-device and real provider quota |
| Media/search | Smaller profile requests and conditional fallback | Measure actual provider latency, payload and search request fan-out |
| Admin | Existing authority checks retained | Profile directories, report queue and pagination |

## Validation
Use authorized test accounts and a replica set. Reproduce follow, media, profile and mentions with cold and warm sessions, 0/100/1000/5000 library items, English/Arabic, throttled mobile, and desktop. Compare sampled API p50/p95, request counts, network bytes, LCP/INP/CLS. Keep timing measurements free of account and content identifiers. Targets include visible feedback p95 under 100 ms and online message delivery under five seconds for 99% of connected messages. Those are acceptance targets, not measured results.

Mention syntax is limited to ten distinct valid handles per comment. Notifications share a unique source/recipient key. Replies additionally accept a client retry ID scoped to the author and root discussion, and targeted reply IDs must belong to that discussion. New notifications from mentions use the existing notification delivery mechanism.


## Follow-up implementation and audit boundaries

The first collection card page no longer depends on the entire library membership response. The new membership projection excludes snapshots, notes and timestamps, and cursor pagination continues until no further records exist. The existing client cache stays viewer-scoped and is cleared on logout. New clients use the projected view; legacy clients still receive the original capped response. Card queries are bounded and support the existing collection filters and sorts server-side. The card list is separately invalidated after writes/import/undo.

Reversible operations use desired state and local feedback where the client has sufficient authoritative state. Do not optimistically grant visibility, unblock access, accept message requests, issue tokens, resolve reports, change password, or claim that a write was persisted. Those actions need confirmation. Review/reply pending previews are visibly unconfirmed, retain drafts on error, and use the canonical server response on success. List adds show a pending status without fabricating a durable entry ID; privacy changes remain server-confirmed. Existing favorable writes, ratings, watched, reactions, follows, messages and read-state handling should continue to use their existing feedback paths.

Unit tests verify membership projection, cursor, card filters and bounded paging. Frontend tests simulate 1,201 titles across three requests. These demonstrate removal of the 1,000-item client cap, not real database latency or production throughput. Live database explain plans and actual cold/warm route p50/p95 remain deployment measurements, not claims of speedup. ESLint has zero errors; existing operational console warnings are retained.
