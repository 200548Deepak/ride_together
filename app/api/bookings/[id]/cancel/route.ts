import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/serverAuth';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';
import { cancelSharedBooking, getSharedBookingById } from '@/lib/ridesStore';
import { isRideCompletedOrFinished } from '@/lib/rideLifecycle';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleCancelBooking(
  req: NextRequest,
  bookingId: string
) {
  try {
    if (!bookingId) {
      return NextResponse.json(
        { success: false, error: 'Booking ID is required.' },
        { status: 400 }
      );
    }

    // 1. Authenticate caller (JWT or Supabase Auth)
    const actor = await authenticateRequest(req);
    if (!actor) {
      return NextResponse.json(
        {
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to cancel a booking.',
        },
        { status: 401 }
      );
    }

    // 2. If Supabase is configured and bookingId looks like a UUID, invoke cancel_booking_atomic RPC
    if (isSupabaseConfigured() && UUID_REGEX.test(bookingId)) {
      try {
        const supabase = getSupabaseClient();
        const { data: rpcResult, error: rpcError } = await supabase.rpc('cancel_booking_atomic', {
          p_booking_id: bookingId,
          p_actor_id: actor.id,
        });

        if (!rpcError && rpcResult) {
          if (!rpcResult.success) {
            const statusCode =
              rpcResult.code === 'FORBIDDEN'
                ? 403
                : rpcResult.code === 'BOOKING_NOT_FOUND' || rpcResult.code === 'RIDE_NOT_FOUND'
                ? 404
                : 409;
            return NextResponse.json(rpcResult, { status: statusCode });
          }

          // Mirror cancellation in local store if present
          if (getSharedBookingById(bookingId)) {
            cancelSharedBooking(bookingId, actor.id, actor.email);
          }

          return NextResponse.json(rpcResult, { status: 200 });
        }
      } catch (rpcErr) {
        console.warn('Supabase cancel_booking_atomic RPC fallback note:', rpcErr);
      }
    }

    // 3. Shared store cancellation (atomic in-memory + persistent JSON)
    const storeResult = cancelSharedBooking(bookingId, actor.id, actor.email);

    if (!storeResult.success) {
      // Fallback: if Supabase is configured and booking wasn't in local store, handle directly via Supabase tables
      if (storeResult.code === 'BOOKING_NOT_FOUND' && isSupabaseConfigured() && UUID_REGEX.test(bookingId)) {
        const supabase = getSupabaseClient();
        const { data: booking, error: fetchErr } = await supabase
          .from('bookings')
          .select('*, rides:trip_id(*)')
          .eq('id', bookingId)
          .single();

        if (fetchErr || !booking) {
          return NextResponse.json(
            { success: false, code: 'BOOKING_NOT_FOUND', error: 'Booking not found.' },
            { status: 404 }
          );
        }

        const ride = booking.rides;
        if (booking.passenger_id !== actor.id && ride?.driver_id !== actor.id) {
          return NextResponse.json(
            { success: false, code: 'FORBIDDEN', error: 'You are not authorized to cancel this booking.' },
            { status: 403 }
          );
        }

        if (booking.status?.toLowerCase() === 'completed' || (ride && isRideCompletedOrFinished(ride))) {
          return NextResponse.json(
            {
              success: false,
              code: 'RIDE_COMPLETED',
              error: 'Cannot cancel a booking once the ride has finished or been completed.',
            },
            { status: 409 }
          );
        }

        if (booking.status?.toLowerCase() === 'cancelled') {
          return NextResponse.json(
            { success: false, code: 'ALREADY_CANCELLED', error: 'Booking is already cancelled.' },
            { status: 409 }
          );
        }

        const nowIso = new Date().toISOString();
        const prevStatus = booking.status?.toLowerCase();
        const seatsReserved = booking.seats_reserved || booking.seats_booked || 1;

        const { data: updatedBooking, error: updErr } = await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: actor.id,
            updated_at: nowIso,
          })
          .eq('id', bookingId)
          .select()
          .single();

        if (updErr) {
          return NextResponse.json(
            { success: false, error: updErr.message || 'Failed to cancel booking.' },
            { status: 500 }
          );
        }

        let updatedSeats = ride?.available_seats ?? 0;
        if (ride && prevStatus === 'confirmed' && ride.status !== 'cancelled') {
          updatedSeats = Math.min(ride.total_seats, (ride.available_seats || 0) + seatsReserved);
          await supabase
            .from('rides')
            .update({ available_seats: updatedSeats, updated_at: nowIso })
            .eq('id', ride.id);
        }

        return NextResponse.json({
          success: true,
          booking: updatedBooking,
          ride: ride ? { id: ride.id, status: ride.status, available_seats: updatedSeats } : undefined,
          seats_restored: prevStatus === 'confirmed' ? seatsReserved : 0,
          message: 'Booking cancelled successfully.',
        });
      }

      const status =
        storeResult.code === 'FORBIDDEN'
          ? 403
          : storeResult.code === 'BOOKING_NOT_FOUND'
          ? 404
          : 409;

      return NextResponse.json(
        {
          success: false,
          code: storeResult.code,
          error: storeResult.error || 'Failed to cancel booking.',
        },
        { status }
      );
    }

    // 4. Sync cancellation to Supabase if configured
    if (isSupabaseConfigured()) {
      try {
        const supabase = getSupabaseClient();
        const nowIso = storeResult.booking?.cancelled_at || new Date().toISOString();
        await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: actor.id,
            updated_at: nowIso,
          })
          .eq('id', bookingId);

        if (storeResult.ride && storeResult.seatsRestored && storeResult.seatsRestored > 0) {
          await supabase
            .from('rides')
            .update({
              available_seats: storeResult.ride.available_seats,
              updated_at: nowIso,
            })
            .eq('id', storeResult.ride.id);
        }
      } catch (dbErr) {
        console.warn('Supabase booking cancellation sync note:', dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      booking: storeResult.booking,
      ride: storeResult.ride
        ? {
            id: storeResult.ride.id,
            status: storeResult.ride.status,
            available_seats: storeResult.ride.available_seats,
            total_seats: storeResult.ride.total_seats,
          }
        : undefined,
      seats_restored: storeResult.seatsRestored || 0,
      message: 'Booking cancelled and seats freed successfully.',
    });
  } catch (err: unknown) {
    console.error('Unhandled booking cancel error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'An unexpected error occurred while cancelling the booking.',
      },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  return handleCancelBooking(req, params.id);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  return handleCancelBooking(req, params.id);
}
