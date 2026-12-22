# Mobile number login (SMS code)

Supabase Auth creates and checks the 6-digit code. It calls `POST /api/webhooks/send-sms`
to deliver it, and that function passes it to MSG91, which sends the DLT-approved SMS.
Only Indian mobile numbers (+91) are accepted.

The login form shows the mobile number option only when `VITE_PHONE_LOGIN=1`.

## Turning it on (in this order)

1. **DLT and MSG91.** Register the entity, sender ID and OTP template on a DLT portal, add
   them in MSG91, and create an OTP template there. The template needs the `##OTP##` variable.
2. **Database.** Apply `supabase/migrations/20261222_phone_only_customers.sql`.
3. **Supabase dashboard**
   - Authentication > Hooks > Send SMS: HTTPS, URL `<site>/api/webhooks/send-sms`,
     generate a secret.
   - Authentication > Sign In / Providers > Phone: enable it, keep phone confirmation on,
     6-digit codes, expiry 300 seconds.
   - Authentication > Rate Limits: set how many SMS may go out per hour. This is also the
     ceiling on what abuse can cost.
4. **Vercel (Production):** `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `SEND_SMS_HOOK_SECRET`.
   If "API security" (IP whitelisting) is on in MSG91, turn it off for this key: Vercel has
   no fixed IP addresses.
5. Redeploy, send one real code, then set `VITE_PHONE_LOGIN=1` and redeploy again.

To turn it off, clear `VITE_PHONE_LOGIN`, redeploy, and disable the Phone provider.

## Good to know

- A customer who already has an email or Google account gets a separate, new account when
  they sign in by phone. The two are not linked.
- Checkout still asks for an email address, because orders need one.
