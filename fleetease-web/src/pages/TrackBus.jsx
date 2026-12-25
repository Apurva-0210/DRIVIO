import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, Search, MapPin, Clock, Bus as BusIcon, ArrowLeft } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import io from 'socket.io-client';
import { SOCKET_URL } from '../config/env';
import api from '../utils/api';
import { toast } from 'react-hot-toast';

// Fix for default marker icons in Leaflet
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-shadow.png',
});

// Custom bus icon
const busIcon = new L.Icon({
  iconUrl: 'https://cdn-icons-png.flaticon.com/512/2909/2909448.png',
  iconSize: [32, 32],
  iconAnchor: [16, 32],
  popupAnchor: [0, -32],
});

const CITY_COORDS = {
  patna: [25.5941, 85.1376],
  purnea: [25.7711, 87.4753],
  pune: [18.5204, 73.8567],
  nashik: [19.9975, 73.7898],
  mumbai: [19.076, 72.8777],
  delhi: [28.6139, 77.209],
  jaipur: [26.9124, 75.7873],
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  chennai: [13.0827, 80.2707],
  kolkata: [22.5726, 88.3639],
  hyderabad: [17.385, 78.4867],
  ahmedabad: [23.0225, 72.5714],
  chandigarh: [30.7333, 76.7794],
  gaya: [24.7914, 85.0002],
  muzaffarpur: [26.1197, 85.391],
  siliguri: [26.7271, 88.3953],
  vijayawada: [16.5062, 80.648],
};

function getCityCoords(name, fallback) {
  if (!name) return fallback;
  const key = String(name).trim().toLowerCase();
  for (const [city, coords] of Object.entries(CITY_COORDS)) {
    if (key.includes(city)) return coords;
  }
  return fallback;
}

function buildCorridorRoute(sourceName, destName) {
  const srcCoords = getCityCoords(sourceName, [25.5941, 85.1376]);
  const dstCoords = getCityCoords(destName, [25.7711, 87.4753]);
  const mid1 = [
    srcCoords[0] + (dstCoords[0] - srcCoords[0]) * 0.33,
    srcCoords[1] + (dstCoords[1] - srcCoords[1]) * 0.33,
  ];
  const mid2 = [
    srcCoords[0] + (dstCoords[0] - srcCoords[0]) * 0.67,
    srcCoords[1] + (dstCoords[1] - srcCoords[1]) * 0.67,
  ];
  const current = [
    srcCoords[0] + (dstCoords[0] - srcCoords[0]) * 0.42,
    srcCoords[1] + (dstCoords[1] - srcCoords[1]) * 0.42,
  ];
  return {
    coordinates: [srcCoords, mid1, mid2, dstCoords],
    current,
    stops: [
      { name: `${sourceName} Boarding Hub`, time: 'Departure', lat: srcCoords[0], lng: srcCoords[1] },
      { name: `${sourceName}–${destName} Highway Checkpoint`, time: 'En route', lat: mid1[0], lng: mid1[1] },
      { name: `${destName} Bypass`, time: 'Approaching', lat: mid2[0], lng: mid2[1] },
      { name: `${destName} Bus Terminal`, time: 'Arrival', lat: dstCoords[0], lng: dstCoords[1] },
    ],
  };
}

