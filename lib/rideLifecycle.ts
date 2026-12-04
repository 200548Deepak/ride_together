export type NormalizedRideLifecycle = 'upcoming' | 'ongoing' | 'completed' | 'cancelled';

export interface LifecycleInput {
  status?: string | null;
  departure_time?: string | null;
  arrival_time?: string | null;
}

/**
 * Computes the normalized lifecycle state for a ride based on explicit DB status
 * and departure/arrival timestamps.
 * - cancelled -> 'cancelled'
 * - completed (explicit status OR arrival_time has elapsed) -> 'completed'
 * - ongoing (explicit status OR departure_time <= now < arrival_time) -> 'ongoing'
 * - otherwise -> 'upcoming'
 */
export function getNormalizedRideStatus(ride: LifecycleInput, nowMs: number = Date.now()): NormalizedRideLifecycle {
  const raw = (ride.status || '').trim().toLowerCase();

  if (raw === 'cancelled') return 'cancelled';
  if (raw === 'completed') return 'completed';

  const arrMs = ride.arrival_time ? new Date(ride.arrival_time).getTime() : NaN;
  const depMs = ride.departure_time ? new Date(ride.departure_time).getTime() : NaN;

  if (!Number.isNaN(arrMs) && arrMs <= nowMs) {
    return 'completed';
  }

  if (raw === 'ongoing' || raw === 'in_progress') {
    return 'ongoing';
  }

  if (!Number.isNaN(depMs) && depMs <= nowMs && (Number.isNaN(arrMs) || arrMs > nowMs)) {
    return 'ongoing';
  }

  return 'upcoming';
}

export function isRideCompletedOrFinished(ride: LifecycleInput, nowMs: number = Date.now()): boolean {
  return getNormalizedRideStatus(ride, nowMs) === 'completed';
}
