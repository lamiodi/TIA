import React, { useEffect, useSyncExternalStore } from 'react';
import axios from 'axios';
import { getSaleSettings, setSaleActive, subscribeSaleSettings } from '../utils/salePricing';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'https://tia-backend-r331.onrender.com';

// How long a successful load is considered fresh for non-forced callers.
const FRESH_FOR_MS = 60 * 1000;

let inflight = null;
let lastLoadedAt = 0;

/**
 * Fetch the storewide sale setting from the backend and mirror it into
 * utils/salePricing. Concurrent callers share one request, a recent successful
 * load is reused, and `force` always asks the backend again.
 * Never throws: on failure the current state is kept.
 */
export const loadSaleSettings = async ({ force = false } = {}) => {
  if (inflight) return inflight;
  if (!force && Date.now() - lastLoadedAt < FRESH_FOR_MS) return getSaleSettings();

  inflight = axios
    .get(`${API_BASE_URL}/api/settings/sale`, { timeout: 8000 })
    .then((res) => {
      if (typeof res.data?.sale_active === 'boolean') {
        setSaleActive(res.data.sale_active);
        lastLoadedAt = Date.now();
      }
    })
    .catch((err) => {
      console.warn('Sale settings fetch failed, keeping current state:', err.message);
    })
    .finally(() => {
      inflight = null;
    });

  await inflight;
  return getSaleSettings();
};

// Loads the sale setting once on app mount (before CartProvider reconciles any
// guest cart) and again whenever the tab becomes visible, so a toggle made in
// the admin dashboard is picked up by tabs left open on the storefront.
export const SaleSettingsProvider = ({ children }) => {
  useEffect(() => {
    loadSaleSettings();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadSaleSettings({ force: true });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  return children;
};

/** Current sale settings ({ saleActive, discountPercent }); re-renders when they change. */
export const useSaleSettings = () =>
  useSyncExternalStore(subscribeSaleSettings, getSaleSettings, getSaleSettings);
