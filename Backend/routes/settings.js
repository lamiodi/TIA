// routes/settings.js
import express from 'express';
import { getSaleSettings } from '../controllers/saleSettingsController.js';

const router = express.Router();

// Public storefront setting. Served from memory, so it is deliberately not cached.
router.get('/sale', getSaleSettings);

export default router;
