'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabase';
import { api } from './api';
import { useRouter, usePathname } from 'next/navigation';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  token: string | null;
  profile: any | null;
  loading: boolean;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, metadata?: Record<string, any>) => Promise<{ error?: string; user?: any; session?: any }>;
  resendConfirmationEmail: (email: string) => Promise<{ error?: string; success?: boolean }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  token: null,
  profile: null,
  loading: true,
  isConfigured: false,
  signIn: async () => ({}),
  signUp: async () => ({}),
  resendConfirmationEmail: async () => ({}),
  signOut: async () => {},
  refreshProfile: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const loadUserProfile = async () => {
    try {
      const p = await api.getProfile();
      setProfile(p);
    } catch (e) {
      console.warn('[ApplyRecall Auth] Could not fetch profile:', e);
    }
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      // In unconfigured dev mode, check if we have an existing dev/token session or load dev profile
      const localToken = typeof window !== 'undefined' ? localStorage.getItem('applyrecall_token') : null;
      if (localToken) {
        setToken(localToken);
      }
      loadUserProfile().finally(() => setLoading(false));
      return;
    }

    // Initialize Supabase Auth session
    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      setSession(initialSession);
      setUser(initialSession?.user ?? null);
      if (initialSession?.access_token) {
        setToken(initialSession.access_token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('applyrecall_token', initialSession.access_token);
        }
        loadUserProfile().finally(() => setLoading(false));
      } else {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('applyrecall_token');
        }
        setLoading(false);
      }
    });

    // Listen for auth state changes (login, logout, refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      setSession(newSession);
      setUser(newSession?.user ?? null);

      if (newSession?.access_token) {
        setToken(newSession.access_token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('applyrecall_token', newSession.access_token);
        }
        await loadUserProfile();
      } else {
        setToken(null);
        setProfile(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('applyrecall_token');
        }
      }
      setLoading(false);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

const AUTH_UNAVAILABLE_MSG = 'Sign-in is temporarily unavailable. Please try again shortly.';

function friendlyAuthError(msg?: string): string {
  if (!msg) return 'Something went wrong. Please try again.';
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) return 'Incorrect email or password. Please try again.';
  if (lower.includes('email not confirmed')) return 'Please verify your email address first — check your inbox for the confirmation link.';
  if (lower.includes('user already registered')) return 'An account with this email already exists. Try signing in instead.';
  if (lower.includes('password should be at least')) return 'Please use a password with at least 6 characters.';
  if (lower.includes('rate limit') || lower.includes('too many requests')) return 'Too many attempts. Please wait a minute and try again.';
  if (lower.includes('failed to fetch') || lower.includes('network')) return 'Could not reach the server. Check your internet connection and try again.';
  return msg;
}

  const signIn = async (email: string, password: string) => {
    if (!isSupabaseConfigured) {
      return { error: AUTH_UNAVAILABLE_MSG };
    }
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        return { error: friendlyAuthError(error.message) };
      }
      if (data.session) {
        setSession(data.session);
        setUser(data.user);
        setToken(data.session.access_token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('applyrecall_token', data.session.access_token);
        }
        await loadUserProfile();
        router.push('/overview');
      }
      return {};
    } catch (e: any) {
      return { error: friendlyAuthError(e?.message) };
    }
  };

  const signUp = async (email: string, password: string, metadata?: Record<string, any>) => {
    if (!isSupabaseConfigured) {
      return { error: AUTH_UNAVAILABLE_MSG };
    }
    const emailRedirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : undefined;

    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: metadata || {},
          emailRedirectTo,
        },
      });
      if (error) {
        return { error: friendlyAuthError(error.message) };
      }
      if (data.session) {
        setSession(data.session);
        setUser(data.user);
        setToken(data.session.access_token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('applyrecall_token', data.session.access_token);
        }
        // Create profile record if metadata provided
        if (metadata?.full_name) {
          try {
            await api.updateProfile({
              full_name: metadata.full_name,
              college: metadata.college || '',
              graduation_year: metadata.graduation_year || '',
            });
          } catch (e) {
            console.warn('Profile initialization error:', e);
          }
        }
        await loadUserProfile();
        router.push('/overview');
      }
      return { user: data.user, session: data.session };
    } catch (e: any) {
      return { error: friendlyAuthError(e?.message) };
    }
  };

  const resendConfirmationEmail = async (email: string) => {
    if (!isSupabaseConfigured) {
      return { error: AUTH_UNAVAILABLE_MSG };
    }
    const emailRedirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : undefined;

    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: {
          emailRedirectTo,
        },
      });
      if (error) {
        return { error: friendlyAuthError(error.message) };
      }
      return { success: true };
    } catch (e: any) {
      return { error: friendlyAuthError(e?.message) };
    }
  };

  const signOut = async () => {
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    setUser(null);
    setSession(null);
    setToken(null);
    setProfile(null);
    if (typeof window !== 'undefined') {
      localStorage.removeItem('applyrecall_token');
    }
    router.push('/');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        token,
        profile,
        loading,
        isConfigured: isSupabaseConfigured,
        signIn,
        signUp,
        resendConfirmationEmail,
        signOut,
        refreshProfile: loadUserProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
