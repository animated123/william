import React, { useState, useEffect } from 'react';
import { auth } from '../lib/firebase';
import { signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, ArrowRight, User, Key, UserPlus, CheckCircle2 } from 'lucide-react';
import {
  useAdminAuth,
  safeParseJsonResponse,
  isStaticHostUnavailableResponse,
  authorizeFirebaseAdminFallback
} from '../lib/adminAuth';

export const AdminLoginPage = () => {
  const [loading, setLoading] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginMode, setLoginMode] = useState<'google' | 'username'>('google');

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // First-run claim/setup state
  const [setupName, setSetupName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const { token, setSession } = useAdminAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (token) {
      navigate('/admin/dashboard', { replace: true });
      return;
    }

    const checkBootstrap = async () => {
      try {
        const res = await fetch('/api/admin/bootstrap-status');
        const data = await safeParseJsonResponse(res);
        if (res.ok && data) {
          setNeedsSetup(Boolean(data.needsSetup));
        }
      } catch (err) {
        console.warn('Could not check admin setup status:', err);
      } finally {
        setCheckingSetup(false);
      }
    };
    checkBootstrap();
  }, [token, navigate]);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const googleEmail = result.user.email || 'unknown email';
      const idToken = await result.user.getIdToken();

      const res = await fetch('/api/admin/login/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });

      const data = await safeParseJsonResponse(res);

      // If deployed on a static-only host (e.g. HTTP 405 Method Not Allowed or HTML 404),
      // authenticate directly against verified Firebase Auth + Firestore rules.
      if (isStaticHostUnavailableResponse(res, data)) {
        const fallbackSession = await authorizeFirebaseAdminFallback(result.user);
        if (fallbackSession) {
          setSession(fallbackSession.token, fallbackSession.admin);
          navigate('/admin/dashboard');
          return;
        }
        await signOut(auth);
        setError(`Google account (${googleEmail}) is not registered as an authorized firm administrator.`);
        return;
      }

      if (!data) {
        await signOut(auth);
        setError(`Authentication server returned an unexpected response (HTTP ${res.status}). Ensure the server is running and redeployed.`);
        return;
      }

      if (!res.ok) {
        await signOut(auth);
        const serverMsg = typeof data.error === 'string' && data.error.trim()
          ? data.error
          : 'Unauthorized access. This area is restricted to authorized firm administrators.';
        setError(`${serverMsg} (${googleEmail}, HTTP ${res.status})`);
        return;
      }

      setSession(data.token, data.admin);
      navigate('/admin/dashboard');
    } catch (err: any) {
      console.error('Google login error:', err);
      const code = typeof err?.code === 'string' ? err.code : '';
      if (code === 'auth/popup-blocked') {
        setError('Sign-in popup was blocked by your browser. Please allow popups for this site or use Username & Password below.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in window was closed before completing.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(`Domain "${window.location.hostname}" is not authorized for Google Sign-In in Firebase Console. Use Username & Password below.`);
      } else {
        setError(code ? `Google sign-in failed (${code}). Try Username & Password below.` : 'Failed to sign in with Google. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleUsernameLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password
        })
      });

      const data = await safeParseJsonResponse(res);
      if (isStaticHostUnavailableResponse(res, data)) {
        setError(`This host serves static files only (HTTP ${res.status}) without the Node API server. Please use "Sign in with Google" (ngugimaina4@gmail.com) instead.`);
        return;
      }

      if (!data) {
        setError(`Authentication API returned non-JSON response (HTTP ${res.status}). Please re-publish/restart the server or use Google Sign-In.`);
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Invalid username or password.');
        return;
      }

      setSession(data.token, data.admin);
      navigate('/admin/dashboard');
    } catch (err) {
      console.error('Login error:', err);
      setError('Unable to reach authentication server. Please check your connection or use Google Sign-In.');
    } finally {
      setLoading(false);
    }
  };

  const handleInitialSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: setupName.trim(),
          email: setupEmail.trim(),
          username: setupUsername.trim(),
          password: setupPassword
        })
      });

      const data = await safeParseJsonResponse(res);
      if (!data) {
        setError(`Setup endpoint returned an unexpected response (HTTP ${res.status}). Please ensure the backend server is running.`);
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Failed to complete initial administrator setup.');
        if (res.status === 403) {
          setNeedsSetup(false);
        }
        return;
      }

      setSession(data.token, data.admin);
      navigate('/admin/dashboard');
    } catch (err) {
      console.error('Bootstrap setup error:', err);
      setError('Failed to save initial administrator credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-brand-navy p-4">
      <div className="max-w-md w-full bg-white p-8 md:p-10 shadow-2xl rounded-sm">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-brand-gold/10 text-brand-gold rounded-full flex items-center justify-center mx-auto mb-6">
            <Shield size={32} />
          </div>
          <h1 className="text-3xl font-serif font-bold text-brand-navy">Firm Admin Portal</h1>
          <p className="text-gray-500 mt-2 text-sm">Secure access for William & Co. Advocates</p>
        </div>

        {error && (
          <div className="bg-red-50 text-red-600 p-4 mb-6 text-sm border-l-4 border-red-600">
            {error}
          </div>
        )}

        {checkingSetup ? (
          <div className="flex items-center justify-center py-8">
            <div className="w-8 h-8 border-2 border-brand-gold border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : (
          <div className="space-y-6">
            {needsSetup && (
              <div className="bg-amber-50 border border-amber-200 p-4 rounded-sm space-y-3">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-xs uppercase tracking-wider">
                  <UserPlus size={16} className="text-amber-700" />
                  First-Run Administrator Setup
                </div>
                <p className="text-[11px] text-amber-800 leading-relaxed">
                  Claim the initial Managing Partner account or sign in with your authorized Google account below. This setup form locks permanently once claimed.
                </p>
                <form onSubmit={handleInitialSetup} className="space-y-3 pt-1">
                  <input
                    type="text"
                    required
                    value={setupName}
                    onChange={e => setSetupName(e.target.value)}
                    placeholder="Full Name (e.g. William Mbugua)"
                    className="w-full px-3 py-2.5 bg-white border border-amber-200 outline-none focus:ring-1 focus:ring-brand-gold text-xs"
                  />
                  <input
                    type="email"
                    required
                    value={setupEmail}
                    onChange={e => setSetupEmail(e.target.value)}
                    placeholder="Official Email Address"
                    className="w-full px-3 py-2.5 bg-white border border-amber-200 outline-none focus:ring-1 focus:ring-brand-gold text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={setupUsername}
                    onChange={e => setSetupUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
                    placeholder="Choose Username (3+ characters)"
                    className="w-full px-3 py-2.5 bg-white border border-amber-200 outline-none focus:ring-1 focus:ring-brand-gold text-xs font-mono"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupPassword}
                    onChange={e => setSetupPassword(e.target.value)}
                    placeholder="Create Strong Password (8+ chars)"
                    className="w-full px-3 py-2.5 bg-white border border-amber-200 outline-none focus:ring-1 focus:ring-brand-gold text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupConfirmPassword}
                    onChange={e => setSetupConfirmPassword(e.target.value)}
                    placeholder="Confirm Password"
                    className="w-full px-3 py-2.5 bg-white border border-amber-200 outline-none focus:ring-1 focus:ring-brand-gold text-xs"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full btn-primary py-3 text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <CheckCircle2 size={15} />
                    {loading ? 'Securing Account...' : 'Claim Initial Admin Account'}
                  </button>
                </form>
              </div>
            )}

            {loginMode === 'google' ? (
              <>
                <button
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="w-full btn-primary py-4 flex items-center justify-center gap-3 disabled:opacity-50"
                >
                  {loading ? 'Authenticating...' : (
                    <>
                      Sign in with Google <ArrowRight size={18} />
                    </>
                  )}
                </button>
                <button
                  onClick={() => { setLoginMode('username'); setError(null); }}
                  className="w-full py-3 border border-brand-navy/20 text-brand-navy hover:border-brand-gold hover:text-brand-gold transition-colors text-xs uppercase tracking-widest font-bold"
                >
                  Use Username & Password
                </button>
              </>
            ) : (
              <form onSubmit={handleUsernameLogin} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-gray-400">Username or Email</label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300" size={16} />
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 bg-brand-light border-none outline-none focus:ring-1 focus:ring-brand-gold text-sm"
                      placeholder="Enter username"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-gray-400">Password</label>
                  <div className="relative">
                    <Key className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300" size={16} />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 bg-brand-light border-none outline-none focus:ring-1 focus:ring-brand-gold text-sm"
                      placeholder="Enter password"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full btn-primary py-4 flex items-center justify-center gap-3 disabled:opacity-50"
                >
                  {loading ? 'Verifying...' : 'Login to Dashboard'}
                </button>
                <button
                  type="button"
                  onClick={() => { setLoginMode('google'); setError(null); }}
                  className="w-full text-brand-blue text-xs uppercase tracking-widest font-bold hover:underline"
                >
                  Back to Google Login
                </button>
              </form>
            )}

            <div className="p-4 bg-brand-light rounded-sm border border-gray-100 flex items-start gap-3">
              <Lock className="text-brand-gold shrink-0 mt-1" size={18} />
              <p className="text-[11px] text-gray-500 leading-relaxed uppercase tracking-wider">
                By continuing, you agree that you are an authorized representative of the firm.
                Unauthorized access attempts are logged and monitored.
              </p>
            </div>

            <button
              onClick={() => navigate('/')}
              className="w-full text-gray-400 text-xs uppercase tracking-widest hover:text-brand-navy transition-colors"
            >
              Return to Public Website
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
