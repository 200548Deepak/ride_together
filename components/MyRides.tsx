'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { getSupabaseClient, isSupabaseConfigured, getLocalUser } from '@/lib/supabaseClient';
import { getAuthUser, onAuthChange, ensureValidAuthToken, getAuthHeaders, clearAuth } from '@/lib/authClient';
import type { MyRideEntry } from '@/app/api/myride/route';

interface MyRidesProps {
  onOpenLogin?: () => void;
}

export const MyRides: React.FC<MyRidesProps> = ({ onOpenLogin }) => {
  const [activeTab, setActiveTab] = useState<'upcoming' | 'ongoing' | 'completed'>('upcoming');
  const [upcomingItems, setUpcomingItems] = useState<MyRideEntry[]>([]);
  const [ongoingItems, setOngoingItems] = useState<MyRideEntry[]>([]);
  const [completedItems, setCompletedItems] = useState<MyRideEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<{ id: string; name?: string; email?: string } | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal states
  const [itemToCancel, setItemToCancel] = useState<MyRideEntry | null>(null);
  const [itemToComplete, setItemToComplete] = useState<MyRideEntry | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const resolveAuthHeaders = useCallback(async () => {
    return getAuthHeaders();
  }, []);

  const fetchMyRides = useCallback(async (userId?: string, userEmail?: string) => {
    if (!userId && !userEmail) {
      setUpcomingItems([]);
      setOngoingItems([]);
      setCompletedItems([]);
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);
      const headers = await resolveAuthHeaders();
      const params = new URLSearchParams();
      if (userId) params.set('user_id', userId);
      if (userEmail) params.set('email', userEmail);

      const res = await fetch(`/api/myride?${params.toString()}`, { headers });
      const data = await res.json();

      if (res.ok && data.success) {
        setUpcomingItems(data.upcoming || []);
        setOngoingItems(data.ongoing || []);
        setCompletedItems(data.completed || []);
      } else {
        setUpcomingItems([]);
        setOngoingItems([]);
        setCompletedItems([]);
      }
    } catch (err) {
      console.error('Failed to fetch /api/myride:', err);
    } finally {
      setIsLoading(false);
    }
  }, [resolveAuthHeaders]);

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
        fetchMyRides();
        return;
      }

      const active = jwtUser
        ? { id: jwtUser.id, name: jwtUser.name, email: jwtUser.email }
        : local
        ? { id: local.id, name: local.name || local.email?.split('@')[0], email: local.email }
        : null;

      setCurrentUser(active);
      fetchMyRides(active?.id, active?.email);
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
          fetchMyRides(u.id, u.email);
        }
      }).catch(() => {});
    }

    const unsub = onAuthChange(() => syncUser());
    window.addEventListener('auth-change', syncUser);
    window.addEventListener('ride-published', syncUser);
    return () => {
      unsub();
      window.removeEventListener('auth-change', syncUser);
      window.removeEventListener('ride-published', syncUser);
    };
  }, [fetchMyRides]);

  const handleConfirmCancel = async () => {
    if (!itemToCancel) return;
    setIsSubmitting(true);
    setModalError(null);
    setBanner(null);

    try {
      const headers = await resolveAuthHeaders();
      const isDriver = itemToCancel.role === 'driver';
      const endpoint = isDriver
        ? `/api/rides/${encodeURIComponent(itemToCancel.ride_id)}/cancel`
        : `/api/bookings/${encodeURIComponent(itemToCancel.booking_id || '')}/cancel`;

      const res = await fetch(endpoint, { method: 'POST', headers });
      const data = await res.json();

      if (res.status === 401) {
        clearAuth();
        setCurrentUser(null);
        setItemToCancel(null);
        setBanner({ type: 'error', text: 'Your login session expired. Please sign in again to cancel.' });
        if (onOpenLogin) onOpenLogin();
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to cancel.');
      }

      if (isDriver) {
        const count = data.affected_bookings_count ?? 0;
        setBanner({
          type: 'success',
          text:
            count > 0
              ? `Ride cancelled. ${count} active passenger booking${count === 1 ? '' : 's'} also cancelled.`
              : 'Your offered ride has been cancelled.',
        });
      } else {
        const freed = data.seats_restored ?? itemToCancel.seats_reserved ?? 1;
        setBanner({
          type: 'success',
          text: `Booking cancelled. ${freed} seat${freed === 1 ? '' : 's'} returned to the ride.`,
        });
      }

      setItemToCancel(null);
      if (currentUser) {
        await fetchMyRides(currentUser.id, currentUser.email);
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Unable to process cancellation.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmComplete = async () => {
    if (!itemToComplete) return;
    setIsSubmitting(true);
    setModalError(null);
    setBanner(null);

    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch(`/api/rides/${encodeURIComponent(itemToComplete.ride_id)}/complete`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();

      if (res.status === 401) {
        clearAuth();
        setCurrentUser(null);
        setItemToComplete(null);
        setBanner({ type: 'error', text: 'Your login session expired. Please sign in again to complete this ride.' });
        if (onOpenLogin) onOpenLogin();
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to mark ride as completed.');
      }

      setBanner({
        type: 'success',
        text: `Ride ${itemToComplete.departure_city} ➔ ${itemToComplete.arrival_city} marked as completed.`,
      });
      setItemToComplete(null);
      setActiveTab('completed');

      if (currentUser) {
        await fetchMyRides(currentUser.id, currentUser.email);
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Unable to complete ride.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const displayedItems =
    activeTab === 'upcoming'
      ? upcomingItems
      : activeTab === 'ongoing'
      ? ongoingItems
      : completedItems;

  return (
    <div className="min-h-screen bg-[#f4f7f8] text-[#054752] pb-16">
      {/* Top Hero Header & Three Lifecycle Tabs */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 pb-0 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold px-3 py-1 rounded-full bg-cyan-50 text-[#00aff5]">
                Your Travel Hub
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-[#054752] mt-2 tracking-tight">
                My Rides
              </h1>
              <p className="text-xs sm:text-sm text-[#708c91] mt-1">
                Manage your upcoming, ongoing, and completed trips as a driver or passenger
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <Link
                href="/search"
                className="py-2.5 px-4 rounded-full font-bold text-xs sm:text-sm text-[#054752] bg-slate-100 hover:bg-slate-200 transition"
              >
                Find a Ride
              </Link>
              <Link
                href="/offer-seats/departure"
                className="py-2.5 px-5 rounded-full font-bold text-xs sm:text-sm text-white bg-[#00aff5] hover:bg-[#0098d6] shadow-sm transition"
              >
                + Publish a Ride
              </Link>
            </div>
          </div>

          {/* 3 Clean BlaBlaCar-styled Lifecycle Tabs: Upcoming | Ongoing | Completed */}
          <div className="flex items-center gap-2 sm:gap-6 border-t border-gray-100 pt-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('upcoming')}
              className={`py-3.5 px-2 sm:px-4 font-extrabold text-sm border-b-2 transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'upcoming'
                  ? 'border-[#00aff5] text-[#00aff5]'
                  : 'border-transparent text-[#708c91] hover:text-[#054752]'
              }`}
            >
              <span>Upcoming</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  activeTab === 'upcoming' ? 'bg-cyan-50 text-[#00aff5]' : 'bg-slate-100 text-[#708c91]'
                }`}
              >
                {upcomingItems.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ongoing')}
              className={`py-3.5 px-2 sm:px-4 font-extrabold text-sm border-b-2 transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'ongoing'
                  ? 'border-[#00aff5] text-[#00aff5]'
                  : 'border-transparent text-[#708c91] hover:text-[#054752]'
              }`}
            >
              <span>Ongoing</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  activeTab === 'ongoing' ? 'bg-cyan-50 text-[#00aff5]' : 'bg-slate-100 text-[#708c91]'
                }`}
              >
                {ongoingItems.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('completed')}
              className={`py-3.5 px-2 sm:px-4 font-extrabold text-sm border-b-2 transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'completed'
                  ? 'border-[#00aff5] text-[#00aff5]'
                  : 'border-transparent text-[#708c91] hover:text-[#054752]'
              }`}
            >
              <span>Completed</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  activeTab === 'completed' ? 'bg-cyan-50 text-[#00aff5]' : 'bg-slate-100 text-[#708c91]'
                }`}
              >
                {completedItems.length}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 space-y-6">
        {!currentUser && !isLoading && (
          <div className="bg-amber-50 border border-amber-200 rounded-3xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="text-2xl">🚗</span>
              <div>
                <h3 className="font-bold text-amber-900">Sign in to view your rides</h3>
                <p className="text-xs text-amber-800 mt-0.5">
                  Log in with your email and password to manage upcoming, ongoing, and completed rides.
                </p>
              </div>
            </div>
            {onOpenLogin && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="py-2.5 px-6 rounded-full font-bold text-white bg-[#00aff5] hover:bg-[#0098d6] text-xs shadow cursor-pointer"
              >
                Log in / Sign up
              </button>
            )}
          </div>
        )}

        {banner && (
          <div
            className={`p-4 rounded-2xl border text-sm font-semibold flex items-center justify-between animate-in fade-in ${
              banner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="font-bold ml-4 opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-4">
            {[1, 2].map((n) => (
              <div key={n} className="bg-white rounded-3xl p-6 border border-gray-100 shadow-sm animate-pulse h-36" />
            ))}
          </div>
        ) : displayedItems.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-gray-100 shadow-sm space-y-3">
            <div className="w-16 h-16 rounded-full bg-cyan-50 text-[#00aff5] flex items-center justify-center text-3xl mx-auto">
              {activeTab === 'upcoming' ? '🗓️' : activeTab === 'ongoing' ? '🚘' : '✓'}
            </div>
            <h3 className="text-lg font-bold text-[#054752]">
              No {activeTab} rides right now
            </h3>
            <p className="text-sm text-[#708c91] max-w-md mx-auto pb-2">
              {activeTab === 'completed'
                ? 'Finished rides you drove or travelled on will appear here in a read-only summary.'
                : 'Search for an intercity carpool or publish your own itinerary to get started.'}
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <Link
                href="/search"
                className="py-2.5 px-6 rounded-full font-bold text-white bg-[#00aff5] hover:bg-[#0098d6] transition text-xs sm:text-sm"
              >
                Find a Ride
              </Link>
              <Link
                href="/offer-seats/departure"
                className="py-2.5 px-6 rounded-full font-bold text-[#054752] bg-slate-100 hover:bg-slate-200 transition text-xs sm:text-sm"
              >
                Publish a Ride
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {displayedItems.map((item) => {
              const depDate = new Date(item.departure_time);
              const arrDate = new Date(item.arrival_time);
              const isDriver = item.role === 'driver';
              const isCompletedTab = activeTab === 'completed' || item.lifecycle_status === 'completed';
              const isRideCancelled = item.lifecycle_status === 'cancelled';
              const isBookingCancelled = item.booking_status?.toLowerCase() === 'cancelled';
              const isCancelled = isRideCancelled || isBookingCancelled;

              // Cancellation & completion strictly disabled on Completed rides or already-cancelled entries
              const showCancelAction = !isCompletedTab && !isCancelled;
              const showCompleteAction = !isCompletedTab && !isCancelled && isDriver;

              return (
                <div
                  key={item.entry_id}
                  className={`bg-white rounded-3xl border overflow-hidden shadow-sm transition-all ${
                    isCancelled
                      ? 'border-red-100 opacity-95'
                      : isCompletedTab
                      ? 'border-slate-200'
                      : 'border-gray-100 hover:shadow-md'
                  }`}
                >
                  {/* Driver Cancelled Banner for Passengers */}
                  {isRideCancelled && !isDriver && (
                    <div className="px-6 py-2.5 bg-red-50 border-b border-red-100 flex items-center justify-between text-xs font-bold text-red-700">
                      <span>⚠ Ride cancelled by driver</span>
                      {item.cancelled_at && (
                        <span className="font-medium text-red-500">
                          {new Date(item.cancelled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Read-only Completed Header Bar */}
                  {isCompletedTab && (
                    <div className="px-6 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-xs font-bold text-slate-600">
                      <span>✓ Ride Completed (Read-only)</span>
                      {item.completed_at && (
                        <span className="font-medium text-[#708c91]">
                          {new Date(item.completed_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
                    <div className="space-y-2">
                      <div className="flex items-center flex-wrap gap-2">
                        {/* Role Badge */}
                        <span
                          className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                            isDriver
                              ? 'bg-cyan-50 text-[#00aff5] border border-cyan-100'
                              : 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                          }`}
                        >
                          {isDriver ? '🚗 Driving' : '🎫 Passenger'}
                        </span>

                        {/* Status Badge */}
                        {isCancelled ? (
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-red-50 text-red-600 border border-red-200 uppercase">
                            {isRideCancelled && !isDriver ? 'RIDE CANCELLED' : 'CANCELLED'}
                          </span>
                        ) : isCompletedTab ? (
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 border border-slate-300 uppercase">
                            COMPLETED
                          </span>
                        ) : item.lifecycle_status === 'ongoing' ? (
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-cyan-100 text-[#007bb0] border border-cyan-200 uppercase">
                            ONGOING
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                            {isDriver ? 'UPCOMING' : (item.booking_status || 'CONFIRMED').toUpperCase()}
                          </span>
                        )}

                        <span className="text-xs font-semibold text-[#708c91]">
                          {depDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} •{' '}
                          {depDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} –{' '}
                          {arrDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div
                        className={`text-xl font-black flex items-center gap-2 ${
                          isCancelled ? 'text-slate-500 line-through' : 'text-[#054752]'
                        }`}
                      >
                        <span>{item.departure_city}</span>
                        <span className="text-[#00aff5] no-underline">➔</span>
                        <span>{item.arrival_city}</span>
                      </div>

                      <div className="text-xs text-[#708c91] flex flex-wrap items-center gap-2">
                        <span>{item.departure_location_name}</span>
                        <span>→</span>
                        <span>{item.arrival_location_name}</span>
                        <span>•</span>
                        {isDriver ? (
                          <span>
                            {isCompletedTab
                              ? `${(item.bookings || []).filter((b: any) => b.status === 'completed' || b.status === 'confirmed').length} passenger booking(s)`
                              : `${item.available_seats} seat${item.available_seats === 1 ? '' : 's'} available`}
                          </span>
                        ) : (
                          <span>
                            Driver: <strong className="text-[#054752]">{item.driver?.name || 'Verified Driver'}</strong> •{' '}
                            {item.seats_reserved || 1} seat{(item.seats_reserved || 1) > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                      <div className="text-left md:text-right mr-1">
                        <div className="text-2xl font-black text-[#054752]">
                          ₹{Number(isDriver ? item.price_amount : item.total_price ?? item.price_amount).toFixed(0)}
                        </div>
                        <div className="text-[11px] text-[#708c91]">
                          {isDriver ? 'per seat' : `Payment: ${item.payment_method || 'CASH'}`}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {showCompleteAction && (
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setItemToComplete(item);
                            }}
                            className="py-2.5 px-4 rounded-full font-bold text-xs bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-xs cursor-pointer"
                          >
                            Complete Ride
                          </button>
                        )}

                        {showCancelAction && (
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setItemToCancel(item);
                            }}
                            className="py-2.5 px-4 rounded-full font-bold text-xs border border-red-200 text-red-600 hover:bg-red-50 transition cursor-pointer"
                          >
                            {isDriver ? 'Cancel Ride' : 'Cancel Booking'}
                          </button>
                        )}

                        <Link
                          href={`/trip/${item.multimodal_id || item.ride_id}`}
                          className="py-2.5 px-5 rounded-full font-bold text-xs bg-[#00aff5] text-white hover:bg-[#0098d6] transition shadow-xs"
                        >
                          View Ride
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cancel Ride / Booking Confirmation Modal */}
      {itemToCancel && (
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
                onClick={() => !isSubmitting && setItemToCancel(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-[#708c91]"
              >
                ✕
              </button>
            </div>

            <div>
              <h3 className="text-xl font-black text-[#054752]">
                {itemToCancel.role === 'driver' ? 'Cancel this ride?' : 'Cancel your booking?'}
              </h3>
              <p className="text-sm text-[#708c91] mt-1.5 leading-relaxed">
                {itemToCancel.role === 'driver' ? (
                  <>
                    Cancelling{' '}
                    <strong className="text-[#054752]">
                      {itemToCancel.departure_city} ➔ {itemToCancel.arrival_city}
                    </strong>{' '}
                    will automatically cancel all active passenger bookings on this trip.
                  </>
                ) : (
                  <>
                    Cancelling your{' '}
                    <strong className="text-[#054752]">
                      {itemToCancel.seats_reserved || 1} seat{(itemToCancel.seats_reserved || 1) > 1 ? 's' : ''}
                    </strong>{' '}
                    for{' '}
                    <strong className="text-[#054752]">
                      {itemToCancel.departure_city} ➔ {itemToCancel.arrival_city}
                    </strong>{' '}
                    will release the seats back onto the driver&apos;s ride.
                  </>
                )}
              </p>
            </div>

            {modalError && (
              <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-600 text-xs font-semibold">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setItemToCancel(null)}
                className="py-2.5 px-5 rounded-full font-bold text-xs text-[#054752] hover:bg-slate-100 transition cursor-pointer"
              >
                Keep
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmCancel}
                className="py-2.5 px-6 rounded-full font-bold text-xs text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition shadow-sm cursor-pointer"
              >
                {isSubmitting ? 'Cancelling...' : itemToCancel.role === 'driver' ? 'Yes, Cancel Ride' : 'Yes, Cancel Booking'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Ride Confirmation Modal */}
      {itemToComplete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-gray-100 p-6 sm:p-7 space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl font-black shrink-0">
                ✓
              </div>
              <button
                type="button"
                onClick={() => !isSubmitting && setItemToComplete(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-[#708c91]"
              >
                ✕
              </button>
            </div>

            <div>
              <h3 className="text-xl font-black text-[#054752]">
                Mark ride as completed?
              </h3>
              <p className="text-sm text-[#708c91] mt-1.5 leading-relaxed">
                Confirm that{' '}
                <strong className="text-[#054752]">
                  {itemToComplete.departure_city} ➔ {itemToComplete.arrival_city}
                </strong>{' '}
                is finished. Once completed, cancellations are disabled for everyone.
              </p>
            </div>

            {modalError && (
              <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-600 text-xs font-semibold">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setItemToComplete(null)}
                className="py-2.5 px-5 rounded-full font-bold text-xs text-[#054752] hover:bg-slate-100 transition cursor-pointer"
              >
                Not Yet
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmComplete}
                className="py-2.5 px-6 rounded-full font-bold text-xs text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition shadow-sm cursor-pointer"
              >
                {isSubmitting ? 'Completing...' : 'Yes, Complete Ride'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyRides;
