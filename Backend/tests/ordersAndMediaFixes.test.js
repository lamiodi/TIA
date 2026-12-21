import { jest } from '@jest/globals';

const mockSql = jest.fn();
mockSql.begin = jest.fn((callback) => callback(mockSql));

const mockInvalidateCache = jest.fn();
const mockCloudinaryUpload = jest.fn();
const mockCloudinaryUploadLarge = jest.fn();
const mockCloudinaryApiSignRequest = jest.fn(() => 'signed-hash-123');
const mockCloudinaryConfig = jest.fn();
const mockCloudinaryDestroy = jest.fn();

jest.unstable_mockModule('resend', () => ({
  __esModule: true,
  Resend: class MockResend {
    constructor() {
      this.emails = { send: jest.fn() };
    }
  },
}));

jest.unstable_mockModule('../db/index.js', () => ({
  __esModule: true,
  default: mockSql,
}));

jest.unstable_mockModule('../utils/apiCache.js', () => ({
  __esModule: true,
  invalidateCache: mockInvalidateCache,
  cacheMiddleware: () => (req, res, next) => next(),
}));

jest.unstable_mockModule('cloudinary', () => ({
  __esModule: true,
  v2: {
    config: mockCloudinaryConfig,
    uploader: {
      upload: mockCloudinaryUpload,
      upload_large: mockCloudinaryUploadLarge,
      destroy: mockCloudinaryDestroy,
    },
    utils: {
      api_sign_request: mockCloudinaryApiSignRequest,
    },
  },
}));

let getAllOrdersForAdmin;
let getCloudinaryUploadSignature;
let addVariantImages;
let addBundleImages;
let uploadVariantVideo;
let deleteVariantVideo;
let uploadBundleVideo;
let deleteBundleVideo;

