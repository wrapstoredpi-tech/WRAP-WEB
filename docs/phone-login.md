# Mobile number login (WhatsApp code)

Supabase Auth creates and checks the 6-digit code. It calls `POST /api/webhooks/send-login-code`
to deliver it, and that function sends it on WhatsApp through Meta's Cloud API. There is no SMS.
Only Indian mobile numbers (+91) are accepted.

Supabase calls every phone message "SMS", so its dashboard says "Send SMS hook".

The login form shows the number option only when `VITE_PHONE_LOGIN=1`.

## Turning it on (in this order)

1. **Meta**
   - Create a Meta Business account and an app with the WhatsApp product.
   - Add a sending number that is not already in use on WhatsApp. Don't use the store's
     current WhatsApp number: moving it can disturb the existing chats.
   - Add a payment method.
   - In WhatsApp Manager create a template: category **Authentication**, **Copy code** button,
     name `login_code`, language **English** (`en`), expiry 5 minutes. Wait for approval.
   - In Business settings create a system user, assign it the app and the WhatsApp account, and
     generate a token that never expires with `whatsapp_business_messaging`. The token on the
     app's "API setup" page stops working after about a day.
2. **Supabase dashboard**
   - Authentication > Hooks > Send SMS: HTTPS, URL `<site>/api/webhooks/send-login-code`,
     generate a secret.
   - Authentication > Sign In / Providers > Phone: enable it, keep phone confirmation on,
     6-digit codes, expiry 300 seconds.
   - Authentication > Rate Limits: set how many phone messages may go out per hour. This is also
     the ceiling on what abuse can cost.
3. **Vercel (Production):** `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (the ID, not the
   number), `WHATSAPP_OTP_TEMPLATE`, `SEND_SMS_HOOK_SECRET`, and `WHATSAPP_OTP_TEMPLATE_LANG` if
   the template language is not `en`.
4. Redeploy, send one real code, then set `VITE_PHONE_LOGIN=1` and redeploy again.

The database part (`20261222_phone_only_customers.sql`) is already applied to live.

To turn it off, clear `VITE_PHONE_LOGIN`, redeploy, and disable the Phone provider.

## Good to know

- A number without WhatsApp gets nothing, and we are not told at the time. The code screen
  points those customers to Google or email.
- A customer who already has an email or Google account gets a separate, new account when
  they sign in by phone. The two are not linked.
- Checkout still asks for an email address, because orders need one.
