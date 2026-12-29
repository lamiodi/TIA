import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { useAuth } from './AuthContext';
import { CurrencyContext } from '../pages/CurrencyContext';
import { reconcileGuestCartSalePricing } from '../utils/salePricing';
import { loadSaleSettings } from './SaleSettingsContext';

const API_BASE_URL = import.meta.env.PROD
  ? 'https://tia-backend-r331.onrender.com/api'
  : '/api';

// Shared axios instance with timeout
const cartApi = axios.create({
  baseURL: API_BASE_URL,
  timeout: 8000,
});

export const CartContext = createContext();

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};

export const CartProvider = ({ children }) => {
  const { user, logout } = useAuth();
  const currencyContext = useContext(CurrencyContext) || {
    currency: 'NGN',
    exchangeRate: 1529.26,
    country: 'Nigeria',
  };
  const { currency = 'NGN', exchangeRate = 1529.26, country = 'Nigeria' } = currencyContext;

  const [isCartOpen, setIsCartOpen] = useState(false);
  const [cart, setCart] = useState({ cartId: null, subtotal: 0, tax: 0, total: 0, items: [], warning: null });
  const [isCartLoading, setIsCartLoading] = useState(true);
  const [isUpdatingItem, setIsUpdatingItem] = useState(null);
  const [isGuest, setIsGuest] = useState(false);

  // Ref to track in-flight fetch to avoid duplicate requests
  const isFetchingRef = useRef(false);
  const fetchDebounceRef = useRef(null);

  const openCart = useCallback(() => setIsCartOpen(true), []);
  const closeCart = useCallback(() => setIsCartOpen(false), []);
  const toggleCart = useCallback(() => setIsCartOpen((prev) => !prev), []);

  // Helper token decode
  const decodeToken = useCallback((token) => {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      return JSON.parse(jsonPayload);
    } catch {
      return null;
    }
  }, []);

  const getToken = useCallback(() => {
    if (user && user.token) return user.token;
    return localStorage.getItem('token');
  }, [user]);

  const getUserId = useCallback(() => {
    const token = getToken();
    if (!token) return null;
    const tokenData = decodeToken(token);
    return tokenData?.id;
  }, [getToken, decodeToken]);

  // Helper to check brief item
  const isBriefItem = useCallback((item) => {
    if (!item || !item.item) return false;
    const name = (item.item.name || '').toLowerCase();
    const category = (item.item.category || '').toLowerCase();

    return (
      name.includes('brief') ||
      name.includes('boxer') ||
      name.includes('underwear') ||
      name.includes('trunk') ||
      name.includes('jordan') ||
      name.includes('micheal') ||
      name.includes('michael') ||
      category.includes('brief') ||
      category.includes('underwear') ||
      category.includes('intimates')
    );
  }, []);

  // Validate brief requirement (3 minimum unless mixed with gymwear)
  const validateBriefQuantity = useCallback(
    (cartItems) => {
      const briefItems = cartItems.filter(isBriefItem);
      const totalBriefQuantity = briefItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
      const nonBriefItems = cartItems.filter((item) => !isBriefItem(item));

      const hasGymwear = cartItems.some((item) =>
        item.item?.category && item.item.category.toLowerCase().includes('gymwear')
      );
      const hasSingleBrief = cartItems.some((item) => isBriefItem(item) && item.quantity === 1);
      const meetsMinimumCombination = hasGymwear && hasSingleBrief;
      const isGymwearOnlyCart = hasGymwear && briefItems.length === 0;

      const hasInsufficientBriefs =
        briefItems.length > 0 && totalBriefQuantity < 3 && !meetsMinimumCombination && !isGymwearOnlyCart;

      return {
        briefItems,
        totalBriefQuantity,
        hasInsufficientBriefs,
      };
    },
    [isBriefItem]
  );

  // Load guest cart
  const loadGuestCart = useCallback(async () => {
    try {
      // The reconcile below prices the bag from the current sale state.
      await loadSaleSettings();
      const guestCartStr = localStorage.getItem('guestCart');
      if (guestCartStr) {
        const rawParsed = JSON.parse(guestCartStr);
        const { cart: parsed, changed } = reconcileGuestCartSalePricing(rawParsed, country);
        if (changed) {
          try {
            localStorage.setItem('guestCart', JSON.stringify(parsed));
          } catch (e) {
            console.error('Error persisting reconciled guest cart:', e);
          }
        }
        const validation = validateBriefQuantity(parsed.items || []);
        let warning = null;
        if (validation.hasInsufficientBriefs) {
          const rem = 3 - validation.totalBriefQuantity;
          warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
        }
        setCart({ ...parsed, warning });
        setIsGuest(true);
      } else {
        setCart({ cartId: null, subtotal: 0, tax: 0, total: 0, items: [], warning: null });
        setIsGuest(true);
      }
    } catch {
      setCart({ cartId: null, subtotal: 0, tax: 0, total: 0, items: [], warning: null });
      setIsGuest(true);
    } finally {
      setIsCartLoading(false);
    }
  }, [validateBriefQuantity, country]);

  // Save guest cart
  const saveGuestCart = useCallback((updatedCart) => {
    try {
      localStorage.setItem('guestCart', JSON.stringify(updatedCart));
    } catch (e) {
      console.error('Error saving guest cart:', e);
    }
  }, []);

  // Fetch cart with deduplication — won't fire if already in-flight
  const fetchCart = useCallback(async (silent = false) => {
    // Prevent duplicate concurrent fetches
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    const token = getToken();
    if (!token) {
      await loadGuestCart();
      isFetchingRef.current = false;
      return;
    }

    if (!silent) setIsCartLoading(true);

    try {
      const userId = getUserId();
      if (!userId) {
        await loadGuestCart();
        return;
      }

      const res = await cartApi.get(`/cart/${userId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-User-Country': country,
        },
      });

      if (res.status === 200 && res.data && Array.isArray(res.data.items)) {
        const validation = validateBriefQuantity(res.data.items);
        let warning = null;
        if (validation.hasInsufficientBriefs) {
          const rem = 3 - validation.totalBriefQuantity;
          warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
        }
        setCart({ ...res.data, warning });
        setIsGuest(false);
      } else {
        await loadGuestCart();
      }
    } catch {
      await loadGuestCart();
    } finally {
      setIsCartLoading(false);
      isFetchingRef.current = false;
    }
  }, [getToken, getUserId, country, loadGuestCart, validateBriefQuantity]);

  // Debounced fetch — coalesces rapid-fire events into one request
  const debouncedFetchCart = useCallback((delay = 300) => {
    clearTimeout(fetchDebounceRef.current);
    fetchDebounceRef.current = setTimeout(() => fetchCart(true), delay);
  }, [fetchCart]);

  useEffect(() => {
    fetchCart();
    return () => clearTimeout(fetchDebounceRef.current);
  }, [fetchCart]);

  // Listen to custom events ('cartUpdated', 'openCartModal', 'storage')
  useEffect(() => {
    const handleCartUpdated = () => {
      debouncedFetchCart(200);
    };

    const handleOpenCart = () => {
      debouncedFetchCart(0);
      setIsCartOpen(true);
    };

    // Only refetch from storage if it's the guestCart key
    const handleStorage = (e) => {
      if (e.key === 'guestCart' || e.key === null) {
        debouncedFetchCart(200);
      }
    };

    window.addEventListener('cartUpdated', handleCartUpdated);
    window.addEventListener('openCartModal', handleOpenCart);
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('cartUpdated', handleCartUpdated);
      window.removeEventListener('openCartModal', handleOpenCart);
      window.removeEventListener('storage', handleStorage);
    };
  }, [debouncedFetchCart]);

  // Compute the updated totals locally (used for optimistic updates)
  const computeTotals = useCallback((items) => {
    const subtotal = items.reduce(
      (sum, item) => sum + item.quantity * (item.item?.price || item.price || 0),
      0
    );
    const tax = country === 'Nigeria' ? 0 : subtotal * 0.05;
    const total = subtotal + tax;
    return { subtotal, tax, total };
  }, [country]);

  // Update item quantity
  const updateQuantity = useCallback(
    async (itemId, newQuantity) => {
      if (newQuantity < 1 || isUpdatingItem === itemId) return;
      setIsUpdatingItem(itemId);

      try {
        if (isGuest) {
          const updatedItems = cart.items.map((item) =>
            item.id === itemId ? { ...item, quantity: newQuantity } : item
          );
          const { subtotal, tax, total } = computeTotals(updatedItems);
          const validation = validateBriefQuantity(updatedItems);
          let warning = null;
          if (validation.hasInsufficientBriefs) {
            const rem = 3 - validation.totalBriefQuantity;
            warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
          }
          const updatedCart = { ...cart, items: updatedItems, subtotal, tax, total, warning };
          setCart(updatedCart);
          saveGuestCart(updatedCart);
          window.dispatchEvent(new Event('cartUpdated'));
          return;
        }

        // Authenticated user — optimistic update first
        const token = getToken();
        if (!token) return;

        setCart((prev) => {
          const updatedItems = prev.items.map((item) =>
            item.id === itemId ? { ...item, quantity: newQuantity } : item
          );
          const { subtotal, tax, total } = computeTotals(updatedItems);
          const validation = validateBriefQuantity(updatedItems);
          let warning = null;
          if (validation.hasInsufficientBriefs) {
            const rem = 3 - validation.totalBriefQuantity;
            warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
          }
          return { ...prev, items: updatedItems, subtotal, tax, total, warning };
        });

        await cartApi.put(
          `/cart/${itemId}`,
          { quantity: newQuantity },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              'X-User-Country': country,
            },
          }
        );
        // Optimistic update was successful — no need to re-fetch
      } catch (err) {
        console.error('Failed to update quantity:', err);
        fetchCart(true); // Rollback: re-sync with server
      } finally {
        setIsUpdatingItem(null);
      }
    },
    [isGuest, cart, country, saveGuestCart, validateBriefQuantity, getToken, fetchCart, isUpdatingItem, computeTotals]
  );

  // Remove item
  const removeItem = useCallback(
    async (itemId) => {
      try {
        if (isGuest) {
          const remaining = cart.items.filter((item) => item.id !== itemId);
          const { subtotal, tax, total } = computeTotals(remaining);
          const validation = validateBriefQuantity(remaining);
          let warning = null;
          if (validation.hasInsufficientBriefs) {
            const rem = 3 - validation.totalBriefQuantity;
            warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
          }
          const updatedCart = { ...cart, items: remaining, subtotal, tax, total, warning };
          setCart(updatedCart);
          saveGuestCart(updatedCart);
          window.dispatchEvent(new Event('cartUpdated'));
          return;
        }

        const token = getToken();
        if (!token) return;

        // Optimistic removal
        setCart((prev) => {
          const remaining = prev.items.filter((item) => item.id !== itemId);
          const { subtotal, tax, total } = computeTotals(remaining);
          const validation = validateBriefQuantity(remaining);
          let warning = null;
          if (validation.hasInsufficientBriefs) {
            const rem = 3 - validation.totalBriefQuantity;
            warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
          }
          return { ...prev, items: remaining, subtotal, tax, total, warning };
        });

        await cartApi.delete(`/cart/${itemId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        // Optimistic removal was successful — no need to re-fetch
      } catch (err) {
        console.error('Failed to remove item:', err);
        fetchCart(true); // Rollback: re-sync with server
      }
    },
    [isGuest, cart, country, saveGuestCart, validateBriefQuantity, getToken, fetchCart, computeTotals]
  );

  // Clear cart
  const clearCart = useCallback(async () => {
    try {
      if (isGuest) {
        const emptyCart = { cartId: null, subtotal: 0, tax: 0, total: 0, items: [], warning: null };
        setCart(emptyCart);
        saveGuestCart(emptyCart);
        window.dispatchEvent(new Event('cartUpdated'));
        return;
      }

      const token = getToken();
      const userId = getUserId();
      if (!token || !userId) return;

      setCart({ cartId: null, subtotal: 0, tax: 0, total: 0, items: [], warning: null });

      try {
        await cartApi.delete(`/cart/clear/${userId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        await cartApi.post(`/cart/clear/${userId}`, {}, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      // Optimistic clear was successful — no re-fetch needed
    } catch (err) {
      console.error('Failed to clear cart:', err);
      fetchCart(true); // Rollback on error
    }
  }, [isGuest, saveGuestCart, getToken, getUserId, fetchCart]);

  // Add single item to cart
  const addItem = useCallback(
    async (itemToAdd) => {
      const token = getToken();
      const userId = getUserId();
      const isAuth = Boolean(token && userId);

      const quantity = Number(itemToAdd.quantity) || 1;
      const productType = itemToAdd.product_type || 'single';
      const price = Number(itemToAdd.price) || 0;

      // Prepare standardized item payload for UI consumption across Cart, Drawer, and Checkout
      const standardItem = {
        id: itemToAdd.id || Date.now() + Math.floor(Math.random() * 1000),
        quantity,
        price,
        product_type: productType,
        variant_id: itemToAdd.variant_id || null,
        size_id: itemToAdd.size_id || null,
        bundle_id: itemToAdd.bundle_id || null,
        is_preorder: Boolean(itemToAdd.is_preorder),
        name: itemToAdd.name || 'Product',
        image: itemToAdd.image || '',
        color: itemToAdd.color || '',
        size: itemToAdd.size || '',
        item: {
          id: itemToAdd.id || itemToAdd.variant_id || itemToAdd.bundle_id || Date.now(),
          name: itemToAdd.name || 'Product',
          price,
          original_price: itemToAdd.originalPrice || price,
          image: itemToAdd.image || '',
          color: itemToAdd.color || 'Classic',
          size: itemToAdd.size || 'L',
          is_product: productType !== 'bundle',
          stock_quantity: itemToAdd.stock_quantity ?? 999,
          is_preorder: Boolean(itemToAdd.is_preorder),
          items: itemToAdd.items || [],
        },
      };

      if (isAuth && itemToAdd.variant_id && itemToAdd.size_id && productType === 'single') {
        try {
          await cartApi.post(
            '/cart',
            {
              user_id: userId,
              product_type: 'single',
              variant_id: itemToAdd.variant_id,
              size_id: itemToAdd.size_id,
              quantity,
              is_preorder: Boolean(itemToAdd.is_preorder),
              price,
            },
            {
              headers: {
                Authorization: `Bearer ${token}`,
                'X-User-Country': country,
              },
            }
          );
          await fetchCart(true);
          window.dispatchEvent(new Event('cartUpdated'));
          return;
        } catch (apiErr) {
          console.warn('Backend cart add failed, falling back to local cart update:', apiErr);
        }
      }

      // Guest / local fallback update
      setCart((prevCart) => {
        const currentItems = Array.isArray(prevCart?.items) ? [...prevCart.items] : [];
        const existingIdx = currentItems.findIndex((ci) => {
          if (productType === 'single') {
            if (standardItem.variant_id && ci.variant_id) {
              return ci.variant_id === standardItem.variant_id && ci.size_id === standardItem.size_id;
            }
            return (
              (ci.item?.name || ci.name) === standardItem.name &&
              (ci.item?.color || ci.color) === standardItem.color &&
              (ci.item?.size || ci.size) === standardItem.size
            );
          }
          return ci.bundle_id === standardItem.bundle_id;
        });

        let updatedItems;
        if (existingIdx >= 0) {
          updatedItems = currentItems.map((ci, idx) =>
            idx === existingIdx ? { ...ci, quantity: ci.quantity + quantity } : ci
          );
        } else {
          updatedItems = [...currentItems, standardItem];
        }

        const { subtotal, tax, total } = computeTotals(updatedItems);
        const validation = validateBriefQuantity(updatedItems);
        let warning = null;
        if (validation.hasInsufficientBriefs) {
          const rem = 3 - validation.totalBriefQuantity;
          warning = `Minimum order quantity for briefs is 3 units. Please add ${rem} more brief${rem > 1 ? 's' : ''} to meet the requirement.`;
        }

        const newCart = { ...prevCart, items: updatedItems, subtotal, tax, total, warning };
        saveGuestCart(newCart);
        return newCart;
      });

      window.dispatchEvent(new Event('cartUpdated'));
    },
    [getToken, getUserId, country, fetchCart, computeTotals, validateBriefQuantity, saveGuestCart]
  );

  // Add multiple items in batch
  const addItems = useCallback(
    async (itemsToAdd) => {
      if (!Array.isArray(itemsToAdd) || itemsToAdd.length === 0) return;
      for (const item of itemsToAdd) {
        await addItem(item);
      }
    },
    [addItem]
  );

  // Total item count across all lines
  const cartCount = cart.items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);

  return (
    <CartContext.Provider
      value={{
        isCartOpen,
        openCart,
        closeCart,
        toggleCart,
        cart,
        cartCount,
        isCartLoading,
        isUpdatingItem,
        isGuest,
        addItem,
        addItems,
        updateQuantity,
        removeItem,
        clearCart,
        refreshCart: fetchCart,
        currency,
        exchangeRate,
        country,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};
