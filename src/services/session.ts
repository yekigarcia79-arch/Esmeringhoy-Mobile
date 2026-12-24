/**
 * Session token storage.
 *
 * Backed by Android Keystore (EsmSecureStore), never AsyncStorage: the token
 * is a bearer credential for the whole account.
 */
import { NativeModules } from 'react-native';

import { auth, setSessionToken, type User } from './api';

const KEY = 'esm.session.token';
const USER_KEY = 'esm.session.user';

interface SecureStore {
  setItem(key: string, value: string): Promise<boolean>;
  getItem(key: string): Promise<string | null>;
  removeItem(key: string): Promise<boolean>;
}

const store = NativeModules.EsmSecureStore as SecureStore | undefined;

async function readCachedUser(): Promise<User | null> {
  if (!store) return null;
  try {
    const raw = await store.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export async function loadSession(): Promise<User | null> {
  if (!store) return null;
  let token: string | null = null;
  try {
    token = await store.getItem(KEY);
  } catch {
    return null;
  }
  if (!token) return null;
  await setSessionToken(token);
  try {
    const me = await auth.me();
    if (me.ok && me.data?.user) {
      await store.setItem(USER_KEY, JSON.stringify(me.data.user)).catch(() => false);
      return me.data.user;
    }
    // Only a token the server actually rejects is dropped. A network failure
    // (status 0) or a 5xx says nothing about the token, and treating it as
    // signed-out is what logged people out whenever the app restarted offline.
    if (me.status === 401 || me.status === 403) {
      await clearSession();
      return null;
    }
  } catch {
    // Inconclusive check: fall through to the cached identity.
  }
  return readCachedUser();
}

export async function saveSession(token: string | undefined, user: User | undefined): Promise<User | null> {
  if (!token) return null;
  await setSessionToken(token);
  if (store) {
    await store.setItem(KEY, token);
    if (user) await store.setItem(USER_KEY, JSON.stringify(user)).catch(() => false);
  }
  return user ?? null;
}

/** Keeps the cached identity in step after a profile edit. */
export async function updateCachedUser(user: User): Promise<void> {
  if (!store) return;
  await store.setItem(USER_KEY, JSON.stringify(user)).catch(() => false);
}

export async function clearSession(): Promise<void> {
  await setSessionToken(null);
  if (store) {
    await store.removeItem(KEY);
    await store.removeItem(USER_KEY).catch(() => false);
  }
}
