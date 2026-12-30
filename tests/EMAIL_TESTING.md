# Testing Scout emails

The welcome email uses Scout's gold and warm neutral colors, personalized greetings, feature guidance and links to discovery, Watchlist and Favorites. Set `CLIENT_URL` to the public frontend origin for those links. During local development, it falls back to the origin of `CLIENT_RESET_URL`, then `http://localhost:5173`. A plain-text version accompanies the HTML.

From `scout-backend`, run `npm test`. The automated tests use mocked SMTP and database operations. They exercise signup, welcome content, reset requests, token consumption, failed delivery cleanup and signup resilience. They do not send real email or verify MongoDB persistence.

For live delivery, set `SMTP_TOKEN` and `EMAIL_FROM` in your local backend environment. With Resend's `onboarding@resend.dev` sender, use your Resend account email as the recipient. For other recipients, verify your sender domain in Resend and use an address on that domain. Restart the backend with `npm run dev` and confirm MongoDB connects.

Use Postman to make these requests to `http://localhost:8000`. Select Body, raw, JSON for each request.

1. Start at the frontend /login page. Enter your Resend account email, open the access email and click Continue. For Postman, POST /api/v1/users/access with an email, then POST /api/v1/users/access/verify with the token from the emailed fragment.

An existing user proceeds to a password form. For a new user, keep the returned signupTicket and POST /api/v1/users/signup with the following body.

~~~json
{
  "signupTicket": "PASTE_VERIFIED_SIGNUP_TICKET",
  "firstName": "Scout",
  "lastName": "Tester",
  "username": "scout_email_tester",
  "age": 25,
  "password": "TestPassword123!",
  "passwordConfirm": "TestPassword123!",
  "acceptPrivacy": true
}
~~~

Expect HTTP 201 and a welcome email. A duplicate username needs a new choice. The verified ticket determines the email.

2. `POST /api/v1/users/forgotPassword` using the same email.

```json
{ "email": "your-email@example.com" }
```

Expect HTTP 200 and a reset email with a link valid for ten minutes. The response also returns 200 for unknown emails or delivery failure. Check the backend log and Resend dashboard if a real message does not arrive.

3. Copy the token from the end of the emailed URL. Send `PATCH /api/v1/users/resetPassword/PASTE_TOKEN_HERE`.

```json
{
  "password": "NewTestPassword456!",
  "passwordConfirm": "NewTestPassword456!"
}
```

Expect HTTP 200. The same token should then return 400 if reused. The frontend reset page now opens from the email button. Enter and confirm a new password there, or use this API request.

4. `POST /api/v1/users/login` with the email and new password. Expect HTTP 200. The old password should return 401.

Check inbox and spam folders. Resend's dashboard shows whether the provider accepted or rejected each message. Keep API keys and reset tokens out of screenshots and shared request exports.
