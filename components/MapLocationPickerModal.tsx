'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';

export interface SelectedMapLocation {
  city: string;
  address: string;
  lat: number;
  lng: number;
}

interface MapLocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmLocation: (location: SelectedMapLocation) => void;
  initialLat?: number;
  initialLng?: number;
  title?: string;
}

declare global {
  interface Window {
    google?: any;
    gm_authFailure?: () => void;
  }
}

const DEFAULT_LAT = 12.9716; // Bengaluru
const DEFAULT_LNG = 77.5946;

let googleMapsLoadPromise: Promise<void> | null = null;

function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.maps?.places) return Promise.resolve();

  if (googleMapsLoadPromise) return googleMapsLoadPromise;

  googleMapsLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-maps-loader="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Maps script')));
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.setAttribute('data-google-maps-loader', 'true');
    script.onload = () => resolve();
    script.onerror = () => {
      googleMapsLoadPromise = null;
      reject(new Error('Failed to load Google Maps JavaScript API. Check your API key and network connection.'));
    };
    document.head.appendChild(script);
  });

  return googleMapsLoadPromise;
}

function extractCityFromGeocodeResult(result: any): string {
  const components = result?.address_components || [];
  const findType = (type: string) =>
    components.find((c: any) => Array.isArray(c.types) && c.types.includes(type))?.long_name;

  return (
    findType('locality') ||
    findType('administrative_area_level_2') ||
    findType('sublocality_level_1') ||
    findType('administrative_area_level_1') ||
    (result?.formatted_address ? result.formatted_address.split(',')[0].trim() : 'Selected Location')
  );
}

