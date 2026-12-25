import { useState, useEffect } from 'react';
import api from '../utils/api';

const DEFAULT_FLAGS = {
  enable_two_factor_auth: true,
  enable_dark_mode: true,
  enable_optimistic_ui: true,
  enable_webp_images: true,
  enable_booking_undo: true,
};

let cachedFlags = null;

export function useFeatureFlags() {
  const [flags, setFlags] = useState(cachedFlags || DEFAULT_FLAGS);

  useEffect(() => {
    if (cachedFlags) return;
    let active = true;
    api
      .get('/feature-flags')
      .then((res) => {
        const fetched = res.data?.flags || res.data || {};
        cachedFlags = { ...DEFAULT_FLAGS, ...fetched };
        if (active) setFlags(cachedFlags);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return flags;
}

export default useFeatureFlags;
