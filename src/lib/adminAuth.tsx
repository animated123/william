import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { auth } from './firebase';
import { signOut } from 'firebase/auth';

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
          if (res.ok) {
            const data = await res.json();
            tokenRef.current = data.token;
            setToken(data.token);
            setAdmin(data.admin);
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
