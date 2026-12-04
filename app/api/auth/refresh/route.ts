import { NextRequest, NextResponse } from 'next/server';
import { verifyRefreshToken, signAccessToken, signRefreshToken } from '@/lib/jwt';
import { findUserById, findUserByEmail } from '@/lib/userStore';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const refreshToken = body.refreshToken || req.cookies.get('refresh_token')?.value;

    if (!refreshToken) {
      return NextResponse.json(
        { success: false, error: 'Refresh token is required.' },
        { status: 401 }
      );
    }

    const payload = verifyRefreshToken(refreshToken);
    if (!payload) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired refresh token.' },
        { status: 401 }
      );
    }

    const user = findUserById(payload.userId) || (payload.email ? findUserByEmail(payload.email) : null);
    const tokenPayload = {
      userId: user?.id || payload.userId,
      email: user?.email || payload.email,
      name: user?.name || payload.name,
      role: user?.role || payload.role,
    };

    const newAccessToken = signAccessToken(tokenPayload);
    const newRefreshToken = signRefreshToken(tokenPayload);

    const safeUser = user
      ? {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          phone: user.phone,
          rating: user.rating,
          ratings_count: user.ratings_count,
          grade: user.grade,
          id_verified: user.id_verified,
          avatar_url: user.avatar_url,
          created_at: user.created_at,
        }
      : {
          id: payload.userId,
          name: payload.name,
          email: payload.email,
          role: payload.role,
        };

    const response = NextResponse.json({
      success: true,
      user: safeUser,
      token: newAccessToken,
      refreshToken: newRefreshToken,
    });

    response.cookies.set('auth_token', newAccessToken, {
      httpOnly: false,
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
      sameSite: 'lax',
    });

    response.cookies.set('refresh_token', newRefreshToken, {
      httpOnly: false,
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
      sameSite: 'lax',
    });

    return response;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to refresh session.' },
      { status: 500 }
    );
  }
}
