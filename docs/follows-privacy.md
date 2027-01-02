# Following and privacy

This release pairs with the frontend feat/follows-privacy branch. Deploy the backend first. Run node scripts/community-indexes.js with the trusted deployment DATABASE configuration to create Follow and Block indexes. The existing MongoDB replica set supports relationship transactions.

Follow records are unique by follower and following IDs and have pending or accepted state. Existing account defaults accept new followers automatically. Approval mode applies to new requests. Switching modes keeps existing accepted follows and pending requests. Reject, cancel and removal delete the relationship, permitting a fresh request later. Blocking deletes both directions and pending requests. Unblocking restores no relationships. Relationship writes lock both user records in stable ID order to serialize concurrent block, follow and approval decisions.

The /api/v1/social API exposes summary counts, audience-protected lists, the signed-in user's incoming requests and block list, and authenticated actions. Self-actions and invalid IDs are rejected. Counts include accepted relationships to active accounts only. List visibility also governs count visibility. Owners can always view their own data.

Existing public and only_me preferences retain their meanings. New followers audience requires an accepted incoming follow. Friends requires accepted follow edges in both directions. Shared socialAccess helpers enforce audiences in profile and collection endpoints. Profile collections use independent paginated queries with six-card previews and pages of 24. The owner identity is included in authorized collection responses.

Public discussion ratings and text from blocked users have a viewer-specific blocked marker for the reveal UI. This is a reading preference for public content. Protected profile collections still require server authorization. New replies and reactions across a block are rejected. Blocks suppress social notifications. Follow notifications reuse the existing notification store and polling transport.

No private account visibility is inferred from staff role. Future feeds can query accepted follow edges and reuse canView. Group membership will require its own authorization model.

Local tests use mocked database models. A live replica-set concurrency and migration check is still needed before production rollout. No historical friendships are inferred or backfilled.
## Profile collections and rated movies update

Profile Activity now includes a paginated Rated movies subsection independent of the recent-activity limit. The authorized collection endpoint accepts `rated`, filters movies with a saved rating, returns the rating and date, and uses activityPrivacy. Favorites and watchlist remain independently paginated.

Friends visibility now means two accepted follow edges (mutual follows). Pending or one-way follows do not qualify. Blocking revokes access. Owners retain access to their own collections. No additional friendship records or migration are needed; existing Follow indexes cover both directions.

New/missing favoritesPrivacy and watchlistPrivacy default to only_me. Explicit existing choices remain unchanged. Public activity filters favorite/watchlist events by their respective audience. Profile endpoints no longer embed raw library documents; personal notes and internal library ownership fields are excluded from shared responses.

Deployment: backend first, then frontend. Tests intentionally not run at the user's request.

### Rated shows and comments

The rated collection now accepts type=movie (default) or type=tv, under the same activityPrivacy authorization. It joins the owner's live top-level comments for the current page in one bounded aggregate query, matches both media ID and media type, and returns only comment text, spoiler flag, date and ID. Personal notes and replies are excluded. Tests skipped per user instruction.
