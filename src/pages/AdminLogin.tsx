import React, { useState } from 'react';
import { auth, db } from '../lib/firebase';
import { signInWithPopup, GoogleAuthProvider, signOut, signInAnonymously } from 'firebase/auth';
import { doc, getDoc, getDocs, collection, query, where, setDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, ArrowRight, User, Key, AlertCircle } from 'lucide-react';

export const AdminLoginPage = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginMode, setLoginMode] = useState<'google' | 'username'>('username');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  
  const navigate = useNavigate();

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      const user = result.user;

      const isDev = user.email === 'ngugimaina4@gmail.com';
      let isAuthorized = isDev;
      let adminData: any = null;

      try {
        const adminDoc = await getDoc(doc(db, 'admins', user.uid));
        if (adminDoc.exists()) {
          isAuthorized = true;
          adminData = adminDoc.data();
        } else if (user.email) {
          const q = query(collection(db, 'admins'), where('email', '==', user.email.toLowerCase()));
          const snap = await getDocs(q);
          if (!snap.empty) {
            isAuthorized = true;
            adminData = snap.docs[0].data();
            try {
              await setDoc(doc(db, 'admins', user.uid), { ...adminData, uid: user.uid }, { merge: true });
            } catch (e) {
              console.warn("Uid sync note:", e);
            }
          }
        }
      } catch (err) {
        console.warn("Firestore admin lookup note:", err);
      }

      // Fallback check against local admin registry
      if (!isAuthorized && user.email) {
        const cached = localStorage.getItem('firm_admins_registry');
        if (cached) {
          try {
            const list = JSON.parse(cached);
            const found = list.find((a: any) => a.email?.toLowerCase() === user.email?.toLowerCase());
            if (found && found.status !== 'suspended') {
              isAuthorized = true;
              adminData = found;
            }
          } catch (e) {}
        }
      }

      if (isAuthorized) {
        sessionStorage.removeItem('isTempAdmin');
        sessionStorage.setItem('currentAdmin', JSON.stringify({
          name: adminData?.name || user.displayName || 'Authorized Admin',
          email: user.email,
          role: adminData?.role || 'superadmin',
          username: adminData?.username || user.email?.split('@')[0],
          permissions: adminData?.permissions || ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins']
        }));
        navigate('/admin/dashboard');
      } else {
        await signOut(auth);
        setError("Unauthorized access. This Google account is not registered as an authorized firm administrator.");
      }
    } catch (err) {
      console.error("Login error:", err);
      setError("Failed to sign in. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleUsernameLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const cleanUser = username.trim().toLowerCase();
    const cleanPass = password.trim();

    // 1. Check temporary bootstrap credentials ('maina' / 'maina')
    const bootstrapDisabled = localStorage.getItem('disable_bootstrap_maina') === 'true';
    const isMaina = !bootstrapDisabled && cleanUser === 'maina' && cleanPass === 'maina';

    // 2. Check registered admin accounts
    let matchedAdmin: any = null;

    if (isMaina) {
      matchedAdmin = {
        name: 'Maina (System Admin)',
        email: 'ngugimaina4@gmail.com',
        username: 'maina',
        role: 'superadmin',
        designation: 'Managing Partner / System Administrator',
        permissions: ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins'],
        status: 'active'
      };
    } else {
      // Check local cache first
      const localAdmins = localStorage.getItem('firm_admins_registry');
      if (localAdmins) {
        try {
          const list = JSON.parse(localAdmins);
          const found = list.find((a: any) => 
            (a.username?.toLowerCase() === cleanUser || a.email?.toLowerCase() === cleanUser) &&
            a.password === cleanPass
          );
          if (found) {
            matchedAdmin = found;
          }
        } catch (e) {}
      }

      // Check Firestore if not found in local cache
      if (!matchedAdmin) {
        try {
          const q = query(collection(db, 'admins'), where('username', '==', cleanUser));
          const snap = await getDocs(q);
          if (!snap.empty) {
            const data = snap.docs[0].data();
            if (data.password === cleanPass) {
              matchedAdmin = data;
            }
          }
        } catch (e) {
          console.warn("Firestore query note:", e);
        }
      }
    }

    if (!matchedAdmin) {
      setError("Invalid username or password. Please verify your administrator credentials.");
      setLoading(false);
      return;
    }

    if (matchedAdmin.status === 'suspended') {
      setError("This administrator account has been suspended. Please contact the Managing Partner.");
      setLoading(false);
      return;
    }

    try {
      await signInAnonymously(auth);
    } catch (err: any) {
      console.warn("Anonymous sign-in skipped:", err);
    }

    sessionStorage.setItem('isTempAdmin', 'true');
    sessionStorage.setItem('currentAdmin', JSON.stringify({
      name: matchedAdmin.name,
      email: matchedAdmin.email,
      role: matchedAdmin.role || 'partner',
      username: matchedAdmin.username || cleanUser,
      designation: matchedAdmin.designation,
      permissions: matchedAdmin.permissions || ['appointments', 'messages', 'practice', 'blogs', 'team']
    }));

    navigate('/admin/dashboard');
    setLoading(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-brand-navy p-4">
      <div className="max-w-md w-full bg-white p-10 shadow-2xl rounded-sm">
        <div className="text-center mb-10">
          <div className="w-16 h-16 bg-brand-gold/10 text-brand-gold rounded-full flex items-center justify-center mx-auto mb-6">
            <Shield size={32} />
          </div>
          <h1 className="text-3xl font-serif font-bold text-brand-navy">Firm Admin Portal</h1>
          <p className="text-gray-500 mt-2 text-sm">Secure access for William & Co. Advocates</p>
        </div>

        {error && (
          <div className="bg-red-50 text-red-600 p-4 mb-8 text-sm border-l-4 border-red-600">
            {error}
          </div>
        )}

        <div className="space-y-6">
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
                onClick={() => setLoginMode('username')}
                className="w-full text-brand-blue text-xs uppercase tracking-widest font-bold hover:underline"
              >
                Use Username Login
              </button>
            </>
          ) : (
            <form onSubmit={handleUsernameLogin} className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-gray-400">Username</label>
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
                {loading ? 'Processing...' : 'Login to Dashboard'}
              </button>
              <button 
                type="button"
                onClick={() => setLoginMode('google')}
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
      </div>
    </div>
  );
};