describe('Orders Date & Media Upload Fixes', () => {
  let req;
  let res;

  beforeAll(async () => {
    const adminModule = await import('../controllers/adminController.js');
    getAllOrdersForAdmin = adminModule.getAllOrdersForAdmin;

    const invModule = await import('../controllers/inventoryController.js');
    getCloudinaryUploadSignature = invModule.getCloudinaryUploadSignature;
    addVariantImages = invModule.addVariantImages;
    addBundleImages = invModule.addBundleImages;
    uploadVariantVideo = invModule.uploadVariantVideo;
    deleteVariantVideo = invModule.deleteVariantVideo;
    uploadBundleVideo = invModule.uploadBundleVideo;
    deleteBundleVideo = invModule.deleteBundleVideo;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockSql.begin.mockImplementation((callback) => callback(mockSql));
    req = {
      body: {},
      params: {},
      query: {},
      files: undefined,
      file: undefined,
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
  });

  describe('1. getAllOrdersForAdmin returns created_at and order_date', () => {
    it('selects o.created_at alongside o.created_at AS order_date and preserves distinct dates', async () => {
      const orders = [
        {
          id: 10,
          created_at: '2026-12-18T12:00:00.000Z',
          order_date: '2026-12-18T12:00:00.000Z',
        },
        {
          id: 9,
          created_at: '2026-12-10T08:30:00.000Z',
          order_date: '2026-12-10T08:30:00.000Z',
        },
      ];
      mockSql.mockResolvedValueOnce(orders);

      await getAllOrdersForAdmin(req, res);

      const queryText = mockSql.mock.calls[0][0].join('');
      expect(queryText).toMatch(/o\.created_at\s*,/);
      expect(queryText).toMatch(/o\.created_at\s+AS\s+order_date/);
      expect(res.json).toHaveBeenCalledWith(orders);
      expect(res.json.mock.calls[0][0][0].created_at).not.toBe(
        res.json.mock.calls[0][0][1].created_at
      );
    });
  });

  describe('2. getCloudinaryUploadSignature', () => {
    const origCloud = process.env.CLOUDINARY_CLOUD_NAME;
    const origKey = process.env.CLOUDINARY_API_KEY;
    const origSecret = process.env.CLOUDINARY_API_SECRET;

    beforeEach(() => {
      process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
      process.env.CLOUDINARY_API_KEY = 'demo-key';
      process.env.CLOUDINARY_API_SECRET = 'demo-secret';
    });

    afterAll(() => {
      process.env.CLOUDINARY_CLOUD_NAME = origCloud;
      process.env.CLOUDINARY_API_KEY = origKey;
      process.env.CLOUDINARY_API_SECRET = origSecret;
    });

    it('returns signed payload with allow-listed folders for product image, bundle image, and video', () => {
      const cases = [
        { body: { resource_type: 'image', target: 'product-image' }, expectedFolder: 'product_images', expectedType: 'image' },
        { body: { resource_type: 'image', target: 'bundle-image' }, expectedFolder: 'bundle_images', expectedType: 'image' },
        { body: { resource_type: 'video', target: 'variant-video' }, expectedFolder: 'tia-products/videos', expectedType: 'video' },
        { body: { resource_type: 'video', target: 'bundle-video' }, expectedFolder: 'tia-products/videos', expectedType: 'video' },
        { body: { resource_type: 'image', target: 'untrusted-folder' }, expectedFolder: 'product_images', expectedType: 'image' },
      ];

      for (const c of cases) {
        req.body = c.body;
        res.json.mockClear();
        getCloudinaryUploadSignature(req, res);

        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({
            signature: 'signed-hash-123',
            timestamp: expect.any(Number),
            folder: c.expectedFolder,
            cloudName: 'demo-cloud',
            apiKey: 'demo-key',
            resourceType: c.expectedType,
          })
        );
      }
      expect(mockCloudinaryApiSignRequest).toHaveBeenCalledTimes(cases.length);
    });
  });

  describe('3. addVariantImages & addBundleImages', () => {
    it('accepts direct image_urls, sets first image primary when empty, and invalidates cache', async () => {
      req.params = { variantId: '55' };
      req.body = {
        image_urls: [
          'https://res.cloudinary.com/demo/image/upload/v1/a.jpg',
          'https://res.cloudinary.com/demo/image/upload/v1/b.jpg',
        ],
      };

      mockSql
        .mockResolvedValueOnce([{ count: 0, max_sort: -1 }])
        .mockResolvedValueOnce([{ id: 1, image_url: req.body.image_urls[0], is_primary: true }])
        .mockResolvedValueOnce([{ id: 2, image_url: req.body.image_urls[1], is_primary: false }]);

      await addVariantImages(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
      const firstInsertValues = mockSql.mock.calls[1].slice(1);
      const secondInsertValues = mockSql.mock.calls[2].slice(1);
      expect(firstInsertValues).toEqual(['55', req.body.image_urls[0], 0, true]);
      expect(secondInsertValues).toEqual(['55', req.body.image_urls[1], 1, false]);
    });

    it('returns HTTP 500 (not 201 images: []) when all multipart uploads fail', async () => {
      req.params = { variantId: '55' };
      req.files = [{ path: 'tmp/missing-file.jpg' }];

      mockSql.mockResolvedValueOnce([{ count: 1, max_sort: 0 }]);
      mockCloudinaryUpload.mockRejectedValueOnce(new Error('Cloudinary timeout'));

      await addVariantImages(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Failed to upload image(s)',
        details: 'Cloudinary timeout',
      });
      expect(mockInvalidateCache).not.toHaveBeenCalled();
    });

    it('supports direct image_urls for bundles and invalidates cache', async () => {
      req.params = { id: '7' };
      req.body = { image_urls: ['https://res.cloudinary.com/demo/image/upload/v1/bundle.jpg'] };

      mockSql
        .mockResolvedValueOnce([{ count: 2, max_sort: 1 }])
        .mockResolvedValueOnce([{ id: 99, image_url: req.body.image_urls[0], is_primary: false }]);

      await addBundleImages(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
      const insertValues = mockSql.mock.calls[1].slice(1);
      expect(insertValues).toEqual(['7', req.body.image_urls[0], 2, false]);
    });
  });

  describe('4. Video upload & delete invalidate cache', () => {
    it('uploadVariantVideo accepts direct video_url, updates variant + product, and invalidates cache', async () => {
      req.params = { variantId: '12' };
      req.body = { video_url: 'https://res.cloudinary.com/demo/video/upload/v1/v.mp4' };

      mockSql
        .mockResolvedValueOnce([{ id: 12, product_id: 3, video_url: req.body.video_url }])
        .mockResolvedValueOnce([]);

      await uploadVariantVideo(req, res);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          video_url: req.body.video_url,
          variantId: 12,
        })
      );
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
    });

    it('deleteVariantVideo re-syncs product video_url and invalidates cache', async () => {
      req.params = { variantId: '12' };

      mockSql
        .mockResolvedValueOnce([{ id: 12, product_id: 3, video_url: 'https://example.com/v.mp4' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await deleteVariantVideo(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Video deleted successfully',
      });
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
    });

    it('uploadBundleVideo and deleteBundleVideo update bundle and invalidate cache', async () => {
      req.params = { id: '9' };
      req.body = { video_url: 'https://res.cloudinary.com/demo/video/upload/v1/b.mp4' };

      mockSql.mockResolvedValueOnce([{ id: 9, video_url: req.body.video_url }]);
      await uploadBundleVideo(req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, video_url: req.body.video_url })
      );
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);

      mockInvalidateCache.mockClear();
      mockSql.mockResolvedValueOnce([]);
      await deleteBundleVideo(req, res);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Bundle video deleted successfully',
      });
      expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
    });
  });
});
