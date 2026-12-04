import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getNormalizedRideStatus, isRideCompletedOrFinished } from './rideLifecycle';

export interface PublishedRide {
  id: string;
  multimodal_id: string;
  driver_id: string;
  departure_city: string;
  departure_location_name: string;
  departure_lat: number;
  departure_lon: number;
  departure_time: string;
  arrival_city: string;
  arrival_location_name: string;
  arrival_lat: number;
  arrival_lon: number;
  arrival_time: string;
  total_seats: number;
  available_seats: number;
  price_amount: number;
  currency: string;
  status:
    | 'upcoming'
    | 'ongoing'
    | 'completed'
    | 'cancelled'
    | 'active'
    | 'SCHEDULED'
    | 'ACTIVE'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'CANCELLED';
  cancelled_at?: string;
  completed_at?: string;
  instant_booking: boolean;
  two_max_back: boolean;
  air_conditioning: boolean;
  power_outlets: boolean;
  smoking_allowed: boolean;
  pets_allowed: boolean;
  created_at: string;
  driver: {
    id: string;
    name: string;
    email?: string;
    phone?: string;
    avatar_url: string;
    rating: number;
    ratings_count?: number;
    is_verified: boolean;
  };
  vehicle: {
    id?: string;
    make: string;
    model: string;
    color: string;
    license_plate: string;
  };
  waypoints?: Array<{
    location_name: string;
    stop_order: number;
    latitude?: number;
    longitude?: number;
    estimated_arrival?: string;
  }>;
  bookings: Array<{
    id: string;
    trip_id: string;
    passenger_id: string;
    seats_reserved: number;
    total_price: number;
    currency: string;
    status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
    payment_method: 'CASH' | 'ONLINE' | 'CARD';
    cancelled_at?: string;
    cancelled_by?: string;
    created_at: string;
    passenger?: {
      id: string;
      name: string;
      email?: string;
      phone?: string;
      avatar_url: string;
      rating?: number;
      ratings_count?: number;
    };
  }>;
}

