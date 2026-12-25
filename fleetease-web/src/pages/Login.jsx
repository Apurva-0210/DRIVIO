import React, { useState } from 'react';
import api from '../utils/api';
import { Link } from 'react-router-dom';
import { toast } from '../components/Toast';
import AuthLayout from '../components/AuthLayout';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  ShieldCheck,
  Shield,
  KeyRound
} from 'lucide-react';

function redirectByRole(role) {
  if (role === 'admin') window.location.href = '/admin/dashboard';
  else if (role === 'agent') window.location.href = '/agent/dashboard';
  else if (role === 'driver') window.location.href = '/driver/dashboard';
  else if (role === 'manager') window.location.href = '/manager/dashboard';
  else if (role === 'company_admin') window.location.href = '/company/charter';
  else window.location.href = '/my-bookings';
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loginError, setLoginError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});

  // Two-Factor Authentication step
  const [mfaToken, setMfaToken] = useState(null);
  const [mfaCode, setMfaCode] = useState('');

  const validate = () => {
    const errs = {};
    const cleanEmail = email.trim();
    if (!cleanEmail) errs.email = 'Email address is required.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) errs.email = 'Enter a valid email address.';
    if (!password) errs.password = 'Password is required.';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const completeSession = (data) => {
    const token = data?.token;
    if (!token) throw new Error('No authentication token received');
    localStorage.setItem('token', token);
    let role = data?.user?.role;
    if (!role) {
      try {
        role = JSON.parse(atob(token.split('.')[1]))?.role || null;
      } catch {}
    }
    toast('Signed in successfully', 'success');
    redirectByRole(role);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    setLoginError(null);
    try {
      const r = await api.post('/auth/login', { email: email.trim(), password });
      if (r.data?.mfaRequired && r.data?.mfaToken) {
        setMfaToken(r.data.mfaToken);
        toast('Enter your 6-digit authenticator code', 'info');
        return;
      }
      completeSession(r.data);
    } catch (err) {
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        err?.message ||
        'Invalid email or password. Please try again.';
      setLoginError(msg);
      toast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const submitMfa = async (e) => {
    e.preventDefault();
    const clean = mfaCode.trim();
    if (!clean || clean.length < 6) {
      setFieldErrors({ mfaCode: 'Enter your 6-digit code or backup code.' });
      return;
    }
    setLoading(true);
    setLoginError(null);
    try {
      const r = await api.post('/auth/2fa/verify-login', { mfaToken, code: clean });
      completeSession(r.data);
    } catch (err) {
      const msg = err?.response?.data?.error || 'Invalid or expired verification code.';
      setLoginError(msg);
      toast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <div
        className="p-4 p-md-5 rounded-4 border"
        style={{
          background: 'var(--fe-surface)',
          borderColor: 'var(--fe-border)',
          boxShadow: '0 4px 24px rgba(16, 27, 53, 0.06)',
        }}
      >
        <div className="mb-4">
          <div className="d-flex align-items-center justify-content-between mb-3">
            <span
              className="badge d-inline-flex align-items-center gap-1 px-2 py-1 rounded-2"
              style={{
                background: 'var(--fe-surface-raised)',
                color: 'var(--fe-text-primary)',
                border: '1px solid var(--fe-border)',
                fontSize: '0.75rem',
                fontWeight: 600,
              }}
            >
              <Shield size={13} color="var(--fe-accent)" />
              <span>DRIVIO Portal</span>
            </span>

            <div
              className="d-flex align-items-center gap-2 px-2 py-1 rounded-2"
              style={{
                background: 'var(--fe-surface-raised)',
                border: '1px solid var(--fe-border)',
              }}
            >
              <div
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  background: 'rgba(16, 185, 129, 0.12)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <ShieldCheck size={14} color="#10B981" />
              </div>
              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--fe-text-primary)', lineHeight: 1.2 }}>
                256-Bit SSL
                <span className="text-muted fw-normal ms-1" style={{ fontSize: '0.7rem' }}>Encrypted</span>
              </div>
            </div>
          </div>

          <h2 className="h4 fw-bold mb-1" style={{ color: 'var(--fe-text-primary)', letterSpacing: '-0.4px' }}>
            {mfaToken ? 'Two-Factor Verification' : 'Sign in to DRIVIO'}
          </h2>
          <p className="text-muted small mb-0" style={{ fontSize: '0.8125rem' }}>
            {mfaToken
              ? 'Enter the 6-digit code from your authenticator app or a backup code.'
              : 'Enter your registered email address and password to continue.'}
          </p>
        </div>

        {loginError && (
          <div role="alert" className="alert alert-danger d-flex align-items-center gap-2 p-3 mb-4 rounded-3" style={{ fontSize: '0.8125rem' }}>
            <AlertCircle size={16} className="flex-shrink-0" />
            <div>{loginError}</div>
          </div>
        )}

        {mfaToken ? (
          <form onSubmit={submitMfa} noValidate>
            <div className="mb-3">
              <label htmlFor="mfa-code" className="form-label">Authenticator Code</label>
              <div className="input-group">
                <span className="input-group-text bg-transparent border-end-0">
                  <KeyRound size={15} color="var(--fe-text-muted)" />
                </span>
                <input
                  id="mfa-code"
                  type="text"
                  inputMode="numeric"
                  className="form-control border-start-0 ps-0 tabular-nums"
                  placeholder="123456"
                  value={mfaCode}
                  aria-invalid={Boolean(fieldErrors.mfaCode)}
                  onChange={(e) => {
                    setMfaCode(e.target.value);
                    setFieldErrors({});
                    setLoginError(null);
                  }}
                  autoComplete="one-time-code"
                  autoFocus
                />
              </div>
              {fieldErrors.mfaCode && (
                <div className="field-error" role="alert"><AlertCircle size={12} />{fieldErrors.mfaCode}</div>
              )}
            </div>

            <button
              type="submit"
              className="btn btn-accent w-100 d-flex align-items-center justify-content-center gap-2 py-2"
              disabled={loading}
              style={{ height: 42 }}
            >
              <span>{loading ? 'Verifying…' : 'Verify & Sign in'}</span>
              {!loading && <ArrowRight size={15} />}
            </button>
            <button
              type="button"
              className="btn btn-link w-100 mt-2 small text-decoration-none"
              onClick={() => { setMfaToken(null); setMfaCode(''); setLoginError(null); }}
            >
              Back to password sign-in
            </button>
          </form>
        ) : (
          <form onSubmit={submit} noValidate>
            <div className="mb-3">
              <label htmlFor="login-email" className="form-label">Email address</label>
              <div className="position-relative">
                <Mail
                  size={15}
                  color="var(--fe-text-muted)"
                  aria-hidden="true"
                  style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', zIndex: 2 }}
                />
                <input
                  id="login-email"
                  type="email"
                  className="form-control"
                  style={{ paddingLeft: 38, height: 42 }}
                  placeholder="name@example.com"
                  value={email}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'login-email-err' : undefined}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldErrors((p) => ({ ...p, email: null }));
                    setLoginError(null);
                  }}
                  required
                  autoComplete="email"
                />
              </div>
              {fieldErrors.email && (
                <div id="login-email-err" className="field-error" role="alert">
                  <AlertCircle size={12} />
                  {fieldErrors.email}
                </div>
              )}
            </div>

            <div className="mb-3">
              <div className="d-flex justify-content-between align-items-center mb-1">
                <label htmlFor="login-password" className="form-label mb-0">Password</label>
                <Link
                  to="/forgot-password"
                  className="text-decoration-none small"
                  style={{ color: 'var(--fe-accent)', fontSize: '0.75rem', fontWeight: 500 }}
                >
                  Forgot password?
                </Link>
              </div>
              <div className="position-relative">
                <Lock
                  size={15}
                  color="var(--fe-text-muted)"
                  aria-hidden="true"
                  style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', zIndex: 2 }}
                />
                <input
                  id="login-password"
                  type={showPwd ? 'text' : 'password'}
                  className="form-control"
                  style={{ paddingLeft: 38, paddingRight: 40, height: 42 }}
                  placeholder="Enter your password"
                  value={password}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? 'login-pwd-err' : undefined}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldErrors((p) => ({ ...p, password: null }));
                    setLoginError(null);
                  }}
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((s) => !s)}
                  aria-label="Toggle password visibility"
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--fe-text-muted)',
                    padding: 4,
                    display: 'flex',
                    alignItems: 'center',
                    cursor: 'pointer',
                  }}
                >
                  {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              {fieldErrors.password && (
                <div id="login-pwd-err" className="field-error" role="alert">
                  <AlertCircle size={12} />
                  {fieldErrors.password}
                </div>
              )}
            </div>

            <div className="d-flex align-items-center justify-content-between mb-4">
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="rememberMe"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <label className="form-check-label text-muted" htmlFor="rememberMe" style={{ fontSize: '0.8125rem' }}>
                  Keep me signed in
                </label>
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-accent w-100 d-flex align-items-center justify-content-center gap-2 py-2"
              disabled={loading}
              style={{ height: 42 }}
            >
              <span>{loading ? 'Authenticating…' : 'Sign in'}</span>
              {!loading && <ArrowRight size={15} />}
            </button>
          </form>
        )}

        <div className="text-center mt-4 pt-3 border-top" style={{ borderColor: 'var(--fe-border)', fontSize: '0.8125rem' }}>
          <span className="text-muted">Don&apos;t have an account? </span>
          <Link to="/register" className="text-decoration-none fw-semibold" style={{ color: 'var(--fe-accent)' }}>
            Register as passenger
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}
