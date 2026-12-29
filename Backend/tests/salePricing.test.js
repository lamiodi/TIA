import { jest } from '@jest/globals';
import * as backendSalePricing from '../utils/salePricing.js';
import * as frontendSalePricing from '../../Frontend/src/utils/salePricing.js';

const mockSql = jest.fn();
mockSql.begin = jest.fn((callback) => callback(mockSql));

jest.unstable_mockModule('../db/index.js', () => ({
  __esModule: true,
  default: mockSql,
}));

jest.unstable_mockModule('../utils/emailService.js', () => ({
  __esModule: true,
  sendAdminDeliveryFeeNotification: jest.fn(),
  sendResetEmail: jest.fn(),
}));

let getShopAll;
let getProductById;
let getSiblingBundle;
let addToCart;
let getCart;
let createOrder;

describe('Dynamic 20% Off Storefront Sale', () => {
  let req;
  let res;

  beforeAll(async () => {
    const shopModule = await import('../controllers/shop/getShopAll.js');
    getShopAll = shopModule.getShopAll;

    const productModule = await import('../controllers/productController.js');
    getProductById = productModule.getProductById;
    getSiblingBundle = productModule.getSiblingBundle;

    const cartModule = await import('../controllers/cartController.js');
    addToCart = cartModule.addToCart;
    getCart = cartModule.getCart;

    const orderModule = await import('../controllers/orderController.js');
    createOrder = orderModule.createOrder;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockSql.begin.mockImplementation((callback) => callback(mockSql));
    req = { body: {}, query: {}, params: {}, headers: {} };
    res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    // Sections 1-5 cover the sale being on; section 6 switches it off.
    backendSalePricing.setSaleActive(true);
    frontendSalePricing.setSaleActive(true);
  });

  afterEach(() => {
    backendSalePricing.setSaleActive(false);
    frontendSalePricing.setSaleActive(false);
  });

  const normalize = (str) => str.replace(/\s+/g, ' ').trim();

  describe('1. Utility parity, rounding, and exclusions', () => {
    it('keeps backend and frontend salePricing helpers aligned', () => {
      expect(backendSalePricing.isSaleActive()).toBe(true);
      expect(frontendSalePricing.isSaleActive()).toBe(true);
      expect(backendSalePricing.SALE_DISCOUNT_PERCENT).toBe(20);
      expect(frontendSalePricing.SALE_DISCOUNT_PERCENT).toBe(20);

      for (const [base, expected] of [
        [59999, 47999],
        [50000, 40000],
        [98000, 78400],
        [0, 0],
      ]) {
        expect(backendSalePricing.applySaleDiscount(base)).toBe(expected);
        expect(frontendSalePricing.applySaleDiscount(base)).toBe(expected);
      }
    });

    it('excludes sold-out items, pre-orders, and gift cards from discount', () => {
      expect(backendSalePricing.getSalePricing(50000)).toEqual({
        price: 40000,
        original_price: 50000,
        discount_percentage: 20,
        is_on_sale: true,
      });

      for (const opts of [
        { isSoldOut: true },
        { isPreorder: true },
        { isGiftCard: true },
      ]) {
        expect(backendSalePricing.getSalePricing(50000, opts)).toEqual({
          price: 50000,
          original_price: 50000,
          discount_percentage: 0,
          is_on_sale: false,
        });
        expect(frontendSalePricing.getSalePricing(50000, opts)).toEqual({
          price: 50000,
          original_price: 50000,
          discount_percentage: 0,
          is_on_sale: false,
        });
      }
    });
  });

  describe('2. getShopAll sale pricing', () => {
    const mockProducts = [
      {
        product_id: 1,
        variant_id: 101,
        variant_name: 'In-Stock Tee',
        price: 50000,
        primary_image: 'img1',
        color_name: 'Black',
        category: 'Gymwear',
        gender: 'Unisex',
        created_at: '2026-12-10T00:00:00Z',
        is_new_release: false,
        allow_preorder: false,
        sizes: [{ stock_quantity: 5 }],
      },
      {
        product_id: 2,
        variant_id: 102,
        variant_name: 'Sold Out Tee',
        price: 50000,
        primary_image: 'img2',
        color_name: 'White',
        category: 'Gymwear',
        gender: 'Unisex',
        created_at: '2026-12-11T00:00:00Z',
        is_new_release: false,
        allow_preorder: false,
        sizes: [{ stock_quantity: 0 }],
      },
      {
        product_id: 3,
        variant_id: 103,
        variant_name: 'Preorder Tee',
        price: 50000,
        primary_image: 'img3',
        color_name: 'Grey',
        category: 'Gymwear',
        gender: 'Unisex',
        created_at: '2026-12-12T00:00:00Z',
        is_new_release: true,
        allow_preorder: true,
        sizes: [{ stock_quantity: 0 }],
      },
    ];

    const mockBundles = [
      {
        id: 10,
        name: 'In-Stock 5-in-1',
        price: 98000,
        image: 'b1',
        bundle_types: ['5-in-1'],
        category: 'Briefs',
        gender: 'Male',
        created_at: '2026-12-09T00:00:00Z',
        is_new_release: false,
        allow_preorder: false,
        total_stock: 12,
      },
      {
        id: 11,
        name: 'Sold Out 3-in-1',
        price: 59999,
        image: 'b2',
        bundle_types: ['3-in-1'],
        category: 'Briefs',
        gender: 'Male',
        created_at: '2026-12-08T00:00:00Z',
        is_new_release: false,
        allow_preorder: false,
        total_stock: 0,
      },
    ];

    const runShopAll = async () => {
      req.query = { category: 'all' };

      mockSql.mockImplementation((strings) => {
        const q = strings.join('');
        if (q.includes('FROM products p')) return Promise.resolve(mockProducts);
        if (q.includes('FROM bundles b') || q.includes('GROUP BY b.id')) return Promise.resolve(mockBundles);
        return Promise.resolve([]);
      });

      await getShopAll(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      return Object.fromEntries(res.json.mock.calls[0][0].map((i) => [i.name, i]));
    };

    it('applies 20% off to in-stock products/bundles and excludes sold-out and preorder items', async () => {
      const byName = await runShopAll();

      expect(byName['In-Stock Tee']).toMatchObject({
        price: 40000,
        original_price: 50000,
        discount_percentage: 20,
        is_on_sale: true,
        is_sold_out: false,
      });
      expect(byName['Sold Out Tee']).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
        is_sold_out: true,
      });
      expect(byName['Preorder Tee']).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
        is_sold_out: false,
      });
      expect(byName['In-Stock 5-in-1']).toMatchObject({
        price: 78400,
        original_price: 98000,
        discount_percentage: 20,
        is_on_sale: true,
        is_sold_out: false,
      });
      expect(byName['Sold Out 3-in-1']).toMatchObject({
        price: 59999,
        original_price: 59999,
        discount_percentage: 0,
        is_on_sale: false,
        is_sold_out: true,
      });
    });
  });

  describe('3. getProductById & getSiblingBundle', () => {
    it('discounts in-stock products and does not discount all-sold-out products', async () => {
      req.params = { id: '5' };
      req.query = { type: 'product' };

      mockSql.mockResolvedValueOnce([
        {
          id: 5,
          name: 'In-Stock Product',
          price: 50000,
          allow_preorder: false,
          variants: [{ variant_id: 1, sizes: [{ size_id: 1, size_name: 'M', stock_quantity: 2 }] }],
        },
      ]);

      await getProductById(req, res);
      expect(res.json).toHaveBeenCalledWith({
        type: 'product',
        data: expect.objectContaining({
          price: 40000,
          original_price: 50000,
          discount_percentage: 20,
          is_on_sale: true,
          is_sold_out: false,
        }),
      });

      res.json.mockClear();
      mockSql.mockResolvedValueOnce([
        {
          id: 6,
          name: 'Sold Out Product',
          price: 50000,
          allow_preorder: false,
          variants: [{ variant_id: 2, sizes: [{ size_id: 1, size_name: 'M', stock_quantity: 0 }] }],
        },
      ]);

      await getProductById(req, res);
      expect(res.json).toHaveBeenCalledWith({
        type: 'product',
        data: expect.objectContaining({
          price: 50000,
          original_price: 50000,
          discount_percentage: 0,
          is_on_sale: false,
          is_sold_out: true,
        }),
      });
    });

    it('discounts in-stock sibling bundle and excludes sold-out sibling bundle', async () => {
      req.params = { id: '10' };
      req.query = { targetType: '5-in-1' };

      mockSql
        .mockResolvedValueOnce([{ product_id: 1 }])
        .mockResolvedValueOnce([
          { id: 12, price: 98000, bundle_type: '5-in-1', total_stock: 4, images: [] },
        ]);

      await getSiblingBundle(req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 12,
          price: 78400,
          original_price: 98000,
          discount_percentage: 20,
          is_on_sale: true,
          is_sold_out: false,
        })
      );

      res.json.mockClear();
      mockSql
        .mockResolvedValueOnce([{ product_id: 1 }])
        .mockResolvedValueOnce([
          { id: 13, price: 98000, bundle_type: '5-in-1', total_stock: 0, images: [] },
        ]);

      await getSiblingBundle(req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 13,
          price: 98000,
          original_price: 98000,
          discount_percentage: 0,
          is_on_sale: false,
          is_sold_out: true,
        })
      );
    });
  });

  describe('4. cartController sale pricing', () => {
    const insertedCartPrice = () => {
      const insertCall = mockSql.mock.calls.find((c) => c[0].join('?').includes('INSERT INTO cart_items'));
      expect(insertCall).toBeDefined();
      return insertCall.slice(1);
    };

    const mockAddSingleProduct = () => {
      req.body = {
        user_id: 1,
        product_type: 'single',
        variant_id: 101,
        size_id: 201,
        quantity: 1,
      };

      mockSql.mockImplementation((strings) => {
        const q = normalize(strings.join('?'));
        if (q.includes('SELECT id FROM cart')) return Promise.resolve([{ id: 500 }]);
        if (q.includes('SELECT pv.id, p.base_price, vs.stock_quantity, p.allow_preorder')) {
          return Promise.resolve([{ id: 101, base_price: 50000, stock_quantity: 5, allow_preorder: false }]);
        }
        if (q.includes('SELECT c.color_name AS color_name')) {
          return Promise.resolve([{ color_name: 'Black', size_name: 'M' }]);
        }
        if (q.includes('SELECT p.name, p.category')) {
          return Promise.resolve([{ name: 'Tee', category: 'Gymwear' }]);
        }
        if (q.includes('SELECT id, quantity FROM cart_items')) return Promise.resolve([]);
        if (q.includes('INSERT INTO cart_items')) return Promise.resolve([{ id: 1001 }]);
        if (q.includes('SELECT COALESCE(SUM')) return Promise.resolve([{ subtotal: 40000 }]);
        if (q.includes('SELECT id, total FROM cart WHERE id')) return Promise.resolve([{ id: 500, total: 40000 }]);
        if (q.includes('SELECT ci.id') && q.includes('UNION ALL')) {
          return Promise.resolve([
            {
              id: 1001,
              quantity: 1,
              is_preorder: false,
              db_base_price: 50000,
              item: { id: 101, name: 'Tee', price: 40000, is_product: true, stock_quantity: 5 },
            },
          ]);
        }
        return Promise.resolve([]);
      });
    };

    const mockAddBundle = () => {
      req.body = {
        user_id: 1,
        product_type: 'bundle',
        bundle_id: 10,
        quantity: 1,
        items: [
          { variant_id: 1, size_id: 1 },
          { variant_id: 2, size_id: 1 },
          { variant_id: 3, size_id: 1 },
          { variant_id: 4, size_id: 1 },
          { variant_id: 5, size_id: 1 },
        ],
      };

      mockSql.mockImplementation((strings) => {
        const q = normalize(strings.join('?'));
        if (q.includes('SELECT id FROM cart')) return Promise.resolve([{ id: 500 }]);
        if (q.includes('SELECT b.bundle_price, b.bundle_type, b.product_id')) {
          return Promise.resolve([{ bundle_price: 98000, bundle_type: '5-in-1', product_id: 1 }]);
        }
        if (q.includes('SELECT vs.stock_quantity, p.allow_preorder')) {
          return Promise.resolve([{ stock_quantity: 10, allow_preorder: false }]);
        }
        if (q.includes('SELECT id, quantity FROM cart_items WHERE cart_id')) return Promise.resolve([]);
        if (q.includes('INSERT INTO cart_items')) return Promise.resolve([{ id: 2001 }]);
        if (q.includes('INSERT INTO cart_bundle_items')) return Promise.resolve([]);
        if (q.includes('SELECT COALESCE(SUM')) return Promise.resolve([{ subtotal: 78400 }]);
        if (q.includes('SELECT id, total FROM cart WHERE id')) return Promise.resolve([{ id: 500, total: 78400 }]);
        if (q.includes('SELECT ci.id') && q.includes('UNION ALL')) {
          return Promise.resolve([
            {
              id: 2001,
              quantity: 1,
              is_preorder: false,
              db_base_price: 98000,
              item: { id: 10, name: '5-in-1 Bundle', price: 78400, is_product: false },
            },
          ]);
        }
        return Promise.resolve([]);
      });
    };

    it('adds in-stock single product at 20% off', async () => {
      mockAddSingleProduct();

      await addToCart(req, res);

      expect(insertedCartPrice()).toContain(40000);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json.mock.calls[0][0].items[0].item).toMatchObject({
        price: 40000,
        original_price: 50000,
        discount_percentage: 20,
        is_on_sale: true,
      });
    });

    it('adds in-stock bundle at 20% off its own bundle_price', async () => {
      mockAddBundle();

      await addToCart(req, res);

      expect(insertedCartPrice()).toContain(78400);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('reconciles getCart items dynamically for in-stock vs preorder rows', async () => {
      req.params = { userId: '1' };

      mockSql.mockImplementation((strings) => {
        const q = normalize(strings.join('?'));
        if (q.includes('SELECT id, total FROM cart')) return Promise.resolve([{ id: 500, total: 55000 }]);
        if (q.includes('SELECT ci.id') && q.includes('UNION ALL')) {
          return Promise.resolve([
            {
              id: 1,
              quantity: 1,
              is_preorder: false,
              db_base_price: 50000,
              item: { id: 101, name: 'In-Stock Tee', price: 50000, is_product: true, stock_quantity: 5 },
            },
            {
              id: 2,
              quantity: 1,
              is_preorder: true,
              db_base_price: 10000,
              item: { id: 102, name: 'Preorder Tee', price: 5000, is_product: true, stock_quantity: 0 },
            },
          ]);
        }
        return Promise.resolve([]);
      });

      await getCart(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const payload = res.json.mock.calls[0][0];
      expect(payload.subtotal).toBe(45000);
      expect(payload.items[0].item).toMatchObject({
        price: 40000,
        original_price: 50000,
        discount_percentage: 20,
        is_on_sale: true,
      });
      expect(payload.items[1].item).toMatchObject({
        price: 5000,
        original_price: 10000,
        discount_percentage: 0,
        is_on_sale: false,
      });
    });
  });

  const buildOrderBody = (items, itemSubtotal, ref) => ({
    user_id: 1,
    address_id: 10,
    billing_address_id: 10,
    cart_id: 500,
    total: itemSubtotal + 4000,
    discount: 0,
    delivery_option: 'standard',
    shipping_method_id: 1,
    shipping_cost: 4000,
    payment_method: 'card',
    currency: 'NGN',
    reference: ref,
    exchange_rate: 1,
    base_currency_total: itemSubtotal + 4000,
    converted_total: itemSubtotal + 4000,
    items,
  });

  const mockOrderBase = ({ basePrice = 50000, bundlePrice = 98000, stock = 5 } = {}) => {
    mockSql.mockImplementation((strings) => {
      const q = normalize(strings.join('?'));
      if (q.includes('SELECT id, payment_status, status FROM orders WHERE reference')) return Promise.resolve([]);
      if (q.includes('FROM users WHERE id =')) {
        return Promise.resolve([{ id: 1, first_name: 'A', last_name: 'B', is_temporary: false, first_order: false, email: 'a@b.com' }]);
      }
      if (q.includes('FROM addresses WHERE id =')) {
        return Promise.resolve([{ id: 10, country: 'Nigeria', address_line_1: 'Street', city: 'Lagos', state: 'Lagos', zip_code: '100001' }]);
      }
      if (q.includes('SELECT first_name, last_name, email FROM users')) {
        return Promise.resolve([{ first_name: 'A', last_name: 'B', email: 'a@b.com' }]);
      }
      if (q.includes('INSERT INTO billing_addresses')) return Promise.resolve([{ id: 20 }]);
      if (q.includes('FROM cart WHERE id =')) return Promise.resolve([{ id: 500 }]);
      if (q.includes('SELECT pv.id, p.name')) {
        return Promise.resolve([{ id: 101, name: 'Tee', base_price: basePrice, color_name: 'Black', size_name: 'M', image_url: 'img', allow_preorder: false }]);
      }
      if (q.includes('SELECT b.id, b.name, b.bundle_price')) {
        return Promise.resolve([{ id: 10, name: '3-in-1 Bundle', bundle_price: bundlePrice, bundle_type: '3-in-1', image_url: 'bimg' }]);
      }
      if (q.includes('SELECT pv.id AS variant_id, pv.product_id')) {
        return Promise.resolve([{ variant_id: 1, product_id: 1, product_name: 'Boxer', color_name: 'Black', size_name: 'M', image_url: 'i', allow_preorder: false }]);
      }
      if (q.includes('SELECT stock_quantity FROM variant_sizes')) return Promise.resolve([{ stock_quantity: stock }]);
      if (q.includes('INSERT INTO orders')) return Promise.resolve([{ id: 777 }]);
      if (q.includes('UPDATE variant_sizes')) return Promise.resolve([{ stock_quantity: stock - 1 }]);
      return Promise.resolve([]);
    });
  };

  describe('5. orderController sale price validation', () => {
    it('accepts 20% off price for in-stock single product', async () => {
      mockOrderBase({ basePrice: 50000, stock: 5 });
      req.body = buildOrderBody(
        [{ variant_id: 101, size_id: 201, quantity: 1, price: 40000, is_preorder: false, size_name: 'M' }],
        40000,
        'ORD-SALE-1'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('rejects un-discounted full price for in-stock single product', async () => {
      mockOrderBase({ basePrice: 50000, stock: 5 });
      req.body = buildOrderBody(
        [{ variant_id: 101, size_id: 201, quantity: 1, price: 50000, is_preorder: false, size_name: 'M' }],
        50000,
        'ORD-SALE-2'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.stringContaining('Price mismatch') })
      );
    });

    it('accepts 20% off price for in-stock bundle', async () => {
      mockOrderBase({ bundlePrice: 59999, stock: 5 });
      req.body = buildOrderBody(
        [
          {
            bundle_id: 10,
            quantity: 1,
            price: 47999,
            is_preorder: false,
            bundle_items: [
              { variant_id: 1, size_id: 1 },
              { variant_id: 2, size_id: 1 },
              { variant_id: 3, size_id: 1 },
            ],
          },
        ],
        47999,
        'ORD-SALE-3'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('6. Sale switched off (admin toggle)', () => {
    beforeEach(() => {
      backendSalePricing.setSaleActive(false);
      frontendSalePricing.setSaleActive(false);
    });

    it('prices every item at full price in both helpers', () => {
      const fullPrice = { price: 50000, original_price: 50000, discount_percentage: 0, is_on_sale: false };
      expect(backendSalePricing.getSalePricing(50000)).toEqual(fullPrice);
      expect(frontendSalePricing.getSalePricing(50000)).toEqual(fullPrice);
      expect(backendSalePricing.getEffectivePrice(98000)).toBe(98000);
      expect(frontendSalePricing.getSalePricing(50000, { isGiftCard: true })).toEqual(fullPrice);
    });

    it('getShopAll lists in-stock products/bundles at full price', async () => {
      req.query = { category: 'all' };

      mockSql.mockImplementation((strings) => {
        const q = strings.join('');
        if (q.includes('FROM products p')) {
          return Promise.resolve([
            {
              product_id: 1,
              variant_id: 101,
              variant_name: 'In-Stock Tee',
              price: 50000,
              category: 'Gymwear',
              sizes: [{ stock_quantity: 5 }],
            },
          ]);
        }
        if (q.includes('FROM bundles b') || q.includes('GROUP BY b.id')) {
          return Promise.resolve([
            { id: 10, name: 'In-Stock 5-in-1', price: 98000, bundle_types: ['5-in-1'], total_stock: 12 },
          ]);
        }
        return Promise.resolve([]);
      });

      await getShopAll(req, res);

      const byName = Object.fromEntries(res.json.mock.calls[0][0].map((i) => [i.name, i]));
      expect(byName['In-Stock Tee']).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
        is_sold_out: false,
      });
      expect(byName['In-Stock 5-in-1']).toMatchObject({
        price: 98000,
        original_price: 98000,
        discount_percentage: 0,
        is_on_sale: false,
        is_sold_out: false,
      });
    });

    it('getProductById and getSiblingBundle return full price for in-stock items', async () => {
      req.params = { id: '5' };
      req.query = { type: 'product' };
      mockSql.mockResolvedValueOnce([
        {
          id: 5,
          name: 'In-Stock Product',
          price: 50000,
          allow_preorder: false,
          variants: [{ variant_id: 1, sizes: [{ size_id: 1, size_name: 'M', stock_quantity: 2 }] }],
        },
      ]);

      await getProductById(req, res);
      expect(res.json).toHaveBeenCalledWith({
        type: 'product',
        data: expect.objectContaining({
          price: 50000,
          original_price: 50000,
          discount_percentage: 0,
          is_on_sale: false,
          is_sold_out: false,
        }),
      });

      res.json.mockClear();
      req.query = { targetType: '5-in-1' };
      mockSql
        .mockResolvedValueOnce([{ product_id: 1 }])
        .mockResolvedValueOnce([
          { id: 12, price: 98000, bundle_type: '5-in-1', total_stock: 4, images: [] },
        ]);

      await getSiblingBundle(req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 12,
          price: 98000,
          original_price: 98000,
          discount_percentage: 0,
          is_on_sale: false,
          is_sold_out: false,
        })
      );
    });

    it('addToCart stores full price for in-stock products and bundles', async () => {
      req.body = {
        user_id: 1,
        product_type: 'single',
        variant_id: 101,
        size_id: 201,
        quantity: 1,
      };
      mockSql.mockImplementation((strings) => {
        const q = normalize(strings.join('?'));
        if (q.includes('SELECT id FROM cart')) return Promise.resolve([{ id: 500 }]);
        if (q.includes('SELECT pv.id, p.base_price, vs.stock_quantity, p.allow_preorder')) {
          return Promise.resolve([{ id: 101, base_price: 50000, stock_quantity: 5, allow_preorder: false }]);
        }
        if (q.includes('SELECT c.color_name AS color_name')) {
          return Promise.resolve([{ color_name: 'Black', size_name: 'M' }]);
        }
        if (q.includes('SELECT p.name, p.category')) {
          return Promise.resolve([{ name: 'Tee', category: 'Gymwear' }]);
        }
        if (q.includes('SELECT id, quantity FROM cart_items')) return Promise.resolve([]);
        if (q.includes('INSERT INTO cart_items')) return Promise.resolve([{ id: 1001 }]);
        if (q.includes('SELECT COALESCE(SUM')) return Promise.resolve([{ subtotal: 50000 }]);
        if (q.includes('SELECT id, total FROM cart WHERE id')) return Promise.resolve([{ id: 500, total: 50000 }]);
        if (q.includes('SELECT ci.id') && q.includes('UNION ALL')) {
          return Promise.resolve([
            {
              id: 1001,
              quantity: 1,
              is_preorder: false,
              db_base_price: 50000,
              item: { id: 101, name: 'Tee', price: 50000, is_product: true, stock_quantity: 5 },
            },
          ]);
        }
        return Promise.resolve([]);
      });

      await addToCart(req, res);

      const insertCall = mockSql.mock.calls.find((c) => c[0].join('?').includes('INSERT INTO cart_items'));
      expect(insertCall.slice(1)).toContain(50000);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json.mock.calls[0][0].items[0].item).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
      });
    });

    it('getCart reconciles in-stock rows at full price and leaves preorder deposits alone', async () => {
      req.params = { userId: '1' };

      mockSql.mockImplementation((strings) => {
        const q = normalize(strings.join('?'));
        if (q.includes('SELECT id, total FROM cart')) return Promise.resolve([{ id: 500, total: 55000 }]);
        if (q.includes('SELECT ci.id') && q.includes('UNION ALL')) {
          return Promise.resolve([
            {
              id: 1,
              quantity: 1,
              is_preorder: false,
              db_base_price: 50000,
              item: { id: 101, name: 'In-Stock Tee', price: 40000, is_product: true, stock_quantity: 5 },
            },
            {
              id: 2,
              quantity: 1,
              is_preorder: true,
              db_base_price: 10000,
              item: { id: 102, name: 'Preorder Tee', price: 5000, is_product: true, stock_quantity: 0 },
            },
          ]);
        }
        return Promise.resolve([]);
      });

      await getCart(req, res);

      const payload = res.json.mock.calls[0][0];
      expect(payload.subtotal).toBe(55000);
      expect(payload.items[0].item).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
      });
      expect(payload.items[1].item).toMatchObject({
        price: 5000,
        original_price: 10000,
        discount_percentage: 0,
        is_on_sale: false,
      });
    });

    it('createOrder accepts full price and rejects the 20% off price', async () => {
      mockOrderBase({ basePrice: 50000, stock: 5 });
      req.body = buildOrderBody(
        [{ variant_id: 101, size_id: 201, quantity: 1, price: 50000, is_preorder: false, size_name: 'M' }],
        50000,
        'ORD-OFF-1'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(201);

      mockSql.mockReset();
      mockSql.begin.mockImplementation((callback) => callback(mockSql));
      res.status.mockClear();
      res.json.mockClear();
      mockOrderBase({ basePrice: 50000, stock: 5 });
      req.body = buildOrderBody(
        [{ variant_id: 101, size_id: 201, quantity: 1, price: 40000, is_preorder: false, size_name: 'M' }],
        40000,
        'ORD-OFF-2'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.stringContaining('Price mismatch') })
      );
    });

    it('createOrder accepts full price for an in-stock bundle', async () => {
      mockOrderBase({ bundlePrice: 59999, stock: 5 });
      req.body = buildOrderBody(
        [
          {
            bundle_id: 10,
            quantity: 1,
            price: 59999,
            is_preorder: false,
            bundle_items: [
              { variant_id: 1, size_id: 1 },
              { variant_id: 2, size_id: 1 },
              { variant_id: 3, size_id: 1 },
            ],
          },
        ],
        59999,
        'ORD-OFF-3'
      );

      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('7. reconcileGuestCartSalePricing (guest carts)', () => {
    const tee = (itemOverrides = {}, lineOverrides = {}) => ({
      id: 1,
      quantity: 1,
      is_preorder: false,
      price: 50000,
      item: {
        id: 101,
        name: 'Tee',
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
        is_product: true,
        stock_quantity: 5,
        ...itemOverrides,
      },
      ...lineOverrides,
    });

    const cartWith = (...items) => {
      const subtotal = items.reduce((sum, ci) => sum + ci.price * ci.quantity, 0);
      return { items, subtotal, tax: 0, total: subtotal };
    };

    it('discounts items bought before the sale once it is switched on', () => {
      frontendSalePricing.setSaleActive(true);

      const { cart, changed } = frontendSalePricing.reconcileGuestCartSalePricing(
        cartWith(tee({}, { quantity: 2 })),
        'Nigeria'
      );

      expect(changed).toBe(true);
      expect(cart.items[0]).toMatchObject({ price: 40000, quantity: 2 });
      expect(cart.items[0].item).toMatchObject({
        price: 40000,
        original_price: 50000,
        discount_percentage: 20,
        is_on_sale: true,
      });
      expect(cart).toMatchObject({ subtotal: 80000, tax: 0, total: 80000 });
    });

    it('reverts items bought during the sale once it is switched off', () => {
      frontendSalePricing.setSaleActive(false);

      const { cart, changed } = frontendSalePricing.reconcileGuestCartSalePricing(
        cartWith(tee({ price: 40000, is_on_sale: true, discount_percentage: 20 }))
      );

      expect(changed).toBe(true);
      expect(cart.items[0].price).toBe(50000);
      expect(cart.items[0].item).toMatchObject({
        price: 50000,
        original_price: 50000,
        discount_percentage: 0,
        is_on_sale: false,
      });
      expect(cart.total).toBe(50000);
    });

    it('does not double-discount an item whose stored price is already discounted', () => {
      frontendSalePricing.setSaleActive(true);

      const { cart } = frontendSalePricing.reconcileGuestCartSalePricing(
        cartWith(tee({ price: 40000, is_on_sale: undefined }))
      );

      expect(cart.items[0].price).toBe(40000);
      expect(cart.items[0].item.original_price).toBe(50000);
    });

    it('leaves sold-out and pre-order items untouched while the sale is on', () => {
      frontendSalePricing.setSaleActive(true);

      const soldOut = tee({ stock_quantity: 0 });
      const preorder = tee({}, { id: 2, is_preorder: true });
      const { cart, changed } = frontendSalePricing.reconcileGuestCartSalePricing(cartWith(soldOut, preorder));

      expect(changed).toBe(false);
      expect(cart.items[0].price).toBe(50000);
      expect(cart.items[1].price).toBe(50000);
    });

    it('is a no-op when nothing needs to change', () => {
      frontendSalePricing.setSaleActive(false);

      const guestCart = cartWith(tee());
      const result = frontendSalePricing.reconcileGuestCartSalePricing(guestCart);

      expect(result.changed).toBe(false);
      expect(result.cart).toBe(guestCart);
    });
  });
});
