import type { Session } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppleSignInCancelled, requestAppleCredential } from './platform/apple';
import { supabase } from './supabase';

interface AuthContextValue {
  session: Session | null;
  /** False until the stored session has been read. */
  ready: boolean;
  signInWithApple(): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<void>;
  /** Creates the account and signs in. Requires "Confirm email" to be off in Supabase. */
  signUpWithPassword(email: string, password: string): Promise<void>;
  sendEmailCode(email: string): Promise<void>;
  verifyEmailCode(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export class AuthCancelled extends Error {}

/** Sign-up attempted with an email that already has an account. */
export class AccountExists extends Error {}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value: AuthContextValue = {
    session,
    ready,
    async signInWithApple() {
      // Apple receives the SHA-256 of the nonce; Supabase checks the raw value.
      const rawNonce = Crypto.randomUUID();
      const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
      let credential: { identityToken: string | null; fullName: string };
      try {
        credential = await requestAppleCredential(hashedNonce);
      } catch (e) {
        if (e instanceof AppleSignInCancelled) throw new AuthCancelled();
        throw e;
      }
      if (!credential.identityToken) throw new Error('Apple did not return an identity token.');
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
        nonce: rawNonce,
      });
      if (error) throw error;
      // Apple shares the name only on first sign-in; keep it.
      const name = credential.fullName;
      if (name && data.user) {
        await supabase.auth.updateUser({ data: { full_name: name } });
        await supabase
          .from('profiles')
          .update({ display_name: name, updated_at: new Date().toISOString() })
          .eq('id', data.user.id)
          .is('display_name', null);
      }
    },
    async signInWithPassword(email, password) {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        if (error.code === 'invalid_credentials' || error.message === 'Invalid login credentials') throw new Error('Wrong email or password.');
        if (error.code === 'email_not_confirmed') {
          throw new Error('This account is waiting for email confirmation. In Supabase, turn off Authentication → Sign In / Providers → Email → "Confirm email".');
        }
        throw error;
      }
    },
    async signUpWithPassword(email, password) {
      const { data, error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password });
      if (error) {
        if (error.code === 'user_already_exists' || /already registered|already exists/i.test(error.message)) throw new AccountExists(error.message);
        throw error;
      }
      // With email confirmation on, Supabase hides existing accounts by returning a user with no identities.
      if (data.user && data.user.identities?.length === 0) throw new AccountExists('exists');
      if (!data.session) {
        throw new Error(
          'Account created, but Supabase is waiting for email confirmation. In Supabase, turn off Authentication → Sign In / Providers → Email → "Confirm email", then sign in.',
        );
      }
    },
    async sendEmailCode(email) {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
      if (error) throw error;
    },
    async verifyEmailCode(email, code) {
      const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
      if (error) throw error;
    },
    async signOut() {
      // 'local' signs out this device even when offline.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function useUserId(): string {
  const { session } = useAuth();
  if (!session) throw new Error('No signed-in user');
  return session.user.id;
}
