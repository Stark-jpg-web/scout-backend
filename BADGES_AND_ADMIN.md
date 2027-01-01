# Scout badges and administration

AI and RAG remain deferred. This release adds badge collections, Founding 50, manual Scout’s Family awards, role-aware moderation, recovery, audit records, and persistent transactional email variants.

## Give Scout’s Family in MongoDB Compass

Only a database operator can grant this badge. No API, signup field, achievement, or admin-dashboard button awards it. Equipping an existing award uses the normal authenticated endpoint.

1. Open the Scout database, then `users`.
2. Find the intended account with `{ "username": "their_username" }`. Check its identity before editing.
3. Add this object to the existing `badges` array, preserving all other badges. Use Compass’s **Date** type for `awardedAt` and set it to the current date.

```json
{
  "key": "scouts-family",
  "awardedAt": { "$date": "2026-12-31T00:00:00.000Z" }
}
```

The Extended JSON example illustrates a BSON date; replace the date with the award time. In the visual editor, create an object with a String `key` and Date `awardedAt`. Add it once per user. Save the document. The user can open **Profile → Badges** and equip **Scout’s Family**. To display it immediately, also set `equippedBadge` to the String `scouts-family`. Removing the award from `badges` revokes its display even if `equippedBadge` still contains the key.

Do not change `role`, `sessionVersion`, password fields, or the campaign counter when granting a family badge. This badge grants no permissions and stays hidden from members who do not have it.

## Other badge rules

- `scout`: awarded once by `npm run badges:setup` to the verified designated developer account. It stays bound to that database ID, does not grant permissions, and can be unequipped. Running the migration again preserves the member’s equipped choice.
- `early-bird`: after launch, the first 50 verified new registrations receive editions 1–50. A transaction updates both campaign and user. Existing accounts are excluded. Deletion never returns a slot. `npm run badges:setup -- --launch` initializes the campaign once and preserves the original start date on reruns. Run it after deployment and controlled signup testing.
- `admin`: available only while the database role is `admin` or `owner`. Role removal immediately revokes the badge and sessions. Existing staff can equip it from Badges; new staff receive it as their default if no badge is equipped.
- Achievements refresh when the member opens their badge collection, using distinct library documents and non-deleted reviews. Movie Buff = 25 movie ratings; Binge Watcher = 10 show ratings; Critic = 25 published reviews; Collector = 100 distinct saved titles; Explorer = ratings across 10 genre IDs; Cinephile = 250 ratings; Veteran = one year. Awards are permanent. Conversation Starter is intentionally omitted because “meaningful comments” cannot be reliably measured.

## Roles and moderation

`/admin` provides bounded account search, activity counts, badge keys, account status, recent moderation history, recovery, and owner-only role management. Public profiles provide a visible Delete account button for eligible targets. Administrators/moderators/owners can remove other authors’ reviews and replies with a reason. Removal preserves conversation roots and hides removed replies. Reasons and actor IDs stay out of public content responses.

Admins can disable regular members. Owners can also manage admins and moderators. No HTTP endpoint can promote to owner, demote/delete an owner, or moderate its caller’s own account. Owner bootstrap is an explicit local operator command, `npm run badges:setup -- --bootstrap-owner`, requiring the designated verified account to already be an administrator and no owner to exist. Badge ownership never triggers this process automatically.

Destructive and role actions require the operator’s current password, typed target username and reason. MongoDB transactions couple account changes with audit records. Session versions prevent deleted/restored accounts or demoted administrators from reusing old tokens. Public and ordinary account reads exclude disabled records.

## Recovery and retention

Disabling hides the profile and blocks sign-in immediately. Admin recovery is available for 30 days and always requires a fresh login by the restored member. After that, the protected daily Vercel job at `/api/v1/maintenance/purge` removes private libraries, verification challenges and Cloudinary avatars; removes reaction identifiers; tombstones authored discussion content; recalculates cached public ratings; and anonymizes the account identity. TMDB banners are references, not stored uploads. Limited badge allocations and restricted audit records remain. Purge operations are idempotent and preserve cleanup information until external cleanup succeeds.

Configure a random `CRON_SECRET` of at least 32 bytes in backend Vercel **Production** environment variables and redeploy. Vercel supplies it as `Authorization: Bearer ...`; the handler rejects missing or wrong secrets. A MongoDB lease prevents overlapping jobs. Each invocation processes up to 10 accounts with a 40-second admission budget; check logs for an increasing backlog or repeated storage failures. The cutoff is 30 days; physical cleanup occurs on a later successful daily run. `npm run accounts:purge` runs the same bounded maintenance locally with the configured database. Do not run cleanup against production during ordinary tests.

## Email rotation and delivery

Welcome, reset and access emails each have three English and Arabic variants. Each recipient/category has its own MongoDB sequence identified by a hash. Success advances A → B → C → A; rejection retains the variant. A database lock serializes simultaneous submissions. SMTP has no exactly-once guarantee: a process crash or ambiguous network outcome requires operator reconciliation; the service deliberately avoids automatic resend. `emailsequences` retains `nextVariant`, `lock`, `lockedAt`, and `uncertain`; `emaildeliveries` stores sanitized acceptance/rejection/unknown status and provider message ID for 30 days. Neither collection contains passwords, raw tokens or reset links.

To reconcile a stuck sequence, correlate provider acceptance with the delivery log before changing anything. Use the recipient/category hash (`SHA-256(category + ':' + normalizedEmail)`) to locate the sequence. If submission definitely failed, clear `lock`/`lockedAt` and set `uncertain:false` without advancing `nextVariant`. If the provider definitely accepted the message but the counter was not advanced, increment it once before unlocking. Unknown outcomes must remain blocked until resolved. Never reset the whole collection or resend automatically.

Gmail acceptance is distinct from receipt or inbox placement. Variants are for clarity, not spam evasion. The sender must match the authenticated Gmail identity. Production links come only from backend configuration. A domain with authenticated transactional sending remains the longer-term deliverability option.

## Validation and rollout

- `npm test` and `npm run lint` cover API guards, serialization and email templates.
- `npm run test:mongo` creates a uniquely named disposable database in the configured cluster. It exercises real transactions for allocation, rotation, role changes, recovery, token revocation, concurrent password reset, expiry, failure cleanup and purge, then drops only that exact test database. Email transport is mocked.
- `npm run test:live-auth` is explicitly a live test: it reads only messages addressed to a fresh alias of the configured Scout Gmail account, creates one controlled production account, verifies signup/welcome/reset delivery and password changes through the production frontend API proxy, and removes only that account. It leaves test messages in the mailbox. Run before campaign launch to avoid consuming a limited award.
- Frontend: `npm test`, `npm run lint`, `npm run build`. Manually check Profile → Badges, public author badges, Arabic RTL, keyboard dialogs and `/admin`.
- Deployment: release backend first, verify health/ready and guest/private boundaries, then frontend, then initialize Founding 50. Monitor GitHub/Vercel deployment checks. Roll back frontend and backend together if needed; preserve MongoDB badge awards, session versions, deletion records and campaign counters.

Never store secrets in this document, Git, screenshots or `VITE_*` settings.
