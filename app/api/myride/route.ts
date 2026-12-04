import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/serverAuth';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';
import { getSharedRidesByDriver, getSharedBookingsByPassenger } from '@/lib/ridesStore';
import { getNormalizedRideStatus, NormalizedRideLifecycle } from '@/lib/rideLifecycle';

export interface MyRideEntry {
  entry_id: string;
  role: 'driver' | 'passenger';
  lifecycle_status: NormalizedRideLifecycle;
  raw_ride_status: string;
  booking_status?: string;
  ride_id: string;
  multimodal_id?: string;
  booking_id?: string;
  departure_city: string;
  departure_location_name: string;
  departure_time: string;
  arrival_city: string;
  arrival_location_name: string;
  arrival_time: string;
  price_amount: number;
  total_price?: number;
  currency: string;
  seats_reserved?: number;
  available_seats: number;
  total_seats: number;
  payment_method?: string;
  cancelled_at?: string;
  completed_at?: string;
  driver?: {
    id?: string;
    name: string;
    email?: string;
    avatar_url?: string;
    rating?: number;
    is_verified?: boolean;
  };
  vehicle?: {
    make: string;
    model: string;
    color?: string;
    license_plate?: string;
  };
  bookings?: any[];
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    const { searchParams } = new URL(req.url);

    const userId = auth?.id || searchParams.get('user_id') || '';
    const userEmail = auth?.email || searchParams.get('email') || undefined;

    if (!userId && !userEmail) {
      return NextResponse.json(
        {
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to view your rides.',
          upcoming: [],
          ongoing: [],
          completed: [],
          cancelled: [],
          items: [],
        },
        { status: 401 }
      );
    }

    const items: MyRideEntry[] = [];
    const seenDriverRideIds = new Set<string>();
    const seenBookingIds = new Set<string>();

    // 1. Gather driver rides & passenger bookings from shared store
    const driverRides = getSharedRidesByDriver(userId, userEmail);
    for (const r of driverRides) {
      seenDriverRideIds.add(r.id);
      items.push({
        entry_id: `drv_${r.id}`,
        role: 'driver',
        lifecycle_status: getNormalizedRideStatus(r),
        raw_ride_status: r.status,
        ride_id: r.id,
        multimodal_id: r.multimodal_id,
        departure_city: r.departure_city,
        departure_location_name: r.departure_location_name,
        departure_time: r.departure_time,
        arrival_city: r.arrival_city,
        arrival_location_name: r.arrival_location_name,
        arrival_time: r.arrival_time,
        price_amount: r.price_amount,
        currency: r.currency || 'INR',
        available_seats: r.available_seats,
        total_seats: r.total_seats,
        cancelled_at: r.cancelled_at,
        completed_at: r.completed_at,
        driver: r.driver,
        vehicle: r.vehicle,
        bookings: r.bookings || [],
      });
    }

    const passengerBookings = getSharedBookingsByPassenger(userId, userEmail);
    for (const { booking, ride } of passengerBookings) {
      seenBookingIds.add(booking.id);
      items.push({
        entry_id: `pax_${booking.id}`,
        role: 'passenger',
        lifecycle_status: getNormalizedRideStatus(ride),
        raw_ride_status: ride.status,
        booking_status: booking.status,
        ride_id: ride.id,
        multimodal_id: ride.multimodal_id,
        booking_id: booking.id,
        departure_city: ride.departure_city,
        departure_location_name: ride.departure_location_name,
        departure_time: ride.departure_time,
        arrival_city: ride.arrival_city,
        arrival_location_name: ride.arrival_location_name,
        arrival_time: ride.arrival_time,
        price_amount: ride.price_amount,
        total_price: booking.total_price,
        currency: booking.currency || ride.currency || 'INR',
        seats_reserved: booking.seats_reserved,
        available_seats: ride.available_seats,
        total_seats: ride.total_seats,
        payment_method: booking.payment_method,
        cancelled_at: booking.cancelled_at || ride.cancelled_at,
        completed_at: ride.completed_at,
        driver: ride.driver,
        vehicle: ride.vehicle,
      });
    }