export const MapLocationPickerModal: React.FC<MapLocationPickerModalProps> = ({
  isOpen,
  onClose,
  onConfirmLocation,
  initialLat = DEFAULT_LAT,
  initialLng = DEFAULT_LNG,
  title = 'Select Location on Map',
}) => {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';
  const hasApiKey = apiKey.trim().length > 0;

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerInstanceRef = useRef<any>(null);
  const geocoderRef = useRef<any>(null);

  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: initialLat || DEFAULT_LAT,
    lng: initialLng || DEFAULT_LNG,
  });
  const [resolvedCity, setResolvedCity] = useState<string>('');
  const [resolvedAddress, setResolvedAddress] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isMapLoading, setIsMapLoading] = useState<boolean>(false);
  const [isGeocoding, setIsGeocoding] = useState<boolean>(false);
  const [isLocatingUser, setIsLocatingUser] = useState<boolean>(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const reverseGeocode = useCallback((lat: number, lng: number) => {
    if (!window.google?.maps?.Geocoder) {
      setResolvedCity(prev => prev || 'Selected Location');
      setResolvedAddress(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      return;
    }

    if (!geocoderRef.current) {
      geocoderRef.current = new window.google.maps.Geocoder();
    }

    setIsGeocoding(true);
    geocoderRef.current.geocode(
      { location: { lat, lng } },
      (results: any[], status: string) => {
        setIsGeocoding(false);
        if (status === 'OK' && results && results.length > 0) {
          const top = results[0];
          const city = extractCityFromGeocodeResult(top);
          setResolvedCity(city);
          setResolvedAddress(top.formatted_address || `${city} (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
          setSearchQuery(top.formatted_address || '');
        } else {
          setResolvedCity('Selected Location');
          setResolvedAddress(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
      }
    );
  }, []);

  const updatePinPosition = useCallback(
    (lat: number, lng: number, shouldGeocode: boolean = true) => {
      setCoords({ lat, lng });
      if (markerInstanceRef.current) {
        markerInstanceRef.current.setPosition({ lat, lng });
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.panTo({ lat, lng });
      }
      if (shouldGeocode) {
        reverseGeocode(lat, lng);
      }
    },
    [reverseGeocode]
  );

  // Initialize Google Map & Places Autocomplete when modal opens
  useEffect(() => {
    if (!isOpen) return;

    const startLat = initialLat || DEFAULT_LAT;
    const startLng = initialLng || DEFAULT_LNG;
    setCoords({ lat: startLat, lng: startLng });
    setMapError(null);

    if (!hasApiKey) {
      setResolvedCity('Bengaluru');
      setResolvedAddress(`${startLat.toFixed(5)}, ${startLng.toFixed(5)}`);
      return;
    }

    let cancelled = false;
    setIsMapLoading(true);

    window.gm_authFailure = () => {
      if (!cancelled) {
        setMapError('Google Maps authentication failed. Please verify NEXT_PUBLIC_GOOGLE_MAPS_API_KEY in .env.local.');
        setIsMapLoading(false);
      }
    };

    loadGoogleMapsScript(apiKey)
      .then(() => {
        if (cancelled || !mapContainerRef.current || !window.google?.maps) return;

        const center = { lat: startLat, lng: startLng };
        const map = new window.google.maps.Map(mapContainerRef.current, {
          center,
          zoom: 13,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          styles: [
            { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'on' }] },
          ],
        });
        mapInstanceRef.current = map;

        const marker = new window.google.maps.Marker({
          position: center,
          map,
          draggable: true,
          animation: window.google.maps.Animation?.DROP,
        });
        markerInstanceRef.current = marker;

        marker.addListener('dragend', () => {
          const pos = marker.getPosition();
          if (pos) {
            updatePinPosition(pos.lat(), pos.lng(), true);
          }
        });

        map.addListener('click', (event: any) => {
          if (event?.latLng) {
            updatePinPosition(event.latLng.lat(), event.latLng.lng(), true);
          }
        });

        // Initialize Google Places Autocomplete
        if (searchInputRef.current && window.google.maps.places?.Autocomplete) {
          const autocomplete = new window.google.maps.places.Autocomplete(searchInputRef.current, {
            fields: ['address_components', 'formatted_address', 'geometry', 'name'],
          });

          autocomplete.addListener('place_changed', () => {
            const place = autocomplete.getPlace();
            if (!place?.geometry?.location) return;

            const pLat = place.geometry.location.lat();
            const pLng = place.geometry.location.lng();
            const city = extractCityFromGeocodeResult(place);
            const address = place.formatted_address || place.name || city;

            setCoords({ lat: pLat, lng: pLng });
            setResolvedCity(city);
            setResolvedAddress(address);
            setSearchQuery(address);

            if (markerInstanceRef.current) {
              markerInstanceRef.current.setPosition({ lat: pLat, lng: pLng });
            }
            if (mapInstanceRef.current) {
              mapInstanceRef.current.panTo({ lat: pLat, lng: pLng });
              mapInstanceRef.current.setZoom(15);
            }
          });
        }

        reverseGeocode(startLat, startLng);
        setIsMapLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setMapError(err instanceof Error ? err.message : 'Unable to load Google Maps.');
          setIsMapLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, hasApiKey, apiKey, initialLat, initialLng, reverseGeocode, updatePinPosition]);

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setMapError('Geolocation is not supported by your browser.');
      return;
    }

    setIsLocatingUser(true);
    setMapError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingUser(false);
        const { latitude, longitude } = position.coords;
        updatePinPosition(latitude, longitude, true);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.setZoom(15);
        }
      },
      (err) => {
        setIsLocatingUser(false);
        setMapError(err.message || 'Unable to retrieve your current location. Please allow location permissions.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleConfirm = () => {
    const finalCity =
      resolvedCity.trim() ||
      searchQuery.split(',')[0].trim() ||
      'Selected Location';
    const finalAddress =
      resolvedAddress.trim() ||
      searchQuery.trim() ||
      `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;

    onConfirmLocation({
      city: finalCity,
      address: finalAddress,
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
    });
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-cyan-50 text-[#00aff5] flex items-center justify-center text-lg">
              📍
            </span>
            <div>
              <h2 className="text-lg font-black text-[#054752]">{title}</h2>
              <p className="text-xs text-[#708c91]">
                Search an address, use GPS, or drag/click the map pin
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-slate-100 text-[#708c91] transition-colors cursor-pointer"
            aria-label="Close map picker"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Search & Geolocation Bar */}
        <div className="p-4 sm:px-6 bg-[#f8fafb] border-b border-gray-100 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#708c91]">
              🔍
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={hasApiKey ? 'Search landmark, street, or city...' : 'Enter city or landmark name...'}
              className="w-full pl-10 pr-4 py-2.5 rounded-full bg-white border border-gray-200 focus:border-[#00aff5] focus:outline-none text-sm font-semibold text-[#054752]"
            />
          </div>

          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={isLocatingUser}
            className="px-4 py-2.5 rounded-full bg-white border border-[#00aff5] text-[#00aff5] hover:bg-cyan-50 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            <span>🎯</span>
            <span>{isLocatingUser ? 'Locating...' : 'Use my current location'}</span>
          </button>
        </div>

        {/* Map Canvas or Missing API Key Fallback */}
        <div className="relative flex-1 min-h-[300px] sm:min-h-[360px] bg-slate-100">
          {!hasApiKey ? (
            <div className="h-full min-h-[300px] flex flex-col items-center justify-center p-6 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center text-2xl">
                🗺️
              </div>
              <div className="max-w-md space-y-1.5">
                <h3 className="font-black text-[#054752] text-base">
                  Google Maps API Key Required for Interactive Map
                </h3>
                <p className="text-xs text-[#708c91] leading-relaxed">
                  Add <code className="px-1.5 py-0.5 rounded bg-slate-200 text-[#054752] font-mono">NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code> in your <code className="font-mono">.env.local</code> file (with Places &amp; Geocoding APIs enabled) to render the interactive Google Map.
                </p>
              </div>
              <div className="w-full max-w-sm bg-white rounded-2xl p-4 border border-gray-200 text-left space-y-2.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#708c91]">
                  Manual City / Coordinate Fallback
                </label>
                <input
                  type="text"
                  placeholder="City name (e.g. Bengaluru)"
                  value={resolvedCity}
                  onChange={(e) => {
                    setResolvedCity(e.target.value);
                    if (!resolvedAddress || resolvedAddress.includes(',')) {
                      setResolvedAddress(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-[#054752] focus:border-[#00aff5] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    value={coords.lat}
                    onChange={(e) => setCoords(prev => ({ ...prev, lat: Number(e.target.value) || 0 }))}
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-mono text-[#054752]"
                    aria-label="Latitude"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={coords.lng}
                    onChange={(e) => setCoords(prev => ({ ...prev, lng: Number(e.target.value) || 0 }))}
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-mono text-[#054752]"
                    aria-label="Longitude"
                  />
                </div>
              </div>
            </div>
          ) : (
            <>
              <div ref={mapContainerRef} className="w-full h-[320px] sm:h-[380px]" />
              {isMapLoading && (
                <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
                  <div className="text-center space-y-2">
                    <div className="w-8 h-8 border-4 border-[#00aff5] border-t-transparent rounded-full animate-spin mx-auto" />
                    <p className="text-xs font-bold text-[#054752]">Loading Google Maps...</p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Error Alert */}
        {mapError && (
          <div className="px-6 py-2.5 bg-red-50 border-t border-red-200 text-xs font-semibold text-red-700">
            {mapError}
          </div>
        )}

        {/* Selected Location Preview & Actions */}
        <div className="p-4 sm:px-6 bg-white border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#00aff5]">
                {isGeocoding ? 'Resolving address...' : resolvedCity || 'Selected Pin'}
              </span>
              <span className="text-[11px] font-mono text-[#708c91]">
                ({coords.lat.toFixed(4)}, {coords.lng.toFixed(4)})
              </span>
            </div>
            <p className="text-xs sm:text-sm font-semibold text-[#054752] truncate">
              {resolvedAddress || searchQuery || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-5 rounded-full font-bold text-xs text-[#054752] hover:bg-slate-100 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="py-2.5 px-6 rounded-full font-bold text-xs sm:text-sm text-white bg-[#00aff5] hover:bg-[#0098d6] shadow-md transition-all cursor-pointer"
            >
              Confirm Location
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MapLocationPickerModal;
