// Storefront-wide dynamic sale pricing configuration.
//
// IMPORTANT: mirror of Frontend/src/utils/salePricing.js. Keep both files in sync.
// Base prices in the database (products.base_price, bundles.bundle_price) remain
// unchanged; this module computes the effective sale price dynamically.

export const SALE_ACTIVE = true;
export const SALE_DISCOUNT_PERCENT = 20;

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
    SALE_ACTIVE && !isSoldOut && !isPreorder && !isGiftCard && original_price > 0;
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
