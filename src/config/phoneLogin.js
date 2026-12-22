/**
 * Mobile number login. VITE_PHONE_LOGIN:
 *   1    → on (needs the WhatsApp setup in docs/phone-login.md)
 *   demo → local preview only (npm run dev): no message is sent, the code is 123456, and the
 *          sign-in is pretend. Ignored in production builds.
 */
const setting = import.meta.env.VITE_PHONE_LOGIN;

export const PHONE_LOGIN_DEMO = import.meta.env.DEV && setting === 'demo';
export const PHONE_LOGIN_ENABLED = setting === '1' || PHONE_LOGIN_DEMO;

export const DEMO_CODE = '123456';

export function demoVerify(mobile, token) {
  if (token !== DEMO_CODE) {
    throw Object.assign(new Error('Wrong demo code'), { code: 'otp_expired' });
  }
  const id = '00000000-0000-4000-8000-000000000000';
  return {
    user: { id, email: '', phone: `91${mobile}`, app_metadata: { provider: 'phone' }, user_metadata: {} },
    profile: { id, email: null, full_name: '', phone: mobile, default_shipping_address: {}, email_verified: false },
  };
}
