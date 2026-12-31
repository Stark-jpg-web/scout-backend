# Gmail sender setup

Scout can send from `scout.seven.app@gmail.com` through Gmail SMTP. This needs a Google app password for that account. Resend credentials cannot authenticate to Gmail, and a Gmail sender cannot be verified as an owned sender domain in Resend.

1. Sign in to the intended Google account and enable 2-Step Verification if necessary.
2. Open [Google App Passwords](https://myaccount.google.com/apppasswords) and create an app password for Scout. Google may hide this feature for some account configurations. See [Google's app-password guidance](https://support.google.com/accounts/answer/185833).
3. In the backend Vercel project's Production environment, edit the following variables. Paste the generated app password into `SMTP_PASS` without the display spaces. Keep it private.

```dotenv
EMAIL_PROVIDER=smtp
EMAIL_FROM=Scout <scout.seven.app@gmail.com>
SMTP_HOST=smtp.gmail.com
SMTP_USER=scout.seven.app@gmail.com
SMTP_PORT=465
SMTP_PASS=YOUR_GOOGLE_APP_PASSWORD
```

4. Deploy the backend code containing explicit provider selection and redeploy with these environment variables. The old `SMTP_TOKEN` can remain configured. `EMAIL_PROVIDER=smtp` explicitly selects SMTP.
5. Request a sign-in link and, for an existing Scout account, a password-reset email. Confirm the visible sender, delivery and links to `https://scout-seven-gamma.vercel.app`. The public API intentionally returns a generic response even when sending fails, so also check the inbox and Vercel runtime logs. Gmail accepting a message confirms submission, while seeing it in the inbox confirms delivery.

These values belong in the backend project. The frontend should retain its `/api/v1` proxy configuration. Do not use a normal Google password or a Resend API key as the Gmail SMTP password. Google controls sender limits and delivery. Never commit the app password.

The existing provider selection remains unchanged until `EMAIL_PROVIDER=smtp` is explicitly configured. In automatic mode, `SMTP_TOKEN` still selects the Resend HTTPS API. To use Resend, configure a sender accepted by Resend, as described in [its domain requirements](https://resend.com/docs/dashboard/domains/introduction).
