import { jest } from '@jest/globals';

const mockSql = jest.fn();
const invalidateCache = jest.fn();

jest.unstable_mockModule('../db/index.js', () => ({
  __esModule: true,
  default: mockSql,
}));

jest.unstable_mockModule('../utils/apiCache.js', () => ({
  __esModule: true,
  cacheInstance: new Map(),
  cacheMiddleware: jest.fn(),
  invalidateCache,
}));

let getSaleSettings;
let updateSaleSettings;
let saleSettings;
let salePricing;

const queryText = (call) => call[0].join('?').replace(/\s+/g, ' ').trim();

describe('Storewide sale toggle', () => {
  let req;
  let res;

  beforeAll(async () => {
    const controller = await import('../controllers/saleSettingsController.js');
    getSaleSettings = controller.getSaleSettings;
    updateSaleSettings = controller.updateSaleSettings;
    saleSettings = await import('../utils/saleSettings.js');
    salePricing = await import('../utils/salePricing.js');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    salePricing.setSaleActive(false);
    req = { body: {}, query: {}, params: {}, headers: {} };
    res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  });

  it('defaults to off and is served from memory without touching the database', () => {
    getSaleSettings(req, res);

    expect(res.json).toHaveBeenCalledWith({ sale_active: false, discount_percentage: 20 });
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('turns the sale on, persists it, and drops cached storefront responses', async () => {
    mockSql.mockResolvedValue([{ value: 'true' }]);
    req.body = { sale_active: true };

    await updateSaleSettings(req, res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ sale_active: true, discount_percentage: 20 });
    expect(salePricing.isSaleActive()).toBe(true);
    expect(salePricing.getEffectivePrice(50000)).toBe(40000);
    expect(invalidateCache).toHaveBeenCalledTimes(1);

    expect(mockSql).toHaveBeenCalledTimes(1);
    const upsert = mockSql.mock.calls[0];
    expect(queryText(upsert)).toContain('INSERT INTO store_settings');
    expect(queryText(upsert)).toContain('ON CONFLICT (key) DO UPDATE');
    expect(upsert.slice(1)).toContain('store_sale_active');
    expect(upsert.slice(1)).toContain('true');
  });

  it('turns the sale off', async () => {
    salePricing.setSaleActive(true);
    mockSql.mockResolvedValue([{ value: 'false' }]);
    req.body = { sale_active: false };

    await updateSaleSettings(req, res);

    expect(res.json).toHaveBeenCalledWith({ sale_active: false, discount_percentage: 20 });
    expect(salePricing.isSaleActive()).toBe(false);
    expect(mockSql.mock.calls[0].slice(1)).toContain('false');
    expect(invalidateCache).toHaveBeenCalledTimes(1);

    getSaleSettings(req, res);
    expect(res.json).toHaveBeenLastCalledWith({ sale_active: false, discount_percentage: 20 });
  });

  it('rejects anything that is not a boolean', async () => {
    for (const bad of ['true', 1, null, undefined]) {
      res.status.mockClear();
      req.body = { sale_active: bad };
      await updateSaleSettings(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'sale_active must be a boolean' });
    }

    expect(mockSql).not.toHaveBeenCalled();
    expect(invalidateCache).not.toHaveBeenCalled();
  });

  it('responds 500 and keeps the current state when the database fails', async () => {
    mockSql.mockRejectedValue(new Error('connection refused'));
    req.body = { sale_active: true };

    await updateSaleSettings(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Error updating sale settings' });
    expect(salePricing.isSaleActive()).toBe(false);
    expect(invalidateCache).not.toHaveBeenCalled();
  });

  it('creates the settings table and seeds the sale as off', async () => {
    mockSql.mockResolvedValue([]);

    await saleSettings.ensureSaleSettingsTable();

    expect(mockSql).toHaveBeenCalledTimes(2);
    expect(queryText(mockSql.mock.calls[0])).toContain('CREATE TABLE IF NOT EXISTS store_settings');
    expect(queryText(mockSql.mock.calls[1])).toContain('ON CONFLICT (key) DO NOTHING');
    expect(queryText(mockSql.mock.calls[1])).toContain("VALUES (?, 'false')");
    expect(mockSql.mock.calls[1].slice(1)).toEqual(['store_sale_active']);
  });

  it('loads the stored value and keeps the current state when the row is missing or the query fails', async () => {
    mockSql.mockResolvedValue([{ value: 'true' }]);
    await expect(saleSettings.loadSaleSettings()).resolves.toBe(true);
    expect(salePricing.isSaleActive()).toBe(true);

    mockSql.mockResolvedValue([]);
    await expect(saleSettings.loadSaleSettings()).resolves.toBe(true);

    mockSql.mockRejectedValue(new Error('connection refused'));
    await expect(saleSettings.loadSaleSettings()).resolves.toBe(true);

    mockSql.mockResolvedValue([{ value: 'false' }]);
    await expect(saleSettings.loadSaleSettings()).resolves.toBe(false);
    expect(salePricing.isSaleActive()).toBe(false);
  });

  it('startSaleSettings loads the setting before resolving and survives a database outage', async () => {
    jest.useFakeTimers();
    mockSql.mockResolvedValue([{ value: 'true' }]);

    await expect(saleSettings.startSaleSettings()).resolves.toBeUndefined();

    // CREATE TABLE, seed row, SELECT value
    expect(mockSql).toHaveBeenCalledTimes(3);
    expect(queryText(mockSql.mock.calls[2])).toContain('SELECT value FROM store_settings');
    expect(salePricing.isSaleActive()).toBe(true);

    salePricing.setSaleActive(false);
    mockSql.mockReset();
    mockSql.mockRejectedValue(new Error('connection refused'));

    await expect(saleSettings.startSaleSettings()).resolves.toBeUndefined();
    expect(salePricing.isSaleActive()).toBe(false);

    jest.clearAllTimers();
    jest.useRealTimers();
  });
});
