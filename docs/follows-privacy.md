# Following and privacy

This release pairs with the frontend feat/follows-privacy branch. Deploy the backend first. Run node scripts/community-indexes.js with the trusted deployment DATABASE configuration to create Follow and Block indexes. The existing MongoDB replica set supports relationship transactions.

Follow records are unique by follower and following IDs and have pending or accepted state. Existing account defaults accept new followers automatically. Approval mode applies to new requests. Switching modes keeps existing accepted follows and pending requests. Reject, cancel and removal delete the relationship, permitting a fresh request later. Blocking deletes both directions and pending requests. Unblocking restores no relationships. Relationship writes lock both user records in stable ID order to serialize concurrent block, follow and approval decisions.

The /api/v1/social API exposes summary counts, audience-protected lists, the signed-in user's incoming requests and block list, and authenticated actions. Self-actions and invalid IDs are rejected. Counts include accepted relationships to active accounts only. List visibility also governs count visibility. Owners can always view their own data.

Existing public and only_me preferences retain their meanings. New followers audience requires an accepted incoming follow. Legacy friends remains private to others until the owner explicitly changes it. Shared socialAccess helpers enforce audiences in profile and collection endpoints. Profile collections use independent paginated queries with six-card previews and pages of 24. The owner identity is included in authorized collection responses.

Public discussion ratings and text from blocked users have a viewer-specific blocked marker for the reveal UI. This is a reading preference for public content. Protected profile collections still require server authorization. New replies and reactions across a block are rejected. Blocks suppress social notifications. Follow notifications reuse the existing notification store and polling transport.

No private account visibility is inferred from staff role. Future feeds can query accepted follow edges and reuse canView. Group membership will require its own authorization model.

Local tests use mocked database models. A live replica-set concurrency and migration check is still needed before production rollout. No historical friendships are inferred or backfilled.
