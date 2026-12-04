import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/serverAuth';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';
import { completeSharedRide, getSharedRideById } from '@/lib/ridesStore';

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

    // 1. Authenticate driver via Supabase Auth or JWT
    const driver = await authenticateRequest(req);
    if (!driver) {
      return NextResponse.json(
        {
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to complete a ride.',
        },
        { status: 401 }
      );
    }

    // 2. If Supabase is configured and rideId is a UUID, call complete_ride_atomic RPC
    if (isSupabaseConfigured() && UUID_REGEX.test(rideId)) {
      try {
        const supabase = getSupabaseClient();
        const { data: rpcResult, error: rpcError } = await supabase.rpc('complete_ride_atomic', {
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

          if (getSharedRideById(rideId)) {
            completeSharedRide(rideId, driver.id, driver.email);
          }

          return NextResponse.json(rpcResult, { status: 200 });
        }
      } catch (rpcErr) {
        console.warn('Supabase complete_ride_atomic RPC fallback note:', rpcErr);
      }
    }

    // 3. Complete ride in shared store
    const storeResult = completeSharedRide(rideId, driver.id, driver.email);

    if (!storeResult.success) {
      // Fallback to direct Supabase table updates if ride only exists in Supabase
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
            { success: false, code: 'FORBIDDEN', error: 'Only the driver who published this ride can mark it as completed.' },
            { status: 403 }
          );
        }

        if (ride.status?.toLowerCase() === 'cancelled') {
          return NextResponse.json(
            { success: false, code: 'RIDE_CANCELLED', error: 'Cancelled rides cannot be marked as completed.' },
            { status: 409 }
          );
        }

        if (ride.status?.toLowerCase() === 'completed') {
          return NextResponse.json(
            { success: false, code: 'ALREADY_COMPLETED', error: 'This ride has already been completed.' },
            { status: 409 }
          );
        }

        const nowIso = new Date().toISOString();
        const { data: updatedRide, error: updErr } = await supabase
          .from('rides')
          .update({
            status: 'completed',
            completed_at: nowIso,
            available_seats: 0,
            updated_at: nowIso,
          })
          .eq('id', ride.id)
          .select()
          .single();

        if (updErr) {
          return NextResponse.json(
            { success: false, error: updErr.message || 'Failed to complete ride.' },
            { status: 500 }
          );
        }

        const { data: completedBookings } = await supabase
          .from('bookings')
          .update({ status: 'completed', updated_at: nowIso })
          .eq('trip_id', ride.id)
          .in('status', ['confirmed', 'CONFIRMED'])
          .select();

        const { data: cancelledPending } = await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: driver.id,
            updated_at: nowIso,
          })
          .eq('trip_id', ride.id)
          .in('status', ['pending', 'PENDING'])
          .select();

        const allUpdated = [...(completedBookings || []), ...(cancelledPending || [])];

        return NextResponse.json({
          success: true,
          ride: updatedRide,
          updated_bookings: allUpdated,
          updated_bookings_count: allUpdated.length,
          message: 'Ride marked as completed.',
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
          error: storeResult.error || 'Failed to complete ride.',
        },
        { status }
      );
    }

    // 4. Sync completion to Supabase if configured
    if (isSupabaseConfigured() && storeResult.ride) {
      try {
        const supabase = getSupabaseClient();
        const nowIso = storeResult.ride.completed_at || new Date().toISOString();
        await supabase
          .from('rides')
          .update({
            status: 'completed',
            completed_at: nowIso,
            available_seats: 0,
            updated_at: nowIso,
          })
          .eq('id', storeResult.ride.id);

        await supabase
          .from('bookings')
          .update({ status: 'completed', updated_at: nowIso })
          .eq('trip_id', storeResult.ride.id)
          .in('status', ['confirmed', 'CONFIRMED']);

        await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: driver.id,
            updated_at: nowIso,
          })
          .eq('trip_id', storeResult.ride.id)
          .in('status', ['pending', 'PENDING']);
      } catch (dbErr) {
        console.warn('Supabase ride completion sync note:', dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      ride: storeResult.ride,
      updated_bookings: storeResult.updatedBookings || [],
      updated_bookings_count: (storeResult.updatedBookings || []).length,
      message: 'Ride marked as completed.',
    });
  } catch (err: unknown) {
    console.error('Unhandled ride complete error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'An unexpected error occurred while completing the ride.',
      },
      { status: 500 }
    );
  }
}