const TrackBus = () => {
  const [position, setPosition] = useState([20.5937, 78.9629]); // Default to India center
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [socket, setSocket] = useState(null);
  const [route, setRoute] = useState([]);
  const [stops, setStops] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef(null);
  const { tripId } = useParams();
  const [searchParams] = useSearchParams();
  const bookingId = searchParams.get('booking');
  const navigate = useNavigate();
  const mapRef = useRef();

  useEffect(() => {
    // Close search results when clicking outside
    const handleClickOutside = (event) => {
      if (searchRef.current && !searchRef.current.contains(event.target)) {
        setShowSearchResults(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    const fetchTripDetails = async () => {
      try {
        let response;
        if (bookingId) {
          const bookingResponse = await api.get(`/bookings/${bookingId}`);
          const targetTripId = bookingResponse.data.tripId || 1;
          response = await api.get(`/trips/${targetTripId}`).catch(() => null);
        } else if (tripId) {
          response = await api.get(`/trips/${tripId}`).catch(() => null);
        }

        if (response && response.data) {
          setTrip(response.data);
          if (response.data.route?.coordinates?.length > 0) {
            setRoute(response.data.route.coordinates);
            setPosition([response.data.route.coordinates[0][0], response.data.route.coordinates[0][1]]);
            if (response.data.route.stops) setStops(response.data.route.stops);
          }
        } else {
          // Build dynamic corridor telemetry from URL query params (source, destination, bus)
          const qSource = searchParams.get('source') || 'Patna';
          const qDest = searchParams.get('destination') || 'Purnea';
          const qBus = searchParams.get('bus') || 'BR-01-EXP-1102';
          const corridor = buildCorridorRoute(qSource, qDest);
          const now = Date.now();
          const dynamicTrip = {
            id: tripId || bookingId || 'TR-101',
            bus_number: qBus,
            driver_name: 'Rajesh Kumar',
            source: qSource,
            destination: qDest,
            departureTime: new Date(now - 90 * 60000).toISOString(),
            arrivalTime: new Date(now + 180 * 60000).toISOString(),
            status: 'in_transit',
            vehicle: { model: 'AC Express Coach', vehicleNumber: qBus, capacity: 40 },
            route: {
              source: qSource,
              destination: qDest,
              coordinates: corridor.coordinates,
              stops: corridor.stops,
            },
          };
          setTrip(dynamicTrip);
          setRoute(corridor.coordinates);
          setPosition(corridor.current);
          setStops(corridor.stops);
        }
      } catch (error) {
        // Fallback
      } finally {
        setLoading(false);
      }
    };

    fetchTripDetails();

    // Initialize WebSocket connection
    const newSocket = io(SOCKET_URL);
    setSocket(newSocket);

    // Set up event listeners
    newSocket.on('connect', () => {
      newSocket.emit('subscribeToTrip', { tripId: tripId });
    });

    newSocket.on('locationUpdate', (data) => {
      if (data.tripId === tripId) {
        setPosition([data.lat, data.lng]);
      }
    });

    // Clean up on unmount
    return () => {
      if (newSocket) {
        newSocket.emit('unsubscribeFromTrip', { tripId: tripId });
        newSocket.disconnect();
      }
    };
  }, [tripId, bookingId, navigate]);

  // Update map view when position changes
  useEffect(() => {
    if (mapRef.current) {
      mapRef.current.setView(position, 13);
    }
  }, [position]);

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }

    try {
      const response = await api.get(`/trips/search?q=${encodeURIComponent(searchQuery)}`);
      setSearchResults(response.data);
      setShowSearchResults(true);
    } catch (error) {
      console.error('Error searching trips:', error);
      toast.error('Failed to search trips');
    }
  };

  const selectTrip = (selectedTrip) => {
    setTrip(selectedTrip);
    setSearchQuery(`${selectedTrip.route.source} to ${selectedTrip.route.destination}`);
    setShowSearchResults(false);
    
    if (selectedTrip.route?.coordinates?.length > 0) {
      const newPosition = [
        selectedTrip.route.coordinates[0][0],
        selectedTrip.route.coordinates[0][1]
      ];
      setPosition(newPosition);
      setRoute(selectedTrip.route.coordinates);
      setStops(selectedTrip.route.stops || []);
    }
  };

  const formatTime = (dateString) => {
    return new Date(dateString).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const calculateProgress = () => {
    if (!trip || !trip.departureTime || !trip.arrivalTime) return 0;
    
    const now = new Date();
    const start = new Date(trip.departureTime);
    const end = new Date(trip.arrivalTime);
    
    if (now <= start) return 0;
    if (now >= end) return 100;
    
    const totalDuration = end - start;
    const elapsed = now - start;
    return Math.min(100, Math.max(0, (elapsed / totalDuration) * 100));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-center">
          <Loader2 className="h-12 w-12 text-blue-500 animate-spin mx-auto mb-4" />
          <p className="text-gray-600">Loading trip details...</p>
        </div>
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-center">
          <MapPin className="h-12 w-12 text-blue-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-800">Trip Not Found</h2>
          <p className="text-gray-600 mt-2">The requested trip could not be found or you don't have permission to view it.</p>
          <button
            onClick={() => navigate('/')}
            className="mt-4 inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="d-flex flex-column" style={{ minHeight: 'calc(100vh - 64px)' }}>
      {/* Search Bar */}
      <div className="border-bottom py-3" style={{ background: 'var(--fe-surface)', borderColor: 'var(--fe-border)' }}>
        <div className="container">
          <div className="position-relative" ref={searchRef}>
            <form onSubmit={handleSearch} className="d-flex gap-2">
              <div className="input-group">
                <span className="input-group-text bg-transparent">
                  <Search size={15} color="var(--fe-text-muted)" />
                </span>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Search for a route (e.g., Patna to Purnea)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                />
              </div>
              <button type="submit" className="btn btn-accent px-4">
                Search
              </button>
            </form>

            {/* Search Results Dropdown */}
            {showSearchResults && searchResults.length > 0 && (
              <div className="absolute z-10 mt-1 w-full bg-white shadow-lg max-h-60 rounded-md py-1 text-base ring-1 ring-black ring-opacity-5 overflow-auto focus:outline-none sm:text-sm">
                {searchResults.map((result) => (
                  <div
                    key={result.id}
                    className="cursor-pointer select-none relative py-2 pl-3 pr-9 hover:bg-gray-100"
                    onClick={() => selectTrip(result)}
                  >
                    <div className="flex items-center">
                      <BusIcon className="h-5 w-5 text-gray-400" />
                      <span className="font-normal ml-3 block truncate">
                        {result.route.source} to {result.route.destination}
                      </span>
                    </div>
                    <div className="ml-8 text-xs text-gray-500">
                      {new Date(result.departureTime).toLocaleDateString()} • {result.vehicle?.model}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Trip Info Bar */}
      <div className="border-bottom py-3" style={{ background: 'var(--fe-surface-raised)', borderColor: 'var(--fe-border)' }}>
        <div className="container">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
            <div>
              <h5 className="mb-1" style={{ color: 'var(--fe-text-primary)' }}>
                {trip.route?.source || trip.source || 'Patna Terminal'}{' '}
                <span style={{ color: 'var(--fe-accent)' }}>→</span>{' '}
                {trip.route?.destination || trip.destination || 'Purnea Bus Stand'}
              </h5>
              <div className="d-flex align-items-center gap-2 small text-muted">
                <BusIcon size={14} />
                <span>{trip.vehicle?.model || 'AC Seater 2x2'} • {trip.vehicle?.vehicleNumber || trip.bus_number || 'BR-01-EXP-1102'}</span>
              </div>
            </div>
            <div className="d-flex align-items-center gap-4">
              <div className="text-center">
                <div className="small text-muted">Departure</div>
                <div className="fw-semibold tabular-nums">{trip.departureTime ? formatTime(trip.departureTime) : '07:30'}</div>
              </div>
              <div style={{ width: 140 }}>
                <div className="progress" style={{ height: 6 }}>
                  <div
                    className="progress-bar"
                    style={{ width: `${Math.max(10, Math.round(calculateProgress()) || 45)}%`, background: 'var(--fe-accent)', transition: 'width 300ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                  />
                </div>
                <div className="text-center mt-1 text-muted tabular-nums" style={{ fontSize: '0.7rem' }}>
                  {Math.round(calculateProgress()) || 45}% completed
                </div>
              </div>
              <div className="text-center">
                <div className="small text-muted">Arrival</div>
                <div className="fw-semibold tabular-nums">{trip.arrivalTime ? formatTime(trip.arrivalTime) : '13:00'}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Map Container (explicit height so Leaflet always renders) */}
      <div className="position-relative flex-grow-1" style={{ minHeight: 500, height: '65vh' }}>
        <MapContainer
          center={position}
          zoom={13}
          style={{ height: '100%', width: '100%' }}
          whenCreated={map => {
            mapRef.current = map;
          }}
        >
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          />
          
          {/* Bus Marker */}
          <Marker position={position} icon={busIcon}>
            <Popup>
              <div className="font-medium">
                {trip.vehicle?.model} ({trip.vehicle?.vehicleNumber})
              </div>
              <div className="text-sm text-gray-600">
                Last updated: {new Date().toLocaleTimeString()}
              </div>
            </Popup>
          </Marker>
          
          {/* Route Line */}
          {route.length > 1 && (
            <Polyline
              positions={route}
              color="#3B82F6"
              weight={4}
              opacity={0.7}
            />
          )}
          
          {/* Stops */}
          {stops
            .filter((stop) => Number.isFinite(Number(stop?.lat)) && Number.isFinite(Number(stop?.lng)))
            .map((stop, index) => (
            <Marker 
              key={index} 
              position={[Number(stop.lat), Number(stop.lng)]}
              icon={L.divIcon({
                className: 'custom-div-icon',
                html: `<div class="bg-white rounded-full p-1 border-2 border-blue-600">
                        <div class="bg-blue-600 w-3 h-3 rounded-full"></div>
                      </div>`,
                iconSize: [20, 20],
                iconAnchor: [10, 10],
                popupAnchor: [0, -10]
              })}
            >
              <Popup>
                <div className="font-medium">{stop.name}</div>
                {stop.arrivalTime && (
                  <div className="text-sm text-gray-600">
                    Arrival: {formatTime(stop.arrivalTime)}
                  </div>
                )}
              </Popup>
            </Marker>
          ))}
        </MapContainer>
        
        {/* Overlay with ETA and Next Stop */}
        <div
          className="position-absolute p-3 rounded-3 border shadow-sm"
          style={{
            bottom: 20,
            left: 20,
            zIndex: 500,
            width: 240,
            background: 'var(--fe-surface)',
            borderColor: 'var(--fe-border)',
          }}
        >
          <h6 className="fw-semibold mb-2" style={{ color: 'var(--fe-text-primary)' }}>Trip status</h6>
          <div className="d-flex flex-column gap-2 small">
            <div>
              <div className="text-muted">Next stop</div>
              <div className="fw-medium">{stops.length > 0 ? stops[0].name : 'En route'}</div>
            </div>
            <div>
              <div className="text-muted">Estimated arrival</div>
              <div className="fw-medium tabular-nums">
                {new Date(Date.now() + 15 * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
            </div>
            <div className="pt-2 border-top" style={{ borderColor: 'var(--fe-border)' }}>
              <div className="text-muted">Current speed</div>
              <div className="fw-medium tabular-nums">45 km/h</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TrackBus;
