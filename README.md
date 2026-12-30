<div align="center">

# ⚙️ Scout — Backend REST API

### High-Performance Node.js, Express & MongoDB Service for Cinematic Discovery & Community Tracking

[![Node.js](https://img.shields.io/badge/Node.js_24-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express_5-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB_Atlas-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Mongoose](https://img.shields.io/badge/Mongoose_ODM-880000?style=for-the-badge&logo=mongoose&logoColor=white)](https://mongoosejs.com/)
[![JWT](https://img.shields.io/badge/JWT_Auth-000000?style=for-the-badge&logo=json-web-tokens&logoColor=white)](https://jwt.io/)
[![Airbnb Style](https://img.shields.io/badge/Code_Style-Airbnb-FF5A5F?style=for-the-badge&logo=airbnb&logoColor=white)](https://github.com/airbnb/javascript)
[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg?style=for-the-badge)](https://opensource.org/licenses/ISC)

</div>

## Local setup

Use Node.js 24, npm and a development MongoDB database.

1. Run `npm ci` from the backend directory.
2. If you have no local configuration, copy [.env.example](.env.example) to `.env`. Set `NODE_ENV=development`, `DATABASE` and `JWT_SECRET`. Supply `DATABASE_PASSWORD` if the URI contains `<DB_PASSWORD>`. Configure SMTP and `CLIENT_RESET_URL` to exercise password reset emails.
3. Run `npm run dev` to start [server.js](server.js) in watch mode. `npm start` starts the same entry point once. The port defaults to 8000.

Existing process variables take precedence. The server loads `.env` first and falls back to `.env.local` outside production. `CORS_ORIGINS` accepts comma-separated browser origins.

## Check the server

```sh
curl -i http://localhost:8000/api/v1/users/me
```

An unauthenticated request should return 401. This checks routing and the authentication guard. Check the server log separately for a successful MongoDB connection.

## API reference

Prefix all paths with `/api/v1`. [app.js](app.js) mounts the routers and applies the 100 KB JSON body limit. Protected routes accept a JWT cookie or a bearer token.

See [the account flow and social sign-in guide](docs/ACCOUNTS_AND_SOCIAL_SIGNIN.md) for deployment, schema compatibility and live verification.

### [Users](routes/userRoutes.js)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/users/signup`, `/users/login`, `/users/logout` | Create an account after email proof, sign in or sign out |
| POST | `/users/access`, `/users/access/verify` | Request a mailbox link and confirm it before choosing sign-in or signup |
| POST | `/users/forgotPassword` | Request a reset email |
| PATCH | `/users/resetPassword/:token` | Set a new password |
| GET | `/users/me` | Read the current user from `data.user` |
| PATCH | `/users/updateMe`, `/users/updateMyPassword` | Edit profile or password |
| DELETE | `/users/deleteMe` | Deactivate the current account |
| GET | `/users` | List users as admin |
| GET, PATCH, DELETE | `/users/:id` | Owner or admin access |

### [Library and ratings](routes/libraryRoutes.js)

All routes require authentication. For item changes, send `mediaType` in the body or query string. It defaults to `movie`. Include `?mediaType=tv` when deleting a TV entry.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/library` | Read `data.library`. Optional `type` is `movie` or `tv`. Optional `filter` is `favorites`, `watchlist` or `rated`. |
| POST, DELETE | `/library/favorites/:mediaId` | Add or remove a favorite |
| POST, DELETE | `/library/watchlist/:mediaId` | Add or remove a watchlist entry |
| POST, DELETE | `/ratings/:mediaId` | Set a `rating` or `score` from 1 to 10, or remove it |
| POST | `/library/sync` | Import guest entries into the current account |

The [sync controller](controllers/libraryController.js) accepts dictionaries directly or inside `state`. Each collection has a 500-entry limit. The request must also fit the JSON body limit. Use numeric `id` and explicit `media_type` in each snapshot.

```json
{
  "favorites": {
    "movie:42": { "id": 42, "media_type": "movie" },
    "tv:42": { "id": 42, "media_type": "tv" }
  },
  "ratings": {
    "tv:42": { "id": 42, "media_type": "tv", "score": 8 }
  }
}
```

The example targets two records. Only the show receives a rating. The response includes collection counts, `upserted` and `modified`. Comments stay local. The frontend does not yet invoke this endpoint.

### [Media catalog](routes/mediaRoutes.js)

- Public GET routes include `/media`, `/media/:id`, `/media/top-5-media`, `/media/media-stats` and `/media/media-by/:year`.
- Admins and moderators can POST to `/media` and PATCH or DELETE `/media/:id`.
- `/movies` is an alias for `/media`. The catalog reads MongoDB. The React app queries TMDB separately.

Review aggregation has model tests. Public review routes, notifications and AI chat remain planned.

## Checks

Run `npm test` for the Node test suite and `npm run lint` for ESLint. The tests cover request handling, library operations and review aggregation. They do not verify live MongoDB or email delivery.

## 📄 License & Author

- **Author**: [Stark-jpg-web](https://github.com/Stark-jpg-web)
- **License**: ISC License

Resend email delivery uses SMTP_TOKEN as the API key over the Resend HTTPS API (port 443), so it works on hosts that block outbound SMTP ports. Set EMAIL_FROM to an address on your verified Resend domain. The default onboarding@resend.dev sender only delivers to your Resend account email. When SMTP_TOKEN is empty, the existing Mailtrap SMTP settings are used.

## User profiles

The `/profile` page supports editable identity and date of birth, profile pictures, expiring emoji statuses, featured favorites, backdrops, genres and database preferences. See the [profile implementation and testing guide](docs/PROFILE.md). Profile activity reads the database library. Browser collection syncing remains separate.

## Vercel deployment

See the [Vercel deployment guide](docs/VERCEL.md) for MongoDB connection reuse, frontend API routing, Cloudinary Free avatar storage, environment variables, migration and verification.
