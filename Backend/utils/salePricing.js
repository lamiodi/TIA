// Storefront-wide dynamic sale pricing configuration.
//
// IMPORTANT: mirror of Frontend/src/utils/salePricing.js. Keep both files in sync.
// Base prices in the database (products.base_price, bundles.bundle_price) remain
// unchanged; this module computes the effective sale price dynamically.
//
// Whether the sale is running is runtime state (toggled from the admin dashboard)
// rather than a constant. This module must stay free of database imports so the
// pricing helpers remain synchronous; utils/saleSettings.js owns loading the
// setting from the store_settings table and calling setSaleActive().

export const SALE_DISCOUNT_PERCENT = 20;

// In-memory copy of the persisted setting. Defaults to off until loaded.
let saleActive = false;

/** Return whether the storewide sale is currently running. */
export const isSaleActive = () => saleActive;

/** Set the in-memory sale state. Persistence is handled by utils/saleSettings.js. */
export const setSaleActive = (active) => {
  saleActive = Boolean(active);
};

/** Apply the active sale discount rounded to whole NGN. */
export const applySaleDiscount = (basePrice) => {
  const num = Number(basePrice) || 0;
  return Math.round((num * (100 - SALE_DISCOUNT_PERCENT)) / 100);
};

/** Return true when a product variant's sizes array exists and all sizes have <= 0 stock. */
export const isSizesOutOfStock = (sizes) =>
  Array.isArray(sizes) &&
  sizes.length > 0 &&
  sizes.every((sz) => (Number(sz.stock_quantity) || 0) <= 0);

/**
 * Compute dynamic sale pricing for a product or bundle.
 * Excludes sold-out items, pre-order items, and gift cards.
 */
export const getSalePricing = (
  basePrice,
  { isSoldOut = false, isPreorder = false, isGiftCard = false } = {}
) => {
  const original_price = Number(basePrice) || 0;
  const is_on_sale =
    saleActive && !isSoldOut && !isPreorder && !isGiftCard && original_price > 0;
  const price = is_on_sale ? applySaleDiscount(original_price) : original_price;
  const discount_percentage = is_on_sale ? SALE_DISCOUNT_PERCENT : 0;

  return {
    price,
    original_price,
    discount_percentage,
    is_on_sale,
  };
};

/** Return the effective unit price after applying sale rules. */
export const getEffectivePrice = (basePrice, options) =>
  getSalePricing(basePrice, options).price;