// Global in-memory cache shared across API routes in the same Node.js process
declare global {
  // eslint-disable-next-line no-var
  var __RIDE_TOGETHER_STORE__: PublishedRide[] | undefined;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const RIDES_FILE = path.join(DATA_DIR, 'rides.json');

function normalizeRides(rides: PublishedRide[]): void {
  for (const r of rides) {
    if (r.driver?.email) {
      const clean = r.driver.email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
      const detId = `usr_${clean}`;
      if (!r.driver_id || r.driver_id.startsWith('usr_17') || r.driver_id === 'driver_local_demo') {
        r.driver_id = detId;
      }
      if (!r.driver.id || r.driver.id.startsWith('usr_17') || r.driver.id === 'driver_local_demo') {
        r.driver.id = detId;
      }
    }
    for (const b of r.bookings || []) {
      if (b.passenger?.email) {
        const clean = b.passenger.email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
        const detId = `usr_${clean}`;
        if (!b.passenger_id || b.passenger_id.startsWith('usr_17') || b.passenger_id === 'usr_demo_passenger') {
          b.passenger_id = detId;
        }
        if (!b.passenger.id || b.passenger.id.startsWith('usr_17')) {
          b.passenger.id = detId;
        }
      }
    }
  }
}

function loadRidesFromDisk(): PublishedRide[] | null {
  try {
    if (fs.existsSync(RIDES_FILE)) {
      const content = fs.readFileSync(RIDES_FILE, 'utf-8');
      const data = JSON.parse(content);
      if (Array.isArray(data) && data.length > 0) {
        normalizeRides(data);
        const idSet = new Set(data.map((r: any) => r.id));
        const missingSeeds = INITIAL_SEED_RIDES.filter(s => !idSet.has(s.id));
        const merged = [...data, ...missingSeeds];
        normalizeRides(merged);
        return merged;
      }
    }
  } catch (err) {
    console.warn('Could not read rides from disk cache:', err);
  }
  return null;
}

function saveRidesToDisk(rides: PublishedRide[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(RIDES_FILE, JSON.stringify(rides, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save rides to disk cache:', err);
  }
}

const INITIAL_SEED_RIDES: PublishedRide[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    multimodal_id: 'M2H8MPaRSPWtAxUaaKtKdwRYo4G9TJSrW5s6bS884iyg',
    driver_id: 'd1111111-1111-1111-1111-111111111111',
    departure_city: 'Bengaluru',
    departure_location_name: 'Majestic Bus Stand, Bengaluru',
    departure_lat: 12.9716,
    departure_lon: 77.5946,
    departure_time: new Date(Date.now() + 18 * 60 * 60 * 1000).toISOString(),
    arrival_city: 'Mysuru',
    arrival_location_name: 'Suburban Bus Stand, Mysuru',
    arrival_lat: 12.2958,
    arrival_lon: 76.6394,
    arrival_time: new Date(Date.now() + 21 * 60 * 60 * 1000).toISOString(),
    total_seats: 3,
    available_seats: 3,
    price_amount: 400,
    currency: 'INR',
    status: 'SCHEDULED',
    instant_booking: true,
    two_max_back: true,
    air_conditioning: true,
    power_outlets: true,
    smoking_allowed: false,
    pets_allowed: false,
    created_at: new Date().toISOString(),
    driver: {
      id: 'd1111111-1111-1111-1111-111111111111',
      name: 'Karthik',
      email: 'karthik@example.com',
      avatar_url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=150&h=150&q=80',
      rating: 4.9,
      ratings_count: 28,
      is_verified: true,
    },
    vehicle: {
      make: 'Maruti Suzuki',
      model: 'Swift Dzire',
      color: 'Silver',
      license_plate: 'KA 01 MJ 2024',
    },
    waypoints: [],
    bookings: [],
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    multimodal_id: 'M2H8MPaRSPWtAxUaaKtKdweCZ04VhmQGi0VuXqSmroXQ',
    driver_id: 'd2222222-2222-2222-2222-222222222222',
    departure_city: 'Bengaluru',
    departure_location_name: 'Electronic City Toll, Bengaluru',
    departure_lat: 12.8452,
    departure_lon: 77.6602,
    departure_time: new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString(),
    arrival_city: 'Mysuru',
    arrival_location_name: 'Columbia Asia Hospital, Mysuru',
    arrival_lat: 12.3425,
    arrival_lon: 76.6347,
    arrival_time: new Date(Date.now() + 29 * 60 * 60 * 1000).toISOString(),
    total_seats: 3,
    available_seats: 2,
    price_amount: 420,
    currency: 'INR',
    status: 'SCHEDULED',
    instant_booking: true,
    two_max_back: true,
    air_conditioning: true,
    power_outlets: true,
    smoking_allowed: false,
    pets_allowed: false,
    created_at: new Date().toISOString(),
    driver: {
      id: 'd2222222-2222-2222-2222-222222222222',
      name: 'Arjun',
      email: 'arjun@example.com',
      avatar_url: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?auto=format&fit=crop&w=150&h=150&q=80',
      rating: 4.7,
      ratings_count: 15,
      is_verified: true,
    },
    vehicle: {
      make: 'Hyundai',
      model: 'Creta',
      color: 'White',
      license_plate: 'KA 05 AB 8899',
    },
    waypoints: [],
    bookings: [],
  },
  {
    id: '33333333-3333-3333-3333-333333333333',
    multimodal_id: 'M2H8MPaRSPWtAxUaaKtKdw06BjR5BeSeuc4T8wBm9fqw',
    driver_id: 'd3333333-3333-3333-3333-333333333333',
    departure_city: 'Bengaluru',
    departure_location_name: 'Indiranagar Metro, Bengaluru',
    departure_lat: 12.9784,
    departure_lon: 77.6408,
    departure_time: new Date(Date.now() + 32 * 60 * 60 * 1000).toISOString(),
    arrival_city: 'Chennai',
    arrival_location_name: 'Koyambedu Bus Stand, Chennai',
    arrival_lat: 13.0694,
    arrival_lon: 80.1948,
    arrival_time: new Date(Date.now() + 38 * 60 * 60 * 1000).toISOString(),
    total_seats: 3,
    available_seats: 3,
    price_amount: 650,
    currency: 'INR',
    status: 'SCHEDULED',
    instant_booking: true,
    two_max_back: true,
    air_conditioning: true,
    power_outlets: true,
    smoking_allowed: false,
    pets_allowed: true,
    created_at: new Date().toISOString(),
    driver: {
      id: 'd3333333-3333-3333-3333-333333333333',
      name: 'Rohit',
      email: 'rohit@example.com',
      avatar_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=150&h=150&q=80',
      rating: 4.85,
      ratings_count: 32,
      is_verified: true,
    },
    vehicle: {
      make: 'Tata',
      model: 'Nexon',
      color: 'Blue',
      license_plate: 'KA 04 MP 3030',
    },
    waypoints: [],
    bookings: [],
  },
];

if (!global.__RIDE_TOGETHER_STORE__) {
  const fromDisk = loadRidesFromDisk();
  global.__RIDE_TOGETHER_STORE__ = fromDisk || [...INITIAL_SEED_RIDES];
}

/**
 * Returns all active rides from the shared store.
 */
export function getAllSharedRides(): PublishedRide[] {
  if (!global.__RIDE_TOGETHER_STORE__) {
    const fromDisk = loadRidesFromDisk();
    global.__RIDE_TOGETHER_STORE__ = fromDisk || [...INITIAL_SEED_RIDES];
  }
  return global.__RIDE_TOGETHER_STORE__;
}

/**
 * Adds a newly published ride into the shared store so all riders can discover it.
 */
export function addSharedRide(ride: PublishedRide): PublishedRide {
  const store = getAllSharedRides();
  const existingIdx = store.findIndex(r => r.id === ride.id || r.multimodal_id === ride.multimodal_id);
  if (existingIdx >= 0) {
    store[existingIdx] = { ...store[existingIdx], ...ride };
    saveRidesToDisk(store);
    return store[existingIdx];
  } else {
    store.unshift(ride);
    saveRidesToDisk(store);
    return ride;
  }
}

/**
 * Find ride by its UUID id or multimodal_id
 */
export function getSharedRideById(id: string): PublishedRide | undefined {
  const store = getAllSharedRides();
  return store.find(r => r.id === id || r.multimodal_id === id);
}

/**
 * Get rides created by a specific driver ID or email.
 * Strictly isolates results so that only rides authored by this driver are returned.
 */
export function getSharedRidesByDriver(driverId: string, driverEmail?: string): PublishedRide[] {
  const store = getAllSharedRides();
  const normalizedEmail = driverEmail?.trim().toLowerCase();
  const normalizedId = driverId?.trim().toLowerCase();

  // If neither identifier is provided, return empty
  if (!normalizedId && !normalizedEmail) {
    return [];
  }

  const derivedId = normalizedEmail ? `usr_${normalizedEmail.replace(/[^a-z0-9]/g, '_')}` : undefined;

  return store.filter(r => {
    const rDriverEmail = r.driver?.email?.trim().toLowerCase();
    const rDriverId = r.driver_id?.trim().toLowerCase();
    const rDriverNestedId = r.driver?.id?.trim().toLowerCase();

    // 1. Strict match on driver's registered email
    if (normalizedEmail && rDriverEmail && rDriverEmail === normalizedEmail) {
      return true;
    }

    // 2. Strict match on deterministic ID derived from email
    if (derivedId && (rDriverId === derivedId || rDriverNestedId === derivedId)) {
      return true;
    }

    // 3. Strict match on driver_id
    if (normalizedId && (rDriverId === normalizedId || rDriverNestedId === normalizedId)) {
      return true;
    }

    return false;
  });
}

/**
 * Get all passenger bookings for a specific rider/passenger.
 * Strictly isolates bookings so that only the requesting passenger's reservations are returned.
 */
export function getSharedBookingsByPassenger(passengerId: string, passengerEmail?: string) {
  const store = getAllSharedRides();
  const bookings: Array<{
    booking: PublishedRide['bookings'][0];
    ride: PublishedRide;
  }> = [];

  const normalizedEmail = passengerEmail?.trim().toLowerCase();
  const normalizedId = passengerId?.trim().toLowerCase();

  if (!normalizedId && !normalizedEmail) {
    return [];
  }

  const derivedId = normalizedEmail ? `usr_${normalizedEmail.replace(/[^a-z0-9]/g, '_')}` : undefined;

  for (const ride of store) {
    for (const b of ride.bookings || []) {
      const bPassengerEmail = b.passenger?.email?.trim().toLowerCase();
      const bPassengerId = b.passenger_id?.trim().toLowerCase();
      const bPassengerNestedId = b.passenger?.id?.trim().toLowerCase();

      let isMatch = false;
      if (normalizedEmail && bPassengerEmail && bPassengerEmail === normalizedEmail) {
        isMatch = true;
      } else if (derivedId && (bPassengerId === derivedId || bPassengerNestedId === derivedId)) {
        isMatch = true;
      } else if (normalizedId && (bPassengerId === normalizedId || bPassengerNestedId === normalizedId)) {
        isMatch = true;
      }

      if (isMatch) {
        bookings.push({ booking: b, ride });
      }
    }
  }

  return bookings;
}

/**
 * Records a passenger reservation on a ride
 */
export function bookSharedRide(
  rideId: string,
  bookingData: {
    passenger_id: string;
    seats_reserved: number;
    total_price: number;
    currency?: string;
    payment_method?: 'CASH' | 'ONLINE' | 'CARD';
    passenger_name?: string;
    passenger_email?: string;
  }
): { success: boolean; booking?: PublishedRide['bookings'][0]; error?: string; code?: string } {
  const ride = getSharedRideById(rideId);
  if (!ride) {
    return { success: false, code: 'RIDE_NOT_FOUND', error: 'Ride not found' };
  }

  const normalizedPassengerEmail = bookingData.passenger_email?.trim().toLowerCase();
  const normalizedDriverEmail = ride.driver?.email?.trim().toLowerCase();
  if (
    ride.driver_id === bookingData.passenger_id ||
    (normalizedPassengerEmail && normalizedDriverEmail && normalizedPassengerEmail === normalizedDriverEmail)
  ) {
    return {
      success: false,
      code: 'SELF_BOOKING_NOT_ALLOWED',
      error: 'Drivers cannot book seats on their own published ride.',
    };
  }

  if (ride.status?.toLowerCase() === 'cancelled') {
    return {
      success: false,
      code: 'RIDE_CANCELLED',
      error: 'This ride has been cancelled by the driver and can no longer be booked.',
    };
  }

  if (isRideCompletedOrFinished(ride)) {
    return {
      success: false,
      code: 'RIDE_COMPLETED',
      error: 'This ride has already finished and can no longer be booked.',
    };
  }

  if (ride.available_seats < bookingData.seats_reserved) {
    return {
      success: false,
      code: 'NOT_ENOUGH_SEATS',
      error: `Only ${ride.available_seats} seat(s) remaining for this ride.`,
    };
  }

  const newBooking: PublishedRide['bookings'][0] = {
    id: `booking_${crypto.randomUUID()}`,
    trip_id: ride.id,
    passenger_id: bookingData.passenger_id,
    seats_reserved: bookingData.seats_reserved,
    total_price: bookingData.total_price,
    currency: bookingData.currency || ride.currency || 'INR',
    status: ride.instant_booking ? 'confirmed' : 'pending',
    payment_method: bookingData.payment_method || 'CASH',
    created_at: new Date().toISOString(),
    passenger: {
      id: bookingData.passenger_id,
      name: bookingData.passenger_name || 'Passenger',
      email: bookingData.passenger_email,
      avatar_url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&h=150&q=80',
      rating: 5.0,
      ratings_count: 1,
    },
  };

  ride.available_seats = Math.max(0, ride.available_seats - bookingData.seats_reserved);
  ride.bookings.unshift(newBooking);

  const store = getAllSharedRides();
  saveRidesToDisk(store);

  return { success: true, booking: newBooking };
}

/**
 * Find booking by ID across all rides
 */
export function getSharedBookingById(bookingId: string) {
  const store = getAllSharedRides();
  for (const ride of store) {
    const booking = ride.bookings.find(b => b.id === bookingId);
    if (booking) {
      return { booking, ride };
    }
  }
  return null;
}

/**
 * Update reservation status (driver accepts/declines)
 */
export function updateSharedBookingStatus(
  bookingId: string,
  status: 'confirmed' | 'cancelled',
  actorId?: string
): { success: boolean; error?: string; code?: string } {
  const store = getAllSharedRides();
  for (const ride of store) {
    const booking = ride.bookings.find(b => b.id === bookingId);
    if (booking) {
      if (booking.status === 'completed' || isRideCompletedOrFinished(ride)) {
        return {
          success: false,
          code: 'RIDE_COMPLETED',
          error: 'Completed rides and bookings cannot be modified or cancelled.',
        };
      }

      const prevStatus = booking.status;
      booking.status = status;

      if ((prevStatus === 'confirmed' || prevStatus === 'pending') && status === 'cancelled') {
        booking.cancelled_at = new Date().toISOString();
        if (actorId) booking.cancelled_by = actorId;
        if (ride.status?.toLowerCase() !== 'cancelled') {
          ride.available_seats = Math.min(ride.total_seats, ride.available_seats + booking.seats_reserved);
        }
      } else if (prevStatus === 'pending' && status === 'confirmed') {
        // Seats already held upon reservation request
      }
      saveRidesToDisk(store);
      return { success: true };
    }
  }
  return { success: false, code: 'BOOKING_NOT_FOUND', error: 'Booking not found.' };
}

/**
 * Atomically cancel a booking by passenger or ride driver in shared store,
 * restoring seats back to the ride (capped at total_seats).
 * Strictly rejects cancellations if the ride or booking is already completed/finished.
 */
export function cancelSharedBooking(
  bookingId: string,
  actorId: string,
  actorEmail?: string
): {
  success: boolean;
  code?: string;
  error?: string;
  booking?: PublishedRide['bookings'][0];
  ride?: PublishedRide;
  seatsRestored?: number;
} {
  const store = getAllSharedRides();
  const normActorId = actorId?.trim().toLowerCase();
  const normActorEmail = actorEmail?.trim().toLowerCase();
  const derivedActorId = normActorEmail ? `usr_${normActorEmail.replace(/[^a-z0-9]/g, '_')}` : undefined;

  for (const ride of store) {
    const booking = ride.bookings.find(b => b.id === bookingId);
    if (!booking) continue;

    // Ownership check (must be booking passenger or ride driver)
    const isPassenger =
      (normActorId && (booking.passenger_id?.toLowerCase() === normActorId || booking.passenger?.id?.toLowerCase() === normActorId)) ||
      (derivedActorId && booking.passenger_id?.toLowerCase() === derivedActorId) ||
      (normActorEmail && booking.passenger?.email?.toLowerCase() === normActorEmail);

    const isDriver =
      (normActorId && (ride.driver_id?.toLowerCase() === normActorId || ride.driver?.id?.toLowerCase() === normActorId)) ||
      (derivedActorId && ride.driver_id?.toLowerCase() === derivedActorId) ||
      (normActorEmail && ride.driver?.email?.toLowerCase() === normActorEmail);

    if (!isPassenger && !isDriver) {
      return {
        success: false,
        code: 'FORBIDDEN',
        error: 'You are not authorized to cancel this booking.',
      };
    }

    if (booking.status === 'completed' || isRideCompletedOrFinished(ride)) {
      return {
        success: false,
        code: 'RIDE_COMPLETED',
        error: 'Cannot cancel a booking after the ride has finished.',
      };
    }

    if (booking.status === 'cancelled') {
      return {
        success: false,
        code: 'ALREADY_CANCELLED',
        error: 'This booking is already cancelled.',
      };
    }

    const prevStatus = booking.status;
    const prevSeats = ride.available_seats;
    const nowIso = new Date().toISOString();

    booking.status = 'cancelled';
    booking.cancelled_at = nowIso;
    booking.cancelled_by = actorId;

    let seatsRestored = 0;
    const normRideStatus = getNormalizedRideStatus(ride);
    if ((prevStatus === 'confirmed' || prevStatus === 'pending') && (normRideStatus === 'upcoming' || normRideStatus === 'ongoing')) {
      ride.available_seats = Math.min(ride.total_seats, ride.available_seats + booking.seats_reserved);
      seatsRestored = Math.max(0, ride.available_seats - prevSeats);
    }

    saveRidesToDisk(store);

    return {
      success: true,
      booking,
      ride,
      seatsRestored,
    };
  }

  return {
    success: false,
    code: 'BOOKING_NOT_FOUND',
    error: 'Booking not found.',
  };
}

/**
 * Atomically cancel a ride by its owner driver and cascade cancellation to all active bookings.
 * Strictly rejects cancellation if the ride has already finished / been completed.
 */
export function cancelSharedRide(
  rideId: string,
  driverId: string,
  driverEmail?: string
): {
  success: boolean;
  code?: string;
  error?: string;
  ride?: PublishedRide;
  affectedBookings?: PublishedRide['bookings'];
} {
  const store = getAllSharedRides();
  const ride = store.find(r => r.id === rideId || r.multimodal_id === rideId);

  if (!ride) {
    return {
      success: false,
      code: 'RIDE_NOT_FOUND',
      error: 'Ride not found.',
    };
  }

  const normDriverId = driverId?.trim().toLowerCase();
  const normDriverEmail = driverEmail?.trim().toLowerCase();
  const derivedId = normDriverEmail ? `usr_${normDriverEmail.replace(/[^a-z0-9]/g, '_')}` : undefined;

  const isOwner =
    (normDriverId && (ride.driver_id?.toLowerCase() === normDriverId || ride.driver?.id?.toLowerCase() === normDriverId)) ||
    (derivedId && ride.driver_id?.toLowerCase() === derivedId) ||
    (normDriverEmail && ride.driver?.email?.toLowerCase() === normDriverEmail);

  if (!isOwner) {
    return {
      success: false,
      code: 'FORBIDDEN',
      error: 'Only the driver who created this ride can cancel it.',
    };
  }

  if (isRideCompletedOrFinished(ride)) {
    return {
      success: false,
      code: 'RIDE_COMPLETED',
      error: 'Cannot cancel a ride that has already finished or been completed.',
    };
  }

  if (ride.status?.toLowerCase() === 'cancelled') {
    return {
      success: false,
      code: 'ALREADY_CANCELLED',
      error: 'This ride has already been cancelled.',
    };
  }

  const nowIso = new Date().toISOString();
  ride.status = 'cancelled';
  ride.available_seats = 0;
  ride.cancelled_at = nowIso;

  const affectedBookings: PublishedRide['bookings'] = [];
  for (const b of ride.bookings || []) {
    if (b.status !== 'cancelled' && b.status !== 'completed') {
      b.status = 'cancelled';
      b.cancelled_at = nowIso;
      b.cancelled_by = driverId;
      affectedBookings.push(b);
    }
  }

  saveRidesToDisk(store);

  return {
    success: true,
    ride,
    affectedBookings,
  };
}

/**
 * Atomically mark a ride as completed by its owner driver:
 * - Sets ride.status = 'completed', completed_at = now, available_seats = 0
 * - Transitions active 'confirmed' bookings -> 'completed'
 * - Marks lingering 'pending' requests -> 'cancelled'
 */
export function completeSharedRide(
  rideId: string,
  driverId: string,
  driverEmail?: string
): {
  success: boolean;
  code?: string;
  error?: string;
  ride?: PublishedRide;
  updatedBookings?: PublishedRide['bookings'];
} {
  const store = getAllSharedRides();
  const ride = store.find(r => r.id === rideId || r.multimodal_id === rideId);

  if (!ride) {
    return {
      success: false,
      code: 'RIDE_NOT_FOUND',
      error: 'Ride not found.',
    };
  }

  const normDriverId = driverId?.trim().toLowerCase();
  const normDriverEmail = driverEmail?.trim().toLowerCase();
  const derivedId = normDriverEmail ? `usr_${normDriverEmail.replace(/[^a-z0-9]/g, '_')}` : undefined;

  const isOwner =
    (normDriverId && (ride.driver_id?.toLowerCase() === normDriverId || ride.driver?.id?.toLowerCase() === normDriverId)) ||
    (derivedId && ride.driver_id?.toLowerCase() === derivedId) ||
    (normDriverEmail && ride.driver?.email?.toLowerCase() === normDriverEmail);

  if (!isOwner) {
    return {
      success: false,
      code: 'FORBIDDEN',
      error: 'Only the driver who published this ride can mark it as completed.',
    };
  }

  if (ride.status?.toLowerCase() === 'cancelled') {
    return {
      success: false,
      code: 'RIDE_CANCELLED',
      error: 'Cancelled rides cannot be marked as completed.',
    };
  }

  if (ride.status?.toLowerCase() === 'completed') {
    return {
      success: false,
      code: 'ALREADY_COMPLETED',
      error: 'This ride has already been completed.',
    };
  }

  const nowIso = new Date().toISOString();
  ride.status = 'completed';
  ride.completed_at = nowIso;
  ride.available_seats = 0;

  const updatedBookings: PublishedRide['bookings'] = [];
  for (const b of ride.bookings || []) {
    if (b.status === 'confirmed') {
      b.status = 'completed';
      updatedBookings.push(b);
    } else if (b.status === 'pending') {
      b.status = 'cancelled';
      b.cancelled_at = nowIso;
      b.cancelled_by = driverId;
      updatedBookings.push(b);
    }
  }

  saveRidesToDisk(store);

  return {
    success: true,
    ride,
    updatedBookings,
  };
}
