# Scout social experience

Deploy this backend alongside the matching frontend pull request. Existing accounts
and library records need no inferred watched history. Custom-list writes use a
MongoDB transaction for the 100-list owner limit and revision checks for concurrent
entry changes. List entries are capped at 500 per list to bound document size.
List visibility is checked against current account status, accepted follows and
blocks. Spotlight stores a UTC-day lineup with a 14-day cooldown and distinct
creators; selection does not use engagement.

Set the optional server-only TMDB_ACCESS_TOKEN for cached provider popularity on
new entries. When unavailable, existing cached media popularity or zero is used;
old entry scores are snapshots, not live catalog rankings. Keep ABLY_API_KEY and
the existing messaging setup unchanged. Message edits, deletion tombstones and
retry IDs are durable; realtime events carry metadata rather than message text.
Conversation themes are viewer-specific. Activity is filtered by privacy before
pagination.

## Release checklist (deferred at owner's request)
- Run tests and lint against the final commit; verify MongoDB indexes and
  transactions on a replica set, including concurrent list creation and retries.
- Verify blocks, privacy transitions, direct links, staff report access and
  retention. Verify live Ably token scope/renewal, offline catch-up and outbox
  recovery. Measure online end-to-end latency with two real sessions.
- Deploy backend first; then deploy matching frontend after acceptance review.
- Do not infer the five-second target from unit/mocked tests.
