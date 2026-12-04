import { NextRequest } from 'next/server';
import { getAuthUserFromRequest } from './jwt';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

export interface AuthenticatedActor {
  id: string;
  email?: string;
  name?: string;
  source: 'jwt' | 'supabase';
}

/**
 * Authenticates the caller via local JWT (Bearer header or auth_token cookie)
 * or via Supabase Auth when configured.
 */
export async function authenticateRequest(req: NextRequest): Promise<AuthenticatedActor | null> {
  // 1. Check local JWT (Bearer header or auth_token cookie)
  const jwtUser = getAuthUserFromRequest(req);
  if (jwtUser) {
    return {
      id: jwtUser.userId,
      email: jwtUser.email,
      name: jwtUser.name,
      source: 'jwt',
    };
  }

  // 2. Check Supabase Auth token if configured
  const authHeader = req.headers.get('authorization');
  if (isSupabaseConfigured() && authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    if (token) {
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.auth.getUser(token);
        if (!error && data?.user) {
          return {
            id: data.user.id,
            email: data.user.email,
            name: data.user.user_metadata?.name || data.user.email?.split('@')[0],
            source: 'supabase',
          };
        }
      } catch (err) {
        console.warn('Supabase auth verification failed:', err);
      }
    }
  }

  return null;
}
