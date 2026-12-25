// Storefront-wide dynamic sale pricing configuration.
//
// IMPORTANT: Backend/utils/salePricing.js mirrors this module and is what the
// cart/order APIs validate against. Keep both files in sync.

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

/**
 * Resolve display pricing for a product/bundle object coming from the API.
 * Prefers backend-provided sale fields when present and avoids double-discounting.
 */
export const resolveDisplayPricing = (
  product,
  { isSoldOut = false, isPreorder = false, isGiftCard = false } = {}
) => {
  const base = Number(product?.original_price ?? product?.price) || 0;

  if (isGiftCard || isSoldOut || isPreorder || !SALE_ACTIVE) {
    return {
      price: base,
      original_price: base,
      discount_percentage: 0,
      is_on_sale: false,
    };
  }

  if (product?.is_on_sale !== undefined && product?.original_price != null) {
    return {
      price: Number(product.price) || 0,
      original_price: Number(product.original_price) || 0,
      discount_percentage: Number(product.discount_percentage) || 0,
      is_on_sale: Boolean(product.is_on_sale),
    };
  }

  return getSalePricing(product?.price, { isSoldOut, isPreorder, isGiftCard });
};

/**
 * Reconcile a guest cart loaded from localStorage against the current SALE_ACTIVE flag
 * so pre-existing bags reflect the 20% off sale (or revert cleanly if toggled off).
 */
export const reconcileGuestCartSalePricing = (guestCart, country = 'Nigeria') => {
  if (!guestCart || !Array.isArray(guestCart.items)) {
    return { cart: guestCart, changed: false };
  }

  let changed = false;

  const updatedItems = guestCart.items.map((ci) => {
    if (!ci) return ci;
    const item = ci.item || {};
    const isPreorder = Boolean(ci.is_preorder || item.is_preorder);
    const isGiftCard = Boolean(item.is_gift_card);

    if (isPreorder || isGiftCard) {
      return ci;
    }

    const isSoldOut =
      Boolean(item.is_product) &&
      item.stock_quantity !== undefined &&
      item.stock_quantity !== null &&
      Number(item.stock_quantity) <= 0;

    if (SALE_ACTIVE && !isSoldOut && item.is_on_sale === undefined) {
      const orig = Number(item.price ?? ci.price) || 0;
      const pricing = getSalePricing(orig);
      if (pricing.is_on_sale) {
        changed = true;
        return {
          ...ci,
          price: pricing.price,
          item: {
            ...item,
            price: pricing.price,
            original_price: pricing.original_price,
            discount_percentage: pricing.discount_percentage,
            is_on_sale: pricing.is_on_sale,
          },
        };
      }
    }

    if (!SALE_ACTIVE && item.is_on_sale === true && item.original_price != null) {
      const orig = Number(item.original_price) || 0;
      changed = true;
      return {
        ...ci,
        price: orig,
        item: {
          ...item,
          price: orig,
          original_price: orig,
          discount_percentage: 0,
          is_on_sale: false,
        },
      };
    }

    return ci;
  });

  if (!changed) {
    return { cart: guestCart, changed: false };
  }

  const subtotal = updatedItems.reduce(
    (sum, ci) => sum + (Number(ci?.item?.price ?? ci?.price) || 0) * (Number(ci?.quantity) || 1),
    0
  );
  const tax = country === 'Nigeria' ? 0 : subtotal * 0.05;
  const total = subtotal + tax;

  return {
    cart: {
      ...guestCart,
      items: updatedItems,
      subtotal,
      tax,
      total,
    },
    changed: true,
  };
};
