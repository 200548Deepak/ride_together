import { NextResponse } from 'next/server';

export async function POST() {
  const response = NextResponse.json({
    success: true,
    message: 'Logged out successfully.'
  });

  response.cookies.set('auth_token', '', {
    path: '/',
    expires: new Date(0),
    sameSite: 'lax'
  });

  response.cookies.set('refresh_token', '', {
    path: '/',
    expires: new Date(0),
    sameSite: 'lax'
  });

  return response;
}
