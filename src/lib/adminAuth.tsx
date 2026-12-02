import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { auth, db } from './firebase';
import { signOut, User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';

export const PRIMARY_GOOGLE_ADMIN_EMAIL = 'ngugimaina4@gmail.com';
const ALL_ADMIN_PERMISSIONS = ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins'];

export interface AdminSessionUser {
  id: string;
  name: string;
  email: string;
  username: string;
  role: 'superadmin' | 'partner' | 'associate' | 'editor';
  designation?: string;
  permissions: string[];
  authMethod: 'google' | 'password';
}

interface AdminAuthContextValue {
  token: string | null;
  admin: AdminSessionUser | null;
  authReady: boolean;
  setSession: (token: string, admin: AdminSessionUser) => void;
  clearSession: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export async function safeParseJsonResponse(res: Response): Promise<Record<string, any> | null> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
    return null;
  }
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isStaticHostUnavailableResponse(res: Response, parsedJson: Record<string, any> | null): boolean {
  if (res.status === 405) return true;
  if (!parsedJson && (res.status === 404 || res.status === 200 || res.status === 501)) return true;
  return false;
}

export async function authorizeFirebaseAdminFallback(
  firebaseUser: FirebaseUser
): Promise<{ token: string; admin: AdminSessionUser } | null> {
  if (!firebaseUser.email || !firebaseUser.emailVerified) {
    return null;
  }

  const email = firebaseUser.email.toLowerCase();
  if (email === PRIMARY_GOOGLE_ADMIN_EMAIL) {
    return {
      token: 'firebase-direct',
      admin: {
        id: firebaseUser.uid || 'primary-google-admin',
        name: firebaseUser.displayName || 'Managing Partner',
        email,
        username: email.split('@')[0],
        role: 'superadmin',
        designation: 'Managing Partner',
        permissions: [...ALL_ADMIN_PERMISSIONS],
        authMethod: 'google'
      }
    };
  }

  try {
    const adminSnap = await getDoc(doc(db, 'admins', email));
    if (!adminSnap.exists()) {
      return null;
    }
    const data = adminSnap.data();
    if (data.status === 'suspended') {
      return null;
    }
    const role = (['superadmin', 'partner', 'associate', 'editor'].includes(data.role)
      ? data.role
      : 'partner') as AdminSessionUser['role'];

    return {
      token: 'firebase-direct',
      admin: {
        id: firebaseUser.uid || email,
        name: typeof data.name === 'string' && data.name ? data.name : (firebaseUser.displayName || email),
        email,
        username: typeof data.username === 'string' && data.username ? data.username : email.split('@')[0],
        role,
        designation: typeof data.designation === 'string' ? data.designation : undefined,
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        authMethod: 'google'
      }
    };
  } catch (err) {
    console.warn('Firestore admin fallback check failed:', err);
    return null;
  }
}

export const AdminAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Hold Bearer token and admin session strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminSessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    // Clean up any legacy insecure client-storage tokens if present from older builds
    try {
      sessionStorage.removeItem('isTempAdmin');
      sessionStorage.removeItem('currentAdmin');
      localStorage.removeItem('firm_admins_registry');
      localStorage.removeItem('disable_bootstrap_maina');
    } catch {
      // Ignore storage access errors
    }

    const unsubscribe = auth.onAuthStateChanged(async (firebaseUser) => {
      if (firebaseUser && !firebaseUser.isAnonymous && !tokenRef.current) {
        try {
          const idToken = await firebaseUser.getIdToken();
          const res = await fetch('/api/admin/login/google', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
          });
          const data = await safeParseJsonResponse(res);

          if (res.ok && data?.token && data?.admin) {
            tokenRef.current = data.token;
            setToken(data.token);
            setAdmin(data.admin);
          } else if (isStaticHostUnavailableResponse(res, data)) {
            const fallback = await authorizeFirebaseAdminFallback(firebaseUser);
            if (fallback) {
              tokenRef.current = fallback.token;
              setToken(fallback.token);
              setAdmin(fallback.admin);
            }
          }
        } catch (err) {
          console.error('Failed to restore Google admin session:', err);
        }
      }
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  const setSession = (newToken: string, newAdmin: AdminSessionUser) => {
    tokenRef.current = newToken;
    setToken(newToken);
    setAdmin(newAdmin);
    setAuthReady(true);
  };

  const clearSession = async () => {
    tokenRef.current = null;
    setToken(null);
    setAdmin(null);
    try {
      await signOut(auth);
    } catch {
      // Ignore sign-out errors
    }
  };

  return (
    <AdminAuthContext.Provider value={{ token, admin, authReady, setSession, clearSession }}>
      {children}
    </AdminAuthContext.Provider>
  );
};

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside AdminAuthProvider');
  }
  return ctx;
}
