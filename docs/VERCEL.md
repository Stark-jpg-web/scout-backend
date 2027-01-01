# Deploy Scout on Vercel

Deploy the backend and frontend as two Vercel projects. The frontend API proxy keeps browser cookies on the frontend origin. Cloudinary stores avatars independently of function deployments. Nothing in this setup requires a paid avatar-storage plan within Cloudinary Free usage limits.

## Cloudinary

Create an Image and Video API account using the [Free plan](https://cloudinary.com/pricing), then open its API Keys settings. Copy the cloud name, API key and API secret into the backend environment variables below. No unsigned upload preset is needed. All uploads are authenticated through the backend SDK. Never place these credentials in `VITE_*` variables.

The backend validates and crops uploads in memory, resizes them to 512 × 512 and strips metadata before sending WebP bytes to Cloudinary. Avatar URLs are public CDN URLs. Only the owning account can change or remove its avatar. Replacement uses a new random filename and requests invalidation of the previous Cloudinary asset.

## Backend project

Import the backend repository into Vercel. If importing the parent workspace instead, set Root Directory to `scout-backend`. Select Express and Node.js 24. Keep the default build and output settings. The entry point is `app.js`, which exports Express without starting a port listener. The separate `server.js` remains the local development entry point.

Set these environment variables for the environment you deploy. Replace all example values.

```dotenv
NODE_ENV=production
DATABASE=mongodb+srv://YOUR_USER:YOUR_ENCODED_PASSWORD@YOUR_CLUSTER/scout?retryWrites=true&w=majority
JWT_SECRET=YOUR_EXISTING_LONG_RANDOM_SECRET
JWT_EXPIRY=7d
JWT_COOKIE_EXPIRES_IN=7
CLIENT_URL=https://YOUR_FRONTEND.vercel.app
CLIENT_RESET_URL=https://YOUR_FRONTEND.vercel.app/reset-password
CORS_ORIGINS=https://YOUR_FRONTEND.vercel.app
SMTP_TOKEN=YOUR_RESEND_API_KEY
EMAIL_FROM=Scout <onboarding@resend.dev>
LOG_RESET_TOKEN=false
CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME
CLOUDINARY_API_KEY=YOUR_API_KEY
CLOUDINARY_API_SECRET=YOUR_API_SECRET
```

Enter environment values without enclosing quotes in Vercel. If `DATABASE` contains `<DB_PASSWORD>`, also set `DATABASE_PASSWORD` to the URI-encoded database password. Use an Atlas database user with access to the Scout database, and ensure Atlas Network Access permits the deployment to connect. Do not change Atlas network access without reviewing the intended access range. Connection failures return a generic 503 without exposing the URI.

The MongoDB connection helper deduplicates simultaneous connection attempts within a function instance, reuses healthy connections and retries after failures. Each instance has at most five pooled connections. Local development waits for MongoDB before listening. Vercel requests wait for the database before API handlers execute. Local environment files, development data, tests and uploaded images are excluded from the function deployment.

Deploy the backend and copy its production origin. Requests from the frontend proxy must be able to reach it. If Vercel Deployment Protection restricts the backend URL to signed-in dashboard users, configure appropriate machine access before using that URL as the proxy target.

## Frontend project

Import the frontend repository into another Vercel project, or set Root Directory to `scout-frontend` in a parent workspace. Use the Vite preset, `npm run build` and output directory `dist`.

Set these variables in the frontend project.

```dotenv
VITE_API_BASE_URL=/api/v1
SCOUT_BACKEND_URL=https://YOUR_BACKEND.vercel.app
```

Retain the existing `VITE_TMDB_ACCESS_TOKEN`, `VITE_TMDB_BASE_URL` and `VITE_TMDB_IMAGE_BASE_URL` variables. `SCOUT_BACKEND_URL` is a server-only origin, with no `/api/v1` suffix or credentials. Redeploy after setting it.

The frontend's `vercel.json` routes `/api/*` to `api/proxy.js` before the SPA fallback. The proxy forwards API methods, query parameters, JSON, raw image bytes and session cookies. Upstream Set-Cookie headers return through the frontend origin. The API target comes exclusively from the server environment and redirects are rejected. `/profile`, `/u/*` and other frontend routes continue loading the SPA. Local Vite development still proxies directly to port 8000 and does not require this production variable.

Avatar uploads are limited to 4 MB, fitting below Vercel's default 4.5 MB function request limit. Cloudinary CDN images bypass the proxy. Existing on-disk avatars require the migration below.

## Existing avatars

Before deploying, add the Cloudinary variables to your local backend environment, with the same database as the deployment, then run this command from the backend directory.

```sh
npm run avatars:migrate
```

The migration copies existing local Scout avatar files to Cloudinary and changes a database record only if its old storage key still matches. It retains local files and reports skipped or missing files. It can be rerun. The migration needs the machine that still has the original uploaded files. It is not executed automatically during a build or startup.

## Verification

1. Open `https://YOUR_BACKEND.vercel.app/api/v1/health`. Expect 200 and `status` equal to `ok`. This checks routing without requiring MongoDB.
2. Open `/api/v1/ready` on the backend. Expect 200 and `status` equal to `ready`. This performs a database ping. A 503 means checking the database URI, Atlas access and runtime logs.
3. Open `/api/v1/users/me` on the backend while signed out. Expect 401 after MongoDB connects.
4. Open `/api/v1/health` and `/api/v1/users/me` on the frontend origin. Expect JSON, rather than the SPA HTML. A 503 configuration response means `SCOUT_BACKEND_URL` is missing or malformed.
5. Sign in through the frontend, reload `/profile`, save a change and verify it persists. Sign out and verify the cookie no longer authenticates requests.
6. Upload, replace and remove an avatar. Confirm its URL uses `res.cloudinary.com`. Deploy a new backend version and verify the avatar still loads.
7. Test verification and password-reset emails using an allowed Resend recipient. The `onboarding@resend.dev` sender retains Resend's test-recipient restriction. A verified sender domain is needed for general recipients.

Run `npm test` and `npm run lint` in both repositories and `npm run build` in the frontend. Deployment tests mock MongoDB and Cloudinary, exercise real local HTTP handlers, and verify proxy cookies and query forwarding. A live deployment and real Cloudinary delivery still require your account configuration.

## Operational limits

Rate-limit counters use a shared MongoDB collection on Vercel (`rateLimits`, with a TTL index on `expiresAt`) so concurrent instances share limits. Outside Vercel, local instances use in-memory counters unless `RATE_LIMIT_STORE=mongo` (or `true`) is set. Proxy traffic may share upstream IP-based limits. Cloudinary Free has usage quotas that should be monitored in its dashboard. Configure production origins explicitly. Unsafe requests must carry an allowed `Origin` or `Referer` (or come from a trusted non-browser client without browser fetch metadata). Preview environments should point at a separate development database and use matching frontend email-link origins.

References are [Vercel Express](https://vercel.com/docs/frameworks/backend/express), [Vercel function limits](https://vercel.com/docs/functions/limitations), and [Cloudinary upload documentation](https://cloudinary.com/documentation/upload_images).

## Protected backend deployment

If the backend redirects `/api/v1/health` to `vercel.com/sso-api`, its deployment is protected by Vercel Authentication. The proxy can authenticate machine requests while retaining deployment protection. In the backend project's Settings → Deployment Protection → Protection Bypass for Automation, create or select a secret for Scout's frontend. Copy that backend-project secret into the frontend project's server-only `SCOUT_VERCEL_BYPASS_SECRET` environment variable. Never use a `VITE_` prefix or place the secret in a URL. Redeploy the frontend with the updated proxy code. The proxy sends the secret only as the upstream `x-vercel-protection-bypass` header.

Use the backend's stable production domain from Settings → Domains for `SCOUT_BACKEND_URL`. The dashboard URL starting with `vercel.com/<team>/<project>` is not an API URL. An individual deployment URL can work with the matching project's secret but will remain pinned to that deployment.

A frontend API response containing Vercel's plain-text NOT_FOUND means checking the configured upstream deployment and its functions. A public `/health` should return JSON. A signed-out `/users/me` should return an application 401 after the database connects. The signup email route is POST-only and should not be tested by repeatedly sending live emails.

[Vercel automation access documentation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
