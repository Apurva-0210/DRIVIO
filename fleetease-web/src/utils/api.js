import axios from 'axios';
import { API_URL } from '../config/env';

const api = axios.create({
  baseURL: API_URL,
  timeout: 15000,
  withCredentials: true, // Send & accept httpOnly secure cookies
});

function generateRequestId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

api.interceptors.request.use((config) => {
  const t = localStorage.getItem('token');
  if (t) config.headers.Authorization = `Bearer ${t}`;
  if (!config.headers['X-Request-Id']) {
    config.headers['X-Request-Id'] = generateRequestId();
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    const body = response.data;
    if (
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      body.success === true &&
      Object.prototype.hasOwnProperty.call(body, 'data') &&
      !Object.prototype.hasOwnProperty.call(body, 'token')
    ) {
      response.data = body.data;
    }
    return response;
  },
  (error) => {
    if (error.code === 'ECONNABORTED') {
      error.message = 'Request timed out. Please check your connection and retry.';
    } else if (!error.response) {
      error.message =
        'Cannot reach API server at ' + API_URL + '. Ensure backend is running.';
    }
    return Promise.reject(error);
  }
);

/** Attach an Idempotency-Key header to mutating requests (bookings, payments). */
export function withIdempotency(key = null) {
  return {
    headers: {
      'Idempotency-Key': key || generateRequestId(),
    },
  };
}

export async function checkApiHealth() {
  const start = Date.now();
  try {
    const res = await axios.get(`${API_URL}/health`, { timeout: 4000 });
    return {
      connected: true,
      latency: Date.now() - start,
      data: res.data,
      url: API_URL,
    };
  } catch (err) {
    return {
      connected: false,
      latency: Date.now() - start,
      error: err.message,
      url: API_URL,
    };
  }
}

export default api;