    // 2. Also fetch from Supabase if configured
    if (isSupabaseConfigured() && userId) {
      try {
        const supabase = getSupabaseClient();

        const { data: dbDriverRides } = await supabase
          .from('rides')
          .select(`
            *,
            vehicle:vehicle_id (make, model, color, license_plate),
            bookings:bookings (*)
          `)
          .eq('driver_id', userId)
          .order('departure_time', { ascending: true });

        for (const dr of dbDriverRides || []) {
          if (seenDriverRideIds.has(dr.id)) continue;
          seenDriverRideIds.add(dr.id);
          items.push({
            entry_id: `drv_${dr.id}`,
            role: 'driver',
            lifecycle_status: getNormalizedRideStatus(dr),
            raw_ride_status: dr.status,
            ride_id: dr.id,
            multimodal_id: dr.multimodal_id,
            departure_city: dr.departure_city,
            departure_location_name: dr.departure_location_name,
            departure_time: dr.departure_time,
            arrival_city: dr.arrival_city,
            arrival_location_name: dr.arrival_location_name,
            arrival_time: dr.arrival_time,
            price_amount: Number(dr.price_amount),
            currency: dr.currency || 'INR',
            available_seats: dr.available_seats,
            total_seats: dr.total_seats,
            cancelled_at: dr.cancelled_at,
            completed_at: dr.completed_at,
            vehicle: dr.vehicle || undefined,
            bookings: dr.bookings || [],
          });
        }

        const { data: dbBookings } = await supabase
          .from('bookings')
          .select(`
            *,
            rides:trip_id (
              *,
              driver:driver_id (id, name, avatar_url, rating, is_verified),
              vehicle:vehicle_id (make, model, color)
            )
          `)
          .eq('passenger_id', userId)
          .order('created_at', { ascending: false });

        for (const dbB of dbBookings || []) {
          if (seenBookingIds.has(dbB.id) || !dbB.rides) continue;
          seenBookingIds.add(dbB.id);
          const ride = dbB.rides;
          items.push({
            entry_id: `pax_${dbB.id}`,
            role: 'passenger',
            lifecycle_status: getNormalizedRideStatus(ride),
            raw_ride_status: ride.status,
            booking_status: dbB.status,
            ride_id: ride.id,
            multimodal_id: ride.multimodal_id,
            booking_id: dbB.id,
            departure_city: ride.departure_city,
            departure_location_name: ride.departure_location_name,
            departure_time: ride.departure_time,
            arrival_city: ride.arrival_city,
            arrival_location_name: ride.arrival_location_name,
            arrival_time: ride.arrival_time,
            price_amount: Number(ride.price_amount),
            total_price: Number(dbB.total_price),
            currency: dbB.currency || ride.currency || 'INR',
            seats_reserved: dbB.seats_reserved || dbB.seats_booked || 1,
            available_seats: ride.available_seats,
            total_seats: ride.total_seats,
            payment_method: dbB.payment_method,
            cancelled_at: dbB.cancelled_at || ride.cancelled_at,
            completed_at: ride.completed_at,
            driver: ride.driver || undefined,
            vehicle: ride.vehicle || undefined,
          });
        }
      } catch (dbErr) {
        console.warn('Supabase /api/myride query note:', dbErr);
      }
    }

    // Sort items chronologically (nearest upcoming first)
    items.sort((a, b) => new Date(a.departure_time).getTime() - new Date(b.departure_time).getTime());

    // Group into upcoming, ongoing, completed (with cancelled items kept visible in upcoming/ongoing by departure timing or separate cancelled array)
    const upcoming: MyRideEntry[] = [];
    const ongoing: MyRideEntry[] = [];
    const completed: MyRideEntry[] = [];
    const cancelled: MyRideEntry[] = [];

    const nowMs = Date.now();
    for (const item of items) {
      if (item.lifecycle_status === 'completed') {
        completed.push(item);
      } else if (item.lifecycle_status === 'ongoing') {
        ongoing.push(item);
      } else if (item.lifecycle_status === 'cancelled') {
        cancelled.push(item);
        // Also place cancelled trips by schedule time in upcoming or ongoing if not yet passed arrival, or completed? Wait: keep cancelled distinct AND surface in upcoming if departure/arrival wasn't finished, or keep cancelled clean!
        const arrMs = new Date(item.arrival_time).getTime();
        const depMs = new Date(item.departure_time).getTime();
        if (depMs <= nowMs && arrMs > nowMs) {
          ongoing.push(item);
        } else {
          upcoming.push(item);
        }
      } else {
        upcoming.push(item);
      }
    }

    // Sort completed most recent first
    completed.sort((a, b) => new Date(b.arrival_time).getTime() - new Date(a.arrival_time).getTime());

    return NextResponse.json({
      success: true,
      counts: {
        total: items.length,
        upcoming: upcoming.length,
        ongoing: ongoing.length,
        completed: completed.length,
        cancelled: cancelled.length,
      },
      upcoming,
      ongoing,
      completed,
      cancelled,
      items,
    });
  } catch (err: unknown) {
    console.error('Unhandled /api/myride error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load your rides.',
      },
      { status: 500 }
    );
  }
}
