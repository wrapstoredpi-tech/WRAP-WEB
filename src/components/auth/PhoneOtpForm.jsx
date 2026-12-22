import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PHONE_LOGIN_DEMO, DEMO_CODE } from '../../config/phoneLogin';
import { toIndianMobile, formatIndianMobile } from '../../../shared/phone';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60; // Supabase refuses a second code for the same number within a minute

function sendErrorMessage(err) {
  if (err?.code === 'over_sms_send_rate_limit' || err?.status === 429) {
    return 'Too many codes requested. Please wait a minute and try again.';
  }
  return 'We could not send the code right now. Please try again, or use Google or email.';
}

function verifyErrorMessage(err) {
  if (err?.code === 'otp_expired' || err?.status === 403) {
    return 'That code is wrong or has expired. Check it, or request a new one.';
  }
  if (err?.status === 429) return 'Too many attempts. Please wait a minute and try again.';
  return 'We could not check the code. Please try again.';
}

/**
 * Two steps: mobile number, then the code sent on WhatsApp. One flow for sign-in and sign-up.
 * onCodeStep(true) lets the parent hide its other sign-in options while a code is pending.
 */
export function PhoneOtpForm({ onVerified, onCodeStep, disabled = false }) {
  const { sendPhoneOtp, verifyPhoneOtp } = useAuth();
  const [number, setNumber] = useState('');
  const [sentTo, setSentTo] = useState(''); // 10 digits once a code was sent
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef(null);
  const verifyingRef = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  useEffect(() => {
    if (sentTo) codeRef.current?.focus();
  }, [sentTo]);

  const send = async (mobile) => {
    setError('');
    setBusy(true);
    try {
      await sendPhoneOtp(mobile);
      setCode('');
      setSentTo(mobile);
      setResendIn(RESEND_SECONDS);
      onCodeStep?.(true);
    } catch (err) {
      console.warn('[PhoneOtpForm] send failed:', err);
      setError(sendErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSend = (e) => {
    e.preventDefault();
    const mobile = toIndianMobile(number);
    if (!mobile) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    send(mobile);
  };

  const verify = async (value) => {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setError('');
    setBusy(true);
    try {
      const data = await verifyPhoneOtp(sentTo, value);
      onVerified(data?.user);
    } catch (err) {
      console.warn('[PhoneOtpForm] verify failed:', err);
      setError(verifyErrorMessage(err));
      setCode('');
      codeRef.current?.focus();
    } finally {
      verifyingRef.current = false;
      setBusy(false);
    }
  };

  const handleCodeChange = (e) => {
    const value = e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(value);
    if (value.length === CODE_LENGTH) verify(value);
  };

  const handleVerify = (e) => {
    e.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setError(`Enter the ${CODE_LENGTH}-digit code.`);
      return;
    }
    verify(code);
  };

  const changeNumber = () => {
    setSentTo('');
    setCode('');
    setError('');
    onCodeStep?.(false);
  };

  const buttonClass =
    'w-full min-h-[48px] px-5 py-2.5 bg-[#141414] hover:bg-black disabled:bg-[#E5E5E3] text-white disabled:text-[#6B6B6B] text-[15px] font-semibold rounded-[6px] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed shadow-2xs';

  const errorBox = error && (
    <p id="phone-otp-error" role="alert" className="text-[13px] text-[#9E381A] leading-normal">
      {error}
    </p>
  );

  if (!sentTo) {
    return (
      <form onSubmit={handleSend} className="space-y-3" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="auth-phone" className="block text-[13px] font-semibold text-[#141414]">
            WhatsApp number
          </label>
          <div className="flex min-h-[48px] bg-white border border-[#E5E5E3] rounded-[6px] focus-within:border-[#141414] transition-colors overflow-hidden">
            <span className="flex items-center px-3.5 text-[15px] text-[#6B6B6B] border-r border-[#E5E5E3] select-none">
              +91
            </span>
            <input
              id="auth-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="98765 43210"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'phone-otp-error' : undefined}
              className="flex-1 min-w-0 px-3.5 text-[16px] text-[#141414] placeholder:text-[#8C8C8C] focus:outline-none"
            />
          </div>
        </div>
        {errorBox}
        <button type="submit" disabled={busy || disabled} className={buttonClass}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{busy ? 'Sending code...' : 'Send code on WhatsApp'}</span>
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={handleVerify} className="space-y-4" noValidate>
      <div className="space-y-1">
        <h2 className="text-[20px] font-semibold text-[#141414]">Enter the code</h2>
        <p className="text-[14px] text-[#6B6B6B]">
          Sent on WhatsApp to <span className="text-[#141414] font-medium whitespace-nowrap">{formatIndianMobile(sentTo)}</span>.{' '}
          <button type="button" onClick={changeNumber} disabled={busy} className="font-semibold text-[#B0521F] hover:underline cursor-pointer">
            Change
          </button>
        </p>
        {PHONE_LOGIN_DEMO && (
          <p className="text-[13px] text-[#92400E]">Local preview: no message is sent. Use {DEMO_CODE}.</p>
        )}
      </div>
      <input
        ref={codeRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={`${CODE_LENGTH}-digit code`}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'phone-otp-error' : undefined}
        value={code}
        onChange={handleCodeChange}
        readOnly={busy}
        placeholder="••••••"
        className="w-full min-h-[56px] px-3.5 bg-white border border-[#E5E5E3] rounded-[6px] text-center text-[24px] font-semibold tracking-[0.4em] tabular-nums text-[#141414] placeholder:text-[#D4D4D2] focus:outline-none focus:border-[#141414] transition-colors"
      />
      {errorBox}
      <button type="submit" disabled={busy || code.length !== CODE_LENGTH} className={buttonClass}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        <span>{busy ? 'Please wait...' : 'Verify and continue'}</span>
      </button>
      <p className="text-center text-[13px] text-[#6B6B6B]">
        {resendIn > 0 ? (
          `Resend code in ${resendIn}s`
        ) : (
          <button type="button" onClick={() => send(sentTo)} disabled={busy} className="font-semibold text-[#B0521F] hover:underline cursor-pointer">
            Resend code
          </button>
        )}
      </p>
      <p className="text-center text-[13px] text-[#6B6B6B]">
        No WhatsApp on this number?{' '}
        <button type="button" onClick={changeNumber} disabled={busy} className="font-semibold text-[#B0521F] hover:underline cursor-pointer">
          Use Google or email
        </button>
      </p>
    </form>
  );
}

export default PhoneOtpForm;
