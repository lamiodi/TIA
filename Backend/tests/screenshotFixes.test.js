import { jest } from '@jest/globals';
import * as backendShippingRates from '../utils/shippingRates.js';
import * as frontendShippingRates from '../../Frontend/src/utils/shippingRates.js';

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

let createTemporaryUser;
let getShopAll;
let createOrder;

describe('Screenshot Fixes Verification', () => {
  let req;
  let res;

  beforeAll(async () => {
    const authModule = await import('../controllers/authController.js');
    createTemporaryUser = authModule.createTemporaryUser;

    const shopModule = await import('../controllers/shop/getShopAll.js');
    getShopAll = shopModule.getShopAll;

    const orderModule = await import('../controllers/orderController.js');
    createOrder = orderModule.createOrder;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockSql.begin.mockImplementation((callback) => callback(mockSql));

    req = {
      body: {},
      query: {},
      params: {},
      headers: {},
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
  });

  describe('1. Flat $45 International Shipping Rates', () => {
    it('returns 0 for Nigeria/empty and 45 for all international destinations on both backend and frontend', () => {
      const cases = [
        ['Nigeria', 0],
        ['nigeria', 0],
        ['', 0],
        ['United Kingdom', 45],
        ['United States', 45],
        ['Ghana', 45],
        ['Australia', 45],
        ['Atlantis', 45],
      ];

      for (const [country, expected] of cases) {
        expect(backendShippingRates.getInternationalShippingUSD(country)).toBe(expected);
        expect(frontendShippingRates.getInternationalShippingUSD(country)).toBe(expected);
      }

      expect(backendShippingRates.FLAT_INTERNATIONAL_SHIPPING_USD).toBe(45);
      expect(frontendShippingRates.FLAT_INTERNATIONAL_SHIPPING_USD).toBe(45);
    });
  });

  describe('2. createTemporaryUser duplicate email & race handling', () => {
    it('creates a new temporary user (201) with lowercased email', async () => {
      req.body = {
        name: '  Jane   Doe  ',
        email: '  Jane.Doe@Example.COM ',
        phone_number: ' +447700900123 ',
      };

      const createdUser = {
        id: 42,
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'jane.doe@example.com',
        phone_number: '+447700900123',
        is_temporary: true,
        first_order: false,
      };

      // Lookup returns no existing user, insert returns new user
      mockSql
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([createdUser]);

      await createTemporaryUser(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        user: createdUser,
        message: 'Temporary account created successfully',
        isExisting: false,
      });

      // Verify lowercased email was passed to INSERT
      const insertCallValues = mockSql.mock.calls[1].slice(1);
      expect(insertCallValues).toContain('jane.doe@example.com');
      expect(insertCallValues).toContain('+447700900123');
    });

    it('reuses an existing temporary user (200) even when phone or email casing differs', async () => {
      req.body = {
        name: 'Jane Doe',
        email: 'TEMP.USER@EXAMPLE.COM',
        phone_number: '08011112222',
      };

      const existingTemp = {
        id: 77,
        first_name: 'Old',
        last_name: 'Name',
        email: 'temp.user@example.com',
        phone_number: '08099998888',
        is_temporary: true,
        first_order: false,
        deleted_at: null,
      };
      const updatedTemp = {
        id: 77,
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'temp.user@example.com',
        phone_number: '08011112222',
        is_temporary: true,
        first_order: false,
      };

      mockSql
        .mockResolvedValueOnce([existingTemp])
        .mockResolvedValueOnce([updatedTemp]);

      await createTemporaryUser(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        user: updatedTemp,
        message: 'Existing temporary account found',
        isExisting: true,
      });
    });

    it('returns 400 with is_temporary: false (not 500) for an existing permanent account email', async () => {
      req.body = {
        name: 'Existing User',
        email: 'Existing@Example.com',
        phone_number: '08012345678',
      };

      mockSql.mockResolvedValueOnce([
        {
          id: 10,
          first_name: 'Existing',
          last_name: 'User',
          email: 'existing@example.com',
          phone_number: '08000000000',
          is_temporary: false,
          first_order: true,
          deleted_at: null,
        },
      ]);

      await createTemporaryUser(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'An account with this email already exists. Please log in to continue.',
        existingUser: { is_temporary: false },
      });
    });

    it('handles PostgreSQL 23505 unique-email race condition cleanly without returning 500', async () => {
      req.body = {
        name: 'Race User',
        email: 'race@example.com',
        phone_number: '08022223333',
      };

      const uniqueErr = new Error('duplicate key value violates unique constraint');
      uniqueErr.code = '23505';

      const tempUser = {
        id: 88,
        first_name: 'Race',
        last_name: 'User',
        email: 'race@example.com',
        phone_number: '08022223333',
        is_temporary: true,
        first_order: false,
      };

      mockSql
        .mockResolvedValueOnce([]) // initial lookup empty
        .mockRejectedValueOnce(uniqueErr) // insert races and hits 23505
        .mockResolvedValueOnce([tempUser]) // recovery lookup finds temp user
        .mockResolvedValueOnce([tempUser]); // reuseTemporaryUser UPDATE

      await createTemporaryUser(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        user: tempUser,
        message: 'Existing temporary account found',
        isExisting: true,
      });
    });
  });

  describe('3. getShopAll availability sorting', () => {
    it('sorts in-stock items first (new releases above regular), out-of-stock pre-orders second, and sold-out last', async () => {
      req.query = { category: 'all' };

      const mockProducts = [
        {
          product_id: 1,
          variant_id: 101,
          variant_name: 'Sold Out Item',
          price: 15000,
          primary_image: 'img1',
          color_name: 'Black',
          category: 'Briefs',
          gender: 'Male',
          created_at: '2026-12-10T00:00:00Z',
          is_new_release: false,
          allow_preorder: false,
          sizes: [{ stock_quantity: 0 }],
        },
        {
          product_id: 2,
          variant_id: 102,
          variant_name: 'Preorder New Release',
          price: 20000,
          primary_image: 'img2',
          color_name: 'White',
          category: 'Sets',
          gender: 'Female',
          created_at: '2026-12-15T00:00:00Z',
          is_new_release: true,
          allow_preorder: true,
          sizes: [{ stock_quantity: 0 }],
        },
        {
          product_id: 3,
          variant_id: 103,
          variant_name: 'In-Stock Regular',
          price: 18000,
          primary_image: 'img3',
          color_name: 'Grey',
          category: 'Briefs',
          gender: 'Male',
          created_at: '2026-12-01T00:00:00Z',
          is_new_release: false,
          allow_preorder: false,
          sizes: [{ stock_quantity: 5 }],
        },
        {
          product_id: 4,
          variant_id: 104,
          variant_name: 'In-Stock New Release',
          price: 25000,
          primary_image: 'img4',
          color_name: 'Navy',
          category: 'Sets',
          gender: 'Unisex',
          created_at: '2026-12-05T00:00:00Z',
          is_new_release: true,
          allow_preorder: true,
          sizes: [{ stock_quantity: 3 }],
        },
      ];

      // First call is productQuery, second is bundleQuery
      mockSql.mockImplementation((strings) => {
        const query = strings.join('');
        if (query.includes('FROM products p')) return Promise.resolve(mockProducts);
        if (query.includes('FROM bundles b')) return Promise.resolve([]);
        return Promise.resolve([]);
      });

      await getShopAll(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const returned = res.json.mock.calls[0][0];
      expect(returned.map((i) => i.name)).toEqual([
        'In-Stock New Release',
        'In-Stock Regular',
        'Preorder New Release',
        'Sold Out Item',
      ]);
    });
  });

  describe('4. createOrder with UK bank transfer & $45 international shipping', () => {
    it('accepts payment_method uk_bank_transfer with flat $45 shipping converted to NGN', async () => {
      const shippingNGN = 45 * 1400; // 63000
      const subtotal = 50000;
      const tax = Number((subtotal * 0.05).toFixed(2)); // 2500
      const total = subtotal + tax + shippingNGN; // 115500

      req.body = {
        user_id: 1,
        address_id: 10,
        billing_address_id: 10,
        cart_id: 500,
        total,
        discount: 0,
        delivery_option: 'international',
        shipping_method_id: null,
        shipping_cost: shippingNGN,
        payment_method: 'uk_bank_transfer',
        currency: 'NGN',
        reference: 'ORD-UK-TEST-1',
        exchange_rate: 1,
        base_currency_total: total,
        converted_total: total,
        tax,
        note: 'UK bank transfer, amount quoted: £60.00',
        items: [
          {
            variant_id: 101,
            size_id: 201,
            quantity: 1,
            price: subtotal,
            is_preorder: false,
            size_name: 'M',
          },
        ],
      };

      mockSql.mockImplementation((strings) => {
        const q = strings.join('').replace(/\s+/g, ' ').trim();
        if (q.includes('SELECT id, payment_status, status FROM orders WHERE reference')) return Promise.resolve([]);
        if (q.includes('FROM users WHERE id =')) {
          return Promise.resolve([{ id: 1, first_name: 'UK', last_name: 'Buyer', is_temporary: false, first_order: false, email: 'uk@example.com' }]);
        }
        if (q.includes('FROM addresses WHERE id =')) {
          return Promise.resolve([{ id: 10, country: 'United Kingdom', address_line_1: '10 Downing St', city: 'London', state: 'London', zip_code: 'SW1A 2AA' }]);
        }
        if (q.includes('INSERT INTO billing_addresses')) return Promise.resolve([{ id: 20 }]);
        if (q.includes('FROM cart WHERE id =')) return Promise.resolve([{ id: 500 }]);
        if (q.includes('FROM product_variants pv')) {
          return Promise.resolve([{ id: 101, price: subtotal, name: 'Test Boxers', color_name: 'White', image_url: 'img', allow_preorder: false }]);
        }
        if (q.includes('SELECT stock_quantity FROM variant_sizes')) return Promise.resolve([{ stock_quantity: 5 }]);
        if (q.includes('SELECT size_name FROM sizes')) return Promise.resolve([{ size_name: 'M' }]);
        if (q.includes('INSERT INTO orders')) return Promise.resolve([{ id: 1234 }]);
        if (q.includes('INSERT INTO order_items')) return Promise.resolve([]);
        if (q.includes('UPDATE variant_sizes')) return Promise.resolve([{ stock_quantity: 4 }]);
        return Promise.resolve([]);
      });

      await createOrder(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        order: { id: 1234, reference: 'ORD-UK-TEST-1', discount: 0 },
      });
    });
  });
});
