import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/serverAuth';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';
import { cancelSharedRide, getSharedRideById } from '@/lib/ridesStore';
import { isRideCompletedOrFinished } from '@/lib/rideLifecycle';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const rideId = params.id;
    if (!rideId) {
      return NextResponse.json(
        { success: false, error: 'Ride ID is required.' },
        { status: 400 }
      );
    }

    // 1. Authenticate driver (JWT or Supabase Auth)
    const driver = await authenticateRequest(req);
    if (!driver) {
      return NextResponse.json(
        {
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to cancel a ride.',
        },
        { status: 401 }
      );
    }

    // 2. If Supabase is configured and rideId is UUID, call cancel_ride_atomic RPC first
    if (isSupabaseConfigured() && UUID_REGEX.test(rideId)) {
      try {
        const supabase = getSupabaseClient();
        const { data: rpcResult, error: rpcError } = await supabase.rpc('cancel_ride_atomic', {
          p_ride_id: rideId,
          p_driver_id: driver.id,
        });

        if (!rpcError && rpcResult) {
          if (!rpcResult.success) {
            const statusCode =
              rpcResult.code === 'FORBIDDEN'
                ? 403
                : rpcResult.code === 'RIDE_NOT_FOUND'
                ? 404
                : 409;
            return NextResponse.json(rpcResult, { status: statusCode });
          }

          // Mirror cancellation in local store if present
          if (getSharedRideById(rideId)) {
            cancelSharedRide(rideId, driver.id, driver.email);
          }

          return NextResponse.json(rpcResult, { status: 200 });
        }
      } catch (rpcErr) {
        console.warn('Supabase cancel_ride_atomic RPC fallback note:', rpcErr);
      }
    }

    // 3. Cancel ride in shared store
    const storeResult = cancelSharedRide(rideId, driver.id, driver.email);

    if (!storeResult.success) {
      // Fallback to direct Supabase table update if ride isn't in local store
      if (storeResult.code === 'RIDE_NOT_FOUND' && isSupabaseConfigured()) {
        const supabase = getSupabaseClient();
        const query = UUID_REGEX.test(rideId)
          ? supabase.from('rides').select('*').eq('id', rideId).single()
          : supabase.from('rides').select('*').eq('multimodal_id', rideId).single();

        const { data: ride, error: fetchErr } = await query;
        if (fetchErr || !ride) {
          return NextResponse.json(
            { success: false, code: 'RIDE_NOT_FOUND', error: 'Ride not found.' },
            { status: 404 }
          );
        }

        if (ride.driver_id !== driver.id) {
          return NextResponse.json(
            { success: false, code: 'FORBIDDEN', error: 'Only the ride owner can cancel this ride.' },
            { status: 403 }
          );
        }

        if (isRideCompletedOrFinished(ride)) {
          return NextResponse.json(
            {
              success: false,
              code: 'RIDE_COMPLETED',
              error: 'Cannot cancel a ride that has already finished or been completed.',
            },
            { status: 409 }
          );
        }

        if (ride.status?.toLowerCase() === 'cancelled') {
          return NextResponse.json(
            { success: false, code: 'ALREADY_CANCELLED', error: 'Ride is already cancelled.' },
            { status: 409 }
          );
        }

        const nowIso = new Date().toISOString();
        const { data: updatedRide, error: rideUpdErr } = await supabase
          .from('rides')
          .update({
            status: 'cancelled',
            available_seats: 0,
            cancelled_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', ride.id)
          .select()
          .single();

        if (rideUpdErr) {
          return NextResponse.json(
            { success: false, error: rideUpdErr.message || 'Failed to cancel ride.' },
            { status: 500 }
          );
        }

        const { data: affectedBookings } = await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: driver.id,
            updated_at: nowIso,
          })
          .eq('trip_id', ride.id)
          .neq('status', 'cancelled')
          .select();

        return NextResponse.json({
          success: true,
          ride: updatedRide,
          affected_bookings: affectedBookings || [],
          affected_bookings_count: (affectedBookings || []).length,
          message: 'Ride and all active passenger bookings have been cancelled.',
        });
      }

      const status =
        storeResult.code === 'FORBIDDEN'
          ? 403
          : storeResult.code === 'RIDE_NOT_FOUND'
          ? 404
          : 409;

      return NextResponse.json(
        {
          success: false,
          code: storeResult.code,
          error: storeResult.error || 'Failed to cancel ride.',
        },
        { status }
      );
    }

    // 4. Sync cancellation to Supabase if configured
    if (isSupabaseConfigured() && storeResult.ride) {
      try {
        const supabase = getSupabaseClient();
        const nowIso = storeResult.ride.cancelled_at || new Date().toISOString();
        await supabase
          .from('rides')
          .update({
            status: 'cancelled',
            available_seats: 0,
            cancelled_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', storeResult.ride.id);

        await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: driver.id,
            updated_at: nowIso,
          })
          .eq('trip_id', storeResult.ride.id)
          .neq('status', 'cancelled');
      } catch (dbErr) {
        console.warn('Supabase ride cancellation sync note:', dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      ride: storeResult.ride,
      affected_bookings: storeResult.affectedBookings || [],
      affected_bookings_count: (storeResult.affectedBookings || []).length,
      message: 'Ride and all active passenger bookings have been cancelled.',
    });
  } catch (err: unknown) {
    console.error('Unhandled ride cancel error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'An unexpected error occurred while cancelling the ride.',
      },
      { status: 500 }
    );
  }
}
