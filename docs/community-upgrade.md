# Community API deployment

This branch pairs with the scout-frontend community upgrade.

Use the existing MongoDB Atlas replica set. Report decisions and reply creation use transactions. No new environment variables are required.

Before serving traffic, run node scripts/community-indexes.js in a trusted deployment environment with the existing DATABASE configuration. This creates unique indexes for reports and notifications. Existing users start with zero reportedDeletionCount. Historical report data is unavailable.

After both deployments, assign the supplied artwork to the existing account using node scripts/set-profile-cover.js followed by the account email. This changes only the banner. The client contains no hardcoded email.

The /api/v1/community routes provide report submission, staff reports and decisions, recipient-scoped notifications, and a public locator for visible comments. The existing 100 KB HTTP JSON limit and rate limits apply to comments. The 2000-character limit is removed.

Deletion counts increment in the same transaction as comment deletion and report resolution. Direct staff deletion uses the same flow when a pending report exists. Self-reporting is rejected. Repeated decisions and previously deleted comments do not increment the count. Reports and audits retain decision history.

Notification records persist independently of polling. The frontend polls visible tabs every 15 seconds. Reply notifications commit with replies. Reactions use an actor/comment key to limit duplicate alerts. WebSockets and closed-browser push are outside this first release.

Run npm test. Local tests cover permission scope and idempotent decisions with mocked database models. Exercise replica-set transactions and a signed-in staging session before merge. Live database credentials were unavailable locally.
