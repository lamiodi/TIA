import express from 'express';
import {
  createDiscount,
  getDiscounts,
  updateDiscount,
  deleteDiscount,
  validateCoupon
} from '../controllers/adminDiscountController.js';
import { 
  getAllUsersForAdmin, 
  getUserAddresses, 
  getUserOrders, 
  getAllOrdersForAdmin, 
  updateOrderStatus, 
  setDeliveryFee,
  markDeliveryFeePaid,
  getOrderItemsForAdmin,
  getOrderBundleItemsForAdmin,
  getOrderShippingAddress,
  getOrderBillingAddress,
  getCompleteOrderDetails, 
  deleteOrder,
  getAnalyticsData,

} from '../controllers/adminController.js';
import { authenticateToken, requireAdmin } from '../middleware/authMiddleware.js';
import { getMonthlyRecord, isValidMonth } from '../utils/monthlyRecord.js';
import { updateSaleSettings } from '../controllers/saleSettingsController.js';

const router = express.Router();

// All admin routes require authentication and admin privileges
router.get('/analytics', authenticateToken, requireAdmin, getAnalyticsData);
router.get('/users', authenticateToken, requireAdmin, getAllUsersForAdmin); // Get all users for admin
router.get('/addresses/user/:userId', authenticateToken, requireAdmin, getUserAddresses); // Get all addresses for a specific user
router.get('/orders/user/:userId', authenticateToken, requireAdmin, getUserOrders); // Get all orders for a specific user
router.get('/orders', authenticateToken, requireAdmin, getAllOrdersForAdmin); // Get all orders for admin
router.get('/orders/complete/:orderId', authenticateToken, requireAdmin, getCompleteOrderDetails); // Get complete order details
router.get('/orders/:orderId/items', authenticateToken, requireAdmin, getOrderItemsForAdmin); // Get order items for admin
router.get('/orders/:orderId/bundle-items', authenticateToken, requireAdmin, getOrderBundleItemsForAdmin); // Get order bundle items for admin 
router.get('/orders/:orderId/shipping-address', authenticateToken, requireAdmin, getOrderShippingAddress); // Get order shipping address for admin
router.get('/orders/:orderId/billing-address', authenticateToken, requireAdmin, getOrderBillingAddress); // Get order billing address for admin
router.put('/orders/:orderId/status', authenticateToken, requireAdmin, updateOrderStatus); // Update order status
router.delete('/orders/:orderId', authenticateToken, requireAdmin, deleteOrder); // Delete an order by ID
router.put('/orders/:orderId/delivery-fee', authenticateToken, requireAdmin, setDeliveryFee);
router.put('/orders/:orderId/delivery-fee/paid', authenticateToken, requireAdmin, markDeliveryFeePaid);


// Monthly orders record as a PDF, e.g. /monthly-record?month=2026-12
router.get('/monthly-record', authenticateToken, requireAdmin, async (req, res) => {
  const { month } = req.query;
  if (!isValidMonth(month)) return res.status(400).json({ error: 'Month must look like 2026-12' });
  try {
    const pdf = await getMonthlyRecord(month);
    res.type('application/pdf').attachment(`TiaBrand-orders-${month}.pdf`).send(Buffer.from(pdf));
  } catch (err) {
    console.error('Monthly record error:', err.message);
    res.status(500).json({ error: 'Failed to create the monthly record' });
  }
});

// Discount management routes
router.post('/discounts', authenticateToken, requireAdmin, createDiscount);
router.get('/discounts', authenticateToken, requireAdmin, getDiscounts);
router.put('/discounts/:id', authenticateToken, requireAdmin, updateDiscount);
router.delete('/discounts/:id', authenticateToken, requireAdmin, deleteDiscount);
// Public route for coupon validation (no admin required)
router.post('/discounts/validate', validateCoupon);

// Storewide sale toggle
router.put('/sale-settings', authenticateToken, requireAdmin, updateSaleSettings);




export default router;