'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { getSupabaseClient, isSupabaseConfigured, getLocalUser } from '@/lib/supabaseClient';
import { getAuthUser, onAuthChange, ensureValidAuthToken, getAuthHeaders, clearAuth } from '@/lib/authClient';
import { isRideCompletedOrFinished } from '@/lib/rideLifecycle';

interface MyBookingsProps {
  bookings?: any[];
  isLoading?: boolean;
  onRefresh?: () => void;
  onOpenLogin?: () => void;
  embedded?: boolean;
}

export const MyBookings: React.FC<MyBookingsProps> = ({
  bookings: externalBookings,
  isLoading: externalLoading,
  onRefresh,
  onOpenLogin,
  embedded = false,
}) => {
  const [internalBookings, setInternalBookings] = useState<any[]>([]);
  const [internalLoading, setInternalLoading] = useState<boolean>(!externalBookings);
  const [currentUser, setCurrentUser] = useState<{ id: string; name?: string; email?: string } | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'active' | 'cancelled'>('all');

  // Cancellation modal state
  const [bookingToCancel, setBookingToCancel] = useState<any | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isControlled = externalBookings !== undefined;
  const bookings = isControlled ? externalBookings : internalBookings;
  const loading = isControlled ? Boolean(externalLoading) : internalLoading;

  const resolveAuthHeaders = useCallback(async () => {
    return getAuthHeaders();
  }, []);

  const fetchMyBookings = useCallback(async (userId?: string, userEmail?: string) => {
    if (isControlled) return;

    if (!userId && !userEmail) {
      setInternalBookings([]);
      setInternalLoading(false);
      return;
    }

    try {
      setInternalLoading(true);
      const headers = await resolveAuthHeaders();
      const params = new URLSearchParams();
      if (userId) params.set('passenger_id', userId);
      if (userEmail) params.set('passenger_email', userEmail);

      const res = await fetch(`/api/bookings?${params.toString()}`, { headers });
      const data = await res.json();
      if (res.ok && data.success) {
        setInternalBookings(data.bookings || []);
      } else {
        setInternalBookings([]);
      }
    } catch (err) {
      console.error('Failed to load passenger bookings:', err);
      setInternalBookings([]);
    } finally {
      setInternalLoading(false);
    }
  }, [isControlled, resolveAuthHeaders]);

  useEffect(() => {
    const syncUser = async () => {
      const validToken = await ensureValidAuthToken();
      const jwtUser = getAuthUser();
      const local = getLocalUser();

      if (!validToken) {
        if (jwtUser || local) {
          clearAuth();
        }
        setCurrentUser(null);
        if (!isControlled) fetchMyBookings();
        return;
      }

      const active = jwtUser
        ? { id: jwtUser.id, name: jwtUser.name, email: jwtUser.email }
        : local
        ? { id: local.id, name: local.name || local.email?.split('@')[0], email: local.email }
        : null;

      setCurrentUser(active);
      if (!isControlled) {
        fetchMyBookings(active?.id, active?.email);
      }
    };

    syncUser();

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseClient();
      supabase.auth.getUser().then(({ data }) => {
        if (data?.user) {
          const u = {
            id: data.user.id,
            name: data.user.user_metadata?.name || data.user.email?.split('@')[0],
            email: data.user.email,
          };
          setCurrentUser(u);
          if (!isControlled) {
            fetchMyBookings(u.id, u.email);
          }
        }
      }).catch(() => {});
    }

    const unsub = onAuthChange(() => syncUser());
    window.addEventListener('auth-change', syncUser);
    return () => {
      unsub();
      window.removeEventListener('auth-change', syncUser);
    };
  }, [fetchMyBookings, isControlled]);

  const handleConfirmCancelBooking = async () => {
    if (!bookingToCancel) return;
    setIsCancelling(true);
    setCancelError(null);
    setBannerMessage(null);

    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingToCancel.id)}/cancel`, {
        method: 'POST',
        headers,
      });

      const data = await res.json();
      if (res.status === 401) {
        clearAuth();
        setCurrentUser(null);
        setBookingToCancel(null);
        setBannerMessage({ type: 'error', text: 'Your login session expired. Please sign in again to cancel your booking.' });
        if (onOpenLogin) onOpenLogin();
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to cancel booking. Please try again.');
      }

      const freedSeats = data.seats_restored ?? bookingToCancel.seats_reserved ?? 1;
      setBannerMessage({
        type: 'success',
        text: `Booking cancelled. ${freedSeats} seat${freedSeats === 1 ? '' : 's'} freed back to the driver's ride.`,
      });
      setBookingToCancel(null);

      if (onRefresh) {
        onRefresh();
      } else if (currentUser) {
        await fetchMyBookings(currentUser.id, currentUser.email);
      }
    } catch (err: unknown) {
      setCancelError(err instanceof Error ? err.message : 'Unable to cancel booking.');
    } finally {
      setIsCancelling(false);
    }
  };

  const filteredBookings = bookings.filter((b) => {
    const rideCancelled = b.rides?.status?.toLowerCase() === 'cancelled';
    const isCancelled = b.status?.toLowerCase() === 'cancelled' || rideCancelled;
    if (filterTab === 'active') return !isCancelled;
    if (filterTab === 'cancelled') return isCancelled;
    return true;
  });

  const activeCount = bookings.filter(
    (b) => b.status?.toLowerCase() !== 'cancelled' && b.rides?.status?.toLowerCase() !== 'cancelled'
  ).length;
  const cancelledCount = bookings.length - activeCount;

  return (
    <div className={embedded ? 'space-y-6' : 'max-w-5xl mx-auto px-4 sm:px-6 pt-8 pb-16 space-y-6'}>
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className={embedded ? 'text-xl font-extrabold text-[#054752]' : 'text-2xl sm:text-3xl font-black text-[#054752] tracking-tight'}>
            My Bookings as a Rider
          </h2>
          <p className="text-xs sm:text-sm text-[#708c91] mt-0.5">
            Track your reserved rides, check driver updates, and manage cancellations
          </p>
        </div>

        <Link
          href="/search"
          className="inline-flex items-center justify-center py-2.5 px-5 rounded-full font-bold text-white bg-[#00aff5] hover:bg-[#0098d6] transition shadow-sm text-xs sm:text-sm"
        >
          + Book Another Ride
        </Link>
      </div>

      {/* Unauthenticated Warning (when standalone) */}
      {!embedded && !currentUser && !loading && (
        <div className="bg-amber-50 border border-amber-200 rounded-3xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="text-2xl">🎫</span>
            <div>
              <h3 className="font-bold text-amber-900">Sign in to view your bookings</h3>
              <p className="text-xs text-amber-800 mt-0.5">
                Log in with your email and password to see upcoming reservations or cancel seats.
              </p>
            </div>
          </div>
          {onOpenLogin && (
            <button
              type="button"
              onClick={onOpenLogin}
              className="py-2.5 px-6 rounded-full font-bold text-white bg-[#00aff5] hover:bg-[#0098d6] text-xs transition-colors shadow cursor-pointer"
            >
              Log in / Sign up
            </button>
          )}
        </div>
      )}

      {/* Feedback Banner */}
      {bannerMessage && (
        <div
          className={`p-4 rounded-2xl border text-sm font-semibold flex items-center justify-between animate-in fade-in ${
            bannerMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{bannerMessage.text}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="font-bold ml-4 opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      {bookings.length > 0 && (
        <div className="flex items-center gap-2 border-b border-gray-200">
          <button
            type="button"
            onClick={() => setFilterTab('all')}
            className={`pb-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition-colors cursor-pointer ${
              filterTab === 'all'
                ? 'border-[#00aff5] text-[#00aff5]'
                : 'border-transparent text-[#708c91] hover:text-[#054752]'
            }`}
          >
            All Bookings ({bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('active')}
            className={`pb-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition-colors cursor-pointer ${
              filterTab === 'active'
                ? 'border-[#00aff5] text-[#00aff5]'
                : 'border-transparent text-[#708c91] hover:text-[#054752]'
            }`}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('cancelled')}
            className={`pb-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition-colors cursor-pointer ${
              filterTab === 'cancelled'
                ? 'border-[#00aff5] text-[#00aff5]'
                : 'border-transparent text-[#708c91] hover:text-[#054752]'
            }`}
          >
            Cancelled ({cancelledCount})
          </button>
        </div>
      )}

      {/* Bookings List */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div key={n} className="bg-white rounded-3xl p-6 border border-gray-100 shadow-sm animate-pulse h-36" />
          ))}
        </div>
      ) : filteredBookings.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-gray-100 shadow-sm">
          <div className="w-16 h-16 rounded-full bg-cyan-50 text-[#00aff5] flex items-center justify-center text-3xl mx-auto mb-4">
            🎫
          </div>
          <h3 className="text-lg font-bold text-[#054752]">
            {bookings.length === 0 ? 'No passenger reservations yet' : `No ${filterTab} bookings`}
          </h3>
          <p className="text-sm text-[#708c91] max-w-md mx-auto mt-1 mb-6">
            Browse rides published by verified drivers, reserve your seat in seconds, and travel comfortably.
          </p>
          <Link
            href="/search"
            className="inline-block py-3 px-6 rounded-full font-bold text-white bg-[#00aff5] hover:bg-[#0098d6] transition-colors shadow text-sm"
          >
            Find & Book Rides
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBookings.map((b) => {
            const ride = b.rides;
            const depDate = ride?.departure_time ? new Date(ride.departure_time) : new Date();
            const isRideCancelledByDriver = ride?.status?.toLowerCase() === 'cancelled';
            const bookingStatus = (b.status || 'confirmed').toLowerCase();
            const isBookingCancelled = bookingStatus === 'cancelled';
            const isRideCompleted = bookingStatus === 'completed' || (ride ? isRideCompletedOrFinished(ride) : false);
            const canCancel = !isBookingCancelled && !isRideCancelledByDriver && !isRideCompleted;
            const seatsCount = b.seats_reserved || b.seats_booked || 1;

            return (
              <div
                key={b.id}
                className={`bg-white rounded-3xl border overflow-hidden shadow-sm transition-all ${
                  isRideCancelledByDriver || isBookingCancelled
                    ? 'border-red-100 opacity-95'
                    : 'border-gray-100 hover:shadow-md'
                }`}
              >
                {/* Prominent Banner when driver cancelled the ride */}
                {isRideCancelledByDriver && (
                  <div className="px-6 py-2.5 bg-red-50 border-b border-red-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-red-700">
                      <span className="w-4 h-4 rounded-full bg-red-600 text-white flex items-center justify-center text-[10px]">
                        !
                      </span>
                      <span>Ride cancelled by driver</span>
                    </div>
                    {ride?.cancelled_at && (
                      <span className="text-[11px] text-red-500 font-medium">
                        {new Date(ride.cancelled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                      </span>
                    )}
                  </div>
                )}

                <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
                  <div className="space-y-2">
                    <div className="flex items-center flex-wrap gap-2">
                      {isRideCancelledByDriver ? (
                        <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
                          RIDE CANCELLED BY DRIVER
                        </span>
                      ) : isRideCompleted ? (
                        <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-slate-200 text-slate-700 border border-slate-300">
                          COMPLETED
                        </span>
                      ) : bookingStatus === 'confirmed' ? (
                        <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          CONFIRMED
                        </span>
                      ) : bookingStatus === 'pending' ? (
                        <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                          PENDING APPROVAL
                        </span>
                      ) : (
                        <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-red-50 text-red-600 border border-red-200">
                          CANCELLED
                        </span>
                      )}

                      <span className="text-xs font-semibold text-[#708c91]">
                        {depDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} •{' '}
                        {depDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    <div className={`text-xl font-black flex items-center gap-2 ${isBookingCancelled ? 'text-slate-500 line-through' : 'text-[#054752]'}`}>
                      <span>{ride?.departure_city || 'Origin'}</span>
                      <span className="text-[#00aff5] no-underline">➔</span>
                      <span>{ride?.arrival_city || 'Destination'}</span>
                    </div>

                    <div className="text-xs text-[#708c91] flex flex-wrap items-center gap-2">
                      <span>
                        Pickup: <strong className="text-[#054752]">{ride?.departure_location_name || 'City Center'}</strong>
                      </span>
                      <span>•</span>
                      <span>
                        Driver: <strong className="text-[#054752]">{ride?.driver?.name || 'Verified Driver'}</strong>
                      </span>
                      <span>•</span>
                      <span>
                        {seatsCount} seat{seatsCount > 1 ? 's' : ''} reserved
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 md:gap-4 shrink-0">
                    <div className="text-left md:text-right mr-1">
                      <div className="text-2xl font-black text-[#054752]">
                        ₹{Number(b.total_price).toFixed(0)}
                      </div>
                      <div className="text-xs text-[#708c91]">
                        Payment: {b.payment_method || 'CASH'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => {
                            setCancelError(null);
                            setBookingToCancel(b);
                          }}
                          className="py-2.5 px-4 rounded-full font-bold text-xs border border-red-200 text-red-600 hover:bg-red-50 transition cursor-pointer"
                        >
                          Cancel booking
                        </button>
                      )}

                      {ride?.id && (
                        <Link
                          href={`/trip/${ride.multimodal_id || ride.id}`}
                          className="py-2.5 px-5 rounded-full font-bold text-xs bg-[#00aff5] text-white hover:bg-[#0098d6] transition shadow-xs"
                        >
                          View Itinerary
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Booking Cancellation Confirmation Modal */}
      {bookingToCancel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-gray-100 p-6 sm:p-7 space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between gap-3">
              <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center text-xl font-black shrink-0">
                !
              </div>
              <button
                type="button"
                onClick={() => !isCancelling && setBookingToCancel(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-[#708c91]"
              >
                ✕
              </button>
            </div>

            <div>
              <h3 className="text-xl font-black text-[#054752]">
                Cancel your booking?
              </h3>
              <p className="text-sm text-[#708c91] mt-1.5 leading-relaxed">
                You are cancelling your{' '}
                <strong className="text-[#054752]">
                  {bookingToCancel.seats_reserved || 1} seat{(bookingToCancel.seats_reserved || 1) > 1 ? 's' : ''}
                </strong>{' '}
                from{' '}
                <strong className="text-[#054752]">
                  {bookingToCancel.rides?.departure_city} ➔ {bookingToCancel.rides?.arrival_city}
                </strong>
                . Your reserved seats will be immediately released back onto the driver&apos;s ride.
              </p>
            </div>

            {cancelError && (
              <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-600 text-xs font-semibold">
                {cancelError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => setBookingToCancel(null)}
                className="py-2.5 px-5 rounded-full font-bold text-xs text-[#054752] hover:bg-slate-100 transition cursor-pointer"
              >
                Keep Booking
              </button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={handleConfirmCancelBooking}
                className="py-2.5 px-6 rounded-full font-bold text-xs text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition shadow-sm cursor-pointer flex items-center gap-2"
              >
                {isCancelling ? 'Cancelling...' : 'Yes, Cancel Booking'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyBookings;
