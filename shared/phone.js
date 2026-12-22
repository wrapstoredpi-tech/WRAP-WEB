/**
 * Indian mobile numbers, shared by the login form and the login code sender.
 * Returns the bare 10 digits, or '' when the input is not an Indian mobile number.
 */
export function toIndianMobile(input) {
  let digits = String(input ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : '';
}

/** "919876543210" → "+91 98765 43210". Anything unrecognised is returned as is. */
export function formatIndianMobile(input) {
  const digits = toIndianMobile(input);
  return digits ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : String(input ?? '');
}
