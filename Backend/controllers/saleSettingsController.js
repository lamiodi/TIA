import { invalidateCache } from '../utils/apiCache.js';
import { SALE_DISCOUNT_PERCENT, isSaleActive } from '../utils/salePricing.js';
import { updateSaleActive } from '../utils/saleSettings.js';

const currentSettings = () => ({
  sale_active: isSaleActive(),
  discount_percentage: SALE_DISCOUNT_PERCENT,
});

// Public: current sale state for the storefront
export const getSaleSettings = (req, res) => {
  res.json(currentSettings());
};

// Admin: turn the storewide sale on or off
export const updateSaleSettings = async (req, res) => {
  const { sale_active } = req.body || {};

  if (typeof sale_active !== 'boolean') {
    return res.status(400).json({ error: 'sale_active must be a boolean' });
  }

  try {
    await updateSaleActive(sale_active);

    // Cached GET responses (shop-all, product detail, sibling bundle) have the
    // previous prices baked in, so drop them.
    invalidateCache();

    res.json(currentSettings());
  } catch (error) {
    console.error('Error updating sale settings:', error);
    res.status(500).json({ error: 'Error updating sale settings' });
  }
};
