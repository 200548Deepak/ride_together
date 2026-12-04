'use client';

import { saveLocalUser, removeLocalUser, getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'driver' | 'passenger';
  phone?: string;
  rating?: number;
  ratings_count?: number;
  grade?: string;
  id_verified?: boolean;
  avatar_url?: string;
}

const TOKEN_KEY = 'ride_together_jwt_token';
const REFRESH_TOKEN_KEY = 'ride_together_refresh_token';
const USER_KEY = 'ride_together_auth_user';

export function isJwtExpired(token: string, skewSeconds: number = 30): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64);
    const payload = JSON.parse(json);
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 <= Date.now() + skewSeconds * 1000;
  } catch {
    return true;
  }
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY) || getCookie('auth_token');
}

export function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(REFRESH_TOKEN_KEY) || getCookie('refresh_token');
}

export function getAuthUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function setAuth(user: AuthUser, token: string, refreshToken?: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEY, token);
  if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    setCookie('refresh_token', refreshToken, 30);
  }
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  setCookie('auth_token', token, 7);

  // Sync with legacy store for component compatibility
  saveLocalUser({
    id: user.id,
    email: user.email,
    name: user.name,
    user_metadata: { name: user.name, role: user.role },
  });

  window.dispatchEvent(new CustomEvent('auth-changed', { detail: { user, token } }));
}

export function clearAuth(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  deleteCookie('auth_token');
  deleteCookie('refresh_token');

  removeLocalUser();

  window.dispatchEvent(new CustomEvent('auth-changed', { detail: null }));
}

export function isLoggedIn(): boolean {
  return !!getAuthUser();
}

/**
 * Ensures we have a non-expired access token (refreshing automatically via /api/auth/refresh
 * if a refreshToken exists, or falling back to Supabase session access_token when configured).
 */
export async function ensureValidAuthToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  const currentToken = getAuthToken();
  if (currentToken && !isJwtExpired(currentToken)) {
    return currentToken;
  }

  // Try refreshing using refresh token if available
  const refresh = getRefreshToken();
  if (refresh && !isJwtExpired(refresh, 0)) {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: refresh }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.token && data.user) {
          setAuth(data.user, data.token, data.refreshToken);
          return data.token;
        }
      }
    } catch {
      // ignore network errors
    }
  }

  // Fallback to Supabase access_token if configured
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        return data.session.access_token;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Returns request headers including a fresh Authorization: Bearer <token> when available.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await ensureValidAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export function onAuthChange(callback: (user: AuthUser | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = () => {
    callback(getAuthUser());
  };

  window.addEventListener('auth-changed', handler);
  window.addEventListener('storage', handler);

  return () => {
    window.removeEventListener('auth-changed', handler);
    window.removeEventListener('storage', handler);
  };
}

// Helpers for cookies
function setCookie(name: string, value: string, days: number): void {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const matches = document.cookie.match(new RegExp(`(?:^|; )${name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1')}=([^;]*)`));
  return matches ? decodeURIComponent(matches[1]) : null;
}

function deleteCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT;`;
}
