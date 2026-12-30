# Scout profiles

The `/profile` route provides a private account profile with an editable name, username, date of birth and biography. Guests can preview customization and open a free signup prompt. Signed-in header links open the profile, and the gear opens its Preferences section.

## Included features

- Editable identity, private email display and a 160-character biography.
- Thought bubble with preset or custom emoji statuses, a 60-character limit, optional attached title and expiry from one hour to a custom date or never. Server serialization hides expired statuses. The browser removes them at expiry and checks again when returning to the tab.
- Profile picture upload, crop, zoom, positioning, progress, replacement and removal. Server processing validates decoded image data, strips metadata and produces a 512 × 512 WebP. Uploads allow JPEG, PNG and WebP up to 4 MB, with dimensions of at least 128 × 128 and at most 25 megapixels. Animated input is rejected.
- Four featured movies and four featured series, with search, removal, drag reordering and keyboard-accessible move buttons. These are separate from library favorites.
- TMDB backdrop selection, vertical positioning and reset.
- Favorite genres with links to discovery.
- Database preferences for language, theme including system appearance, profile accent and reduced motion. Theme and language apply throughout Scout. Authenticated preferences are not saved in browser local storage.
- Database library favorite, watchlist and rated counts, plus rated titles ordered by their last library update. There is no watched-history field, so the page does not infer watched counts or watch time. Existing browser collections are not imported by the profile feature.
- Reset-password email entry and sign-out within Preferences.
- English, Arabic, RTL, dark/light themes, responsive layout and native modal focus handling.

## API

All paths below are under `/api/v1/users` and require a session. Identity comes from that session, never a submitted user ID.

| Method | Path | Payload |
| --- | --- | --- |
| GET | `/me` | Current profile |
| PATCH | `/updateMe` | `firstName`, `lastName`, `username`, `dateOfBirth`, `bio`, `favoriteGenres` |
| GET | `/me/username?username=example` | Username availability for authenticated users |
| PATCH, DELETE | `/me/status` | `text`, `emoji`, `expiresAt` or null, optional `mediaId` and `mediaType` |
| PATCH | `/me/preferences` | `theme`, `language`, `reducedMotion`, `accentColor` |
| PATCH | `/me/favorites` | `favoriteMovies`, `favoriteShows` arrays of up to four unique numeric TMDB IDs |
| PATCH, DELETE | `/me/banner` | `mediaId`, `mediaType`, `backdropPath`, `position` from 0 to 100 |
| PATCH, DELETE | `/me/avatar` | Raw image body and image Content-Type. Optional `zoom` from 1 to 3 and `x`, `y` from 0 to 100 in query |
| GET | `/me/stats` | Database library counts and recent rated items |

General profile writes and availability checks allow 60 requests per account per 15 minutes. Avatar operations allow 10 per account per 15 minutes. Existing API limits also apply. Editable fields are explicitly allowlisted. Email changes require a separate verification flow and are not editable here.

## Storage and compatibility

New signup requests require a real calendar date in `dateOfBirth` using `YYYY-MM-DD`, within the last 120 years. `age` is calculated when serializing profiles that have a birthday. Legacy `age` and `ageRecordedAt` fields remain compatible. Missing birthdays and historical account creation dates are not fabricated. Users can fill in missing birthdays through Edit Profile. Mongoose timestamps populate creation dates for new accounts and update dates for changes.

On Vercel, avatars use Cloudinary. See [Vercel deployment](VERCEL.md) for setup and existing-avatar migration. Local development without Cloudinary credentials continues to use the existing Express public directory at `public/img/avatars`. This directory is ignored by Git. Persist and back it up in deployment. Ephemeral or multiple independent servers need shared persistent storage or an object-storage adapter before production use. Avatar files are served publicly by their random filenames and cached for a year. The profile and personal account details require authentication. Replacing a picture uses a new filename and removes the previous file. Already cached copies can remain in browsers until their cache expires.

Local Vite development proxies `/api` and `/img/avatars` to port 8000. A deployed frontend needs both paths routed to the API, or an absolute `VITE_API_BASE_URL` for a compatible API origin. No additional paid service is required.

## Verify

Run `npm test` and `npm run lint` in each repository, then `npm run build` in the frontend. Automated API tests use mocked MongoDB operations with real HTTP routing and image decoding. They do not modify your live database or send email. Frontend tests exercise guest gating, profile saving and header updates, status expiration, status duration, preferences and Arabic rendering.

1. Start the backend and frontend with their existing `npm run dev` commands. Visit `/profile` while signed out and try editing a picture, name or status. Confirm the free signup prompt appears and browsing remains accessible.
2. Sign in and click your name. Edit your name, username, birthday and biography. Reload, then confirm the saved profile from another session using the same account. Attempt a taken username and invalid birthday.
3. Set a status with an emoji. Use a custom expiry a minute ahead and leave the page open. Confirm it disappears without reloading. Try clearing and replacing the status.
4. Upload a photo, adjust crop and zoom, save and replace it. Try a file over 4 MB, an invalid file and an image under 128 pixels. Verify the picture also updates in the header.
5. Search for featured titles, fill the four slots, reorder with buttons or dragging, remove one and reload. Choose a backdrop, adjust its position and reset it.
6. Open Preferences with the gear. Change appearance, language, reduced motion, accent and genres. Navigate elsewhere to confirm global preferences. Check mobile layouts, keyboard access and Arabic RTL.
7. Confirm statistics reflect records in the database library. Existing browser-only library items are outside these counts. Sign out and confirm private data disappears.

Public profiles, public visibility controls, watched-history metrics, preferred-region/content-language filtering and spoiler controls are not introduced because their supporting features do not exist yet. Password changes use Scout's existing email recovery flow.
