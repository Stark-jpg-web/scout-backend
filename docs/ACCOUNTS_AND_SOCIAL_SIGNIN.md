# Scout account flow and social sign-in

## What is connected

The frontend has /login and /signup as a shared entry, /auth/continue for mailbox confirmation, /forgot-password, and /reset-password/:token. The header shows account status and sign-in access at desktop and mobile widths. Account screens and local-storage notices support English, Arabic, light and dark themes.

Anyone can browse and use local collections without an account. Signing in currently creates a session. It does not import, erase, isolate or upload local collections. People sharing one browser profile share its local library.

## Local setup

Run the API from scout-backend with npm run dev and the frontend from scout-frontend with npm run dev. Vite forwards /api to http://localhost:8000. Use one frontend hostname consistently. A cookie set for localhost is separate from one set for 127.0.0.1.

Set these backend values in your existing local environment file.

~~~env
CLIENT_URL=http://localhost:5173
CLIENT_RESET_URL=http://localhost:5173/reset-password
~~~

Retain SMTP_TOKEN and EMAIL_FROM. The Resend test sender can deliver real messages only to your Resend account email. The server reads .env first, then .env.local outside production. Restart the backend after configuration changes.

For production, configure CLIENT_URL and CLIENT_RESET_URL to HTTPS frontend URLs. Route /api to the API with a same-origin reverse proxy, or use same-site frontend/API hosts and set VITE_API_BASE_URL to the API's /api/v1 URL. Allow the exact frontend origin through CORS_ORIGINS. Existing cookies use SameSite=Lax, so an unrelated cross-site API host is not a supported deployment without further cookie and CSRF work. The supplied Vercel config only provides SPA routing and still needs an API proxy before its catch-all rewrite if you use /api/v1 there.

## Private email-first branching

1. POST /api/v1/users/access with an email. A valid request returns 202 with the same generic message, including on email delivery failure. The server does not check account existence here.
2. The email contains a random single-use token in a frontend URL fragment. MongoDB stores its hash and a 15-minute expiry in accountaccesses. The page removes the fragment from the address bar. The user clicks Continue to avoid consuming links merely by previewing them.
3. POST /api/v1/users/access/verify with the token. An atomic find-and-delete consumes it and enforces expiry even before TTL cleanup. Only after proving mailbox access does the server check whether an account exists.
4. An existing account proceeds to the password form. A new account receives a purpose-scoped, 15-minute signup ticket. The ticket is kept in page memory. It cannot access authenticated API routes.
5. POST /api/v1/users/signup requires that ticket and a profile. The verified email overrides any client-supplied email. No user is created before mailbox proof.

Returning users can use the direct email/password form without waiting for a message. Login errors are generic, and unknown emails perform a dummy password comparison to reduce timing differences. Authentication routes are rate-limited and marked no-store.

The standard recovery endpoint retains a generic 200 response for known and unknown addresses, including delivery rejection. Delivery diagnostics remain in the server log. A new reset request invalidates the previous reset token. Successful reset consumes it and creates the cookie session.

## User data and compatibility

New registrations collect firstName, an optional lastName, a unique lowercase username, a date of birth, a password and acknowledgment of privacy notice version 2026-12-30.

New accounts store dateOfBirth and calculate age when returning the profile. Existing age and ageRecordedAt values remain compatible without guessing a birthday. Date of birth is self-reported and does not currently filter content.

The schema adds age, ageRecordedAt, firstName, lastName, username, emailVerifiedAt, privacyAcceptedAt and privacyVersion. New records keep name equal to username for compatibility with the existing unique name index. The username index is unique and sparse. Existing accounts have optional profile fields and can continue using their original email/password. No destructive migration is needed. Mongoose initializes the new indexes through the normal model startup. Environments that disable automatic indexing must create the username sparse unique index and account-access TTL/token indexes during deployment.

Self-service profile updates permit firstName, lastName, username, dateOfBirth, bio and favoriteGenres. Additional protected profile routes handle statuses, preferences, featured favorites, banners and avatars. Changing email is disabled until a verified email-change flow exists. Existing bearer sessions remain supported. The frontend relies on HTTP-only cookies and keeps account credentials out of local storage.

The public privacy page describes stored fields, local collections, Resend, MongoDB, TMDB, YouTube and performance measurement. Password reset/access pages are excluded from performance events. Development request logging masks reset tokens.

## Verification

Run npm test and npm run lint in both repositories, plus npm run build in the frontend. Tests mock database and delivery operations. They do not verify live MongoDB indexes, real email delivery or external identity providers.

For a live check, use /login with your Resend account email. Open the email and confirm it. An existing user should see a password form. A new email should see four steps for names, username, age and password. The Resend test-sender restriction still applies. After signup, the welcome email should use the first name. Reload the page to confirm the session. Sign out and confirm collections remain in this browser.

Request recovery at /forgot-password. Open the emailed button, choose and confirm a new password, then submit. Confirm the header shows the session. Reusing the link should show an error and an option to request another link.

Check Favorites and Watchlist as a guest and while signed in. The local-storage notice remains visible in both states.

## Adding Google sign-in

Google is the suggested first social provider because its OpenID Connect flow supplies a stable subject identifier and verified-email information.

1. Create a Google Cloud project and configure the Google Auth Platform branding, audience and test users as required.
2. Create a Web application OAuth client. Register the frontend origin and an exact backend callback such as https://api.your-domain.example/api/v1/users/oauth/google/callback.
3. Keep the client secret on the server. Use Google's supported libraries to implement the authorization-code flow, with state and nonce checks and PKCE where supported. Validate issuer, audience, signature, expiry and nonce through the library.
4. Store the Google sub identifier separately from email and enforce uniqueness for provider plus subject. Request only openid, email and profile.
5. For a new identity, continue to the existing profile steps for missing username and age. Do not ask for a password when the account is provider-only.
6. For an email matching an existing Scout account, require an authenticated account-linking confirmation before attaching the provider. Do not silently merge accounts by email.
7. Issue Scout's existing HTTP-only session cookie after verified provider authentication and profile completion.

Provider handlers, identity fields and linking screens have not been implemented or enabled in this change. Credentials alone will not enable a social button.

Official references
- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- [Google web server authorization flow](https://developers.google.com/identity/protocols/oauth2/web-server)

## Adding Facebook Login

Create a Meta developer app with the Facebook Login use case. Configure the website URL, exact OAuth redirect URI, privacy-policy URL and data-deletion instructions. Obtain an App ID and App Secret. Keep the secret on the server. Check the current dashboard's access and review requirements before enabling public use.

Use a maintained provider integration for authorization-code exchange, state validation and provider token validation. Request public_profile and email only when needed. A Facebook identity may not supply an email, so require separate mailbox verification when it is missing. Store the stable Facebook user ID, collect missing Scout profile fields, and apply the same explicit account-linking rule as Google.

Test with developer/test accounts, complete the required public-access setup and then enable the button. Update the privacy notice when the integration is actually active.

Official references
- [Facebook Login](https://developers.facebook.com/docs/facebook-login/)
- [Meta App Review](https://developers.facebook.com/docs/app-review/)

For either provider, no password, API key or client secret should be supplied in chat or committed to the frontend.

## Profile update

New signup requests use `dateOfBirth` in `YYYY-MM-DD` format instead of `age`. Older accounts retain legacy age data without an invented birthday. The profile page can fill in missing dates. See [profiles](PROFILE.md) for endpoints, image storage and manual checks.
