import express from 'express';
import {
  getProducts,
  getBundles,
  getBundle,
  deleteProduct,
  deleteBundle,
  updateProduct,
  updateBundle,
  addBundleImages,
  deleteBundleImage,
  reorderBundleImages,
  addVariantImages,
  deleteVariantImage,
  reorderVariantImages,
  uploadVariantVideo,
  deleteVariantVideo,
  uploadBundleVideo,
  deleteBundleVideo,
  getCloudinaryUploadSignature,
} from '../controllers/inventoryController.js';
import upload from '../utils/multer.js';

const router = express.Router();

// ✅ Generate a signed Cloudinary upload payload for direct browser uploads
router.post('/cloudinary-signature', getCloudinaryUploadSignature);

// ✅ Get all products (for admin panel)
router.get('/products', getProducts);

// ✅ Get all bundles (for admin panel)
router.get('/bundles', getBundles);

// ✅ Get a single bundle by ID (with full image details)
router.get('/bundles/:id', getBundle);

// ✅ Delete a product by ID
router.delete('/products/:id', deleteProduct);

// ✅ Delete a bundle by ID
router.delete('/bundles/:id', deleteBundle);

// ✅ Update product (price + stock)
router.put('/products/:id', updateProduct);

// ✅ Update bundle (price, name, description, images)
router.put('/bundles/:id', updateBundle);

// ✅ Add images to a bundle (upload)
router.post('/bundles/:id/images', upload.array('images', 10), addBundleImages);

// ✅ Delete a single bundle image
router.delete('/bundles/:id/images/:imageId', deleteBundleImage);

// ✅ Reorder bundle images
router.put('/bundles/:id/images/reorder', reorderBundleImages);

// ✅ Add images to a product variant (upload)
router.post('/products/variants/:variantId/images', upload.array('images', 10), addVariantImages);

// ✅ Delete a single product variant image
router.delete('/products/images/:imageId', deleteVariantImage);

// ✅ Reorder product variant images
router.put('/products/variants/:variantId/images/reorder', reorderVariantImages);

// ✅ Upload/Update video for a product variant
router.post('/products/variants/:variantId/video', upload.single('video'), uploadVariantVideo);

// ✅ Delete video from a product variant
router.delete('/products/variants/:variantId/video', deleteVariantVideo);

// ✅ Upload/Update video for a bundle
router.post('/bundles/:id/video', upload.single('video'), uploadBundleVideo);

// ✅ Delete video from a bundle
router.delete('/bundles/:id/video', deleteBundleVideo);

export default router;