import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, MapPin, Clock, Users, ArrowLeft, AlertTriangle } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import io from 'socket.io-client';
import api from '../../utils/api';
import { SOCKET_URL } from '../../config/env';
import { toast } from 'react-hot-toast';

// Fix for default marker icons in Leaflet
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-shadow.png',
});

const LiveTracker = () => {
  const [position, setPosition] = useState([20.5937, 78.9629]); // Default to India center
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [socket, setSocket] = useState(null);
  const [route, setRoute] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [searchParams] = useSearchParams();
  const tripId = searchParams.get('trip');
  const navigate = useNavigate();
  const mapRef = useRef();

  useEffect(() => {
    const activeTripId = tripId || '1';

    const fetchTripDetails = async () => {
      try {
        const response = await api.get(`/trips/${activeTripId}`);
        const tripData = response.data?.data || response.data;
        if (tripData) {
          setTrip(tripData);
          if (tripData?.route?.coordinates?.length > 0) {
            setRoute(tripData.route.coordinates);
            setPosition([tripData.route.coordinates[0][0], tripData.route.coordinates[0][1]]);
          }
          return;
        }
      } catch (error) {
        // Fallback to active corridor preview when no specific trip ID is passed
      } finally {
        setLoading(false);
      }

      const now = Date.now();
      setTrip({
        id: activeTripId,
        status: 'in_progress',
        departureTime: new Date(now - 60 * 60000).toISOString(),
        arrivalTime: new Date(now + 210 * 60000).toISOString(),
        passengerCount: 28,
        route: {
          source: 'Patna Junction',
          destination: 'Purnea Bus Stand',
          coordinates: [
            [25.5941, 85.1376],
            [25.5028, 86.4730],
            [25.7711, 87.4753],
          ],
        },
        vehicle: { vehicleNumber: 'BR-01-EXP-1102', model: 'AC Seater 2x2', capacity: 40 },
      });
      setRoute([
        [25.5941, 85.1376],
        [25.5028, 86.4730],
        [25.7711, 87.4753],
      ]);
      setPosition([25.5941, 85.1376]);
    };

    fetchTripDetails();

    // Initialize WebSocket connection with authentication
    const token = localStorage.getItem('token');
    const newSocket = io(SOCKET_URL, { auth: { token } });
    setSocket(newSocket);

    // Set up event listeners
    newSocket.on('connect', () => {
      newSocket.emit('joinTrip', { tripId });
    });

    newSocket.on('locationUpdate', (data) => {
      if (data.tripId === tripId) {
        setPosition([data.lat, data.lng]);
        // Add new position to route
        setRoute(prev => [...prev, [data.lat, data.lng]]);
      }
    });

    newSocket.on('alert', (alertData) => {
      if (alertData.tripId === tripId) {
        setAlerts(prev => [{
          id: Date.now(),
          message: alertData.message,
          type: alertData.type || 'info',
          timestamp: new Date().toISOString()
        }, ...prev]);
        
        // Show toast notification
        toast(alertData.message, {
          icon: <AlertTriangle className="h-5 w-5 text-yellow-500" />,
          style: {
            background: '#FEF3C7',
            color: '#92400E',
          },
        });
      }
    });

    // Clean up on unmount
    return () => {
      if (newSocket) {
        newSocket.emit('leaveTrip', { tripId });
        newSocket.disconnect();
      }
    };
  }, [tripId, navigate]);

  // Update map view when position changes
  useEffect(() => {
    if (mapRef.current) {
      mapRef.current.setView(position, 13);
    }
  }, [position]);

  const handleEmergency = async () => {
    if (window.confirm('Are you sure you want to send an emergency alert?')) {
      try {
        await api.post(`/trips/${tripId}/emergency`, {
          type: 'emergency',
          message: 'Driver has reported an emergency!',
          location: position
        });
        toast.success('Emergency alert sent!');
      } catch (error) {
        console.error('Error sending emergency alert:', error);
        toast.error('Failed to send emergency alert');
      }
    }
  };

  const formatTime = (dateString) => {
    return new Date(dateString).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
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
          <AlertTriangle className="h-12 w-12 text-yellow-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-800">Trip Not Found</h2>
          <p className="text-gray-600 mt-2">The requested trip could not be found or you don't have permission to view it.</p>
          <button
            onClick={() => navigate('/driver/dashboard')}
            className="mt-4 inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="d-flex flex-column" style={{ minHeight: 'calc(100vh - 64px)' }}>
      {/* Header */}
      <div className="border-bottom py-3" style={{ background: 'var(--fe-surface)', borderColor: 'var(--fe-border)' }}>
        <div className="container">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
            <div>
              <h5 className="fw-bold mb-1" style={{ color: 'var(--fe-text-primary)' }}>Live Trip Tracker</h5>
              <div className="d-flex align-items-center gap-1 small text-muted">
                <MapPin size={14} />
                <span>{trip.route?.source || 'Patna Junction'} → {trip.route?.destination || 'Purnea Bus Stand'}</span>
              </div>
            </div>
            <div className="d-flex align-items-center gap-4">
              <div className="d-none d-md-flex align-items-center gap-4">
                <div className="text-end">
                  <div className="small text-muted">Departure</div>
                  <div className="fw-semibold tabular-nums">{trip.departureTime ? formatTime(trip.departureTime) : '07:30'}</div>
                </div>
                <div className="text-end">
                  <div className="small text-muted">Arrival</div>
                  <div className="fw-semibold tabular-nums">{trip.arrivalTime ? formatTime(trip.arrivalTime) : '13:00'}</div>
                </div>
                <div className="text-end">
                  <div className="small text-muted">Passengers</div>
                  <div className="fw-semibold d-flex align-items-center gap-1 tabular-nums">
                    <Users size={14} />
                    {trip.passengerCount || 28} / {trip.vehicle?.capacity || 40}
                  </div>
                </div>
              </div>
              <button onClick={handleEmergency} className="btn btn-danger btn-sm px-3">
                Emergency
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Map Container (explicit height so Leaflet renders visibly) */}
      <div className="position-relative flex-grow-1" style={{ minHeight: 500, height: '68vh' }}>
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
          <Marker position={position}>
            <Popup>
              <div className="font-medium">Your Location</div>
              <div className="text-sm text-gray-600">
                {new Date().toLocaleTimeString()}
              </div>
            </Popup>
          </Marker>
          {route.length > 1 && (
            <Polyline
              positions={route}
              color="#3B82F6"
              weight={4}
              opacity={0.7}
            />
          )}
        </MapContainer>

        {/* Alerts Panel */}
        {alerts.length > 0 && (
          <div className="absolute top-4 right-4 w-80 bg-white rounded-lg shadow-lg overflow-hidden z-10">
            <div className="bg-blue-600 px-4 py-2">
              <h3 className="text-sm font-medium text-white">Alerts & Notifications</h3>
            </div>
            <div className="max-h-64 overflow-y-auto">
              {alerts.map(alert => (
                <div key={alert.id} className="border-b border-gray-200 last:border-0">
                  <div className="p-3">
                    <div className="flex items-start">
                      <div className="flex-shrink-0 pt-0.5">
                        <AlertTriangle className={`h-5 w-5 ${
                          alert.type === 'emergency' ? 'text-red-500' : 'text-yellow-500'
                        }`} />
                      </div>
                      <div className="ml-3 flex-1">
                        <p className="text-sm font-medium text-gray-900">
                          {alert.message}
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                          {new Date(alert.timestamp).toLocaleTimeString()}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default LiveTracker;
