import { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { Loader2, AlertCircle } from 'lucide-react';
import { useAdminAuth } from '../context/AdminAuthContext';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'https://tia-backend-r331.onrender.com';

// Shown until the backend reports the real state; the switch stays disabled meanwhile.
const DEFAULT_SETTINGS = { sale_active: false, discount_percentage: 20 };

export default function AdminSaleSettings() {
  const { admin, adminLoading, adminLogout } = useAdminAuth();
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Create an axios instance with admin auth headers
  const getAuthAxios = () => {
    const adminToken = localStorage.getItem('adminToken');
    if (!adminToken) {
      throw new Error('Admin not authenticated');
    }

    return axios.create({
      baseURL: API_BASE_URL,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
    });
  };

  useEffect(() => {
    if (adminLoading) return;
    if (!admin || !admin.isAdmin) {
      setError('Admin access only');
      setLoaded(true);
      return;
    }

    const fetchSettings = async () => {
      try {
        const res = await axios.get(`${API_BASE_URL}/api/settings/sale`);
        if (typeof res.data?.sale_active === 'boolean') {
          setSettings({
            sale_active: res.data.sale_active,
            discount_percentage: Number(res.data.discount_percentage) || DEFAULT_SETTINGS.discount_percentage,
          });
        }
        setError(null);
      } catch (err) {
        setError(`Failed to load sale settings: ${err.response?.data?.error || err.message}`);
      } finally {
        setLoaded(true);
      }
    };

    fetchSettings();
  }, [admin, adminLoading]);

  const handleToggle = async () => {
    const previous = settings;
    const next = !settings.sale_active;

    // Optimistic: flip the switch immediately, revert if the request fails
    setSettings((s) => ({ ...s, sale_active: next }));
    setSaving(true);
    setError(null);

    try {
      const authAxios = getAuthAxios();
      const res = await authAxios.put('/api/admin/sale-settings', { sale_active: next });
      if (typeof res.data?.sale_active === 'boolean') {
        setSettings({
          sale_active: res.data.sale_active,
          discount_percentage: Number(res.data.discount_percentage) || previous.discount_percentage,
        });
      }
      toast.success(next ? 'Storewide sale is now ON' : 'Storewide sale is now OFF');
    } catch (err) {
      setSettings(previous);
      if (err.response?.status === 401) {
        setError('Your session has expired. Please log in again.');
        toast.error('Session expired. Please log in again.');
        adminLogout();
        return;
      }
      setError(`Failed to update sale: ${err.response?.data?.error || err.message}`);
      toast.error(`Failed to update sale: ${err.response?.data?.error || err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 bg-white rounded-xl shadow-lg border border-gray-100">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Storewide Sale</h2>
          <p className="text-sm text-gray-500 mt-1">
            {settings.discount_percentage}% off all in-stock products and bundles.
          </p>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
            settings.sale_active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
          }`}
        >
          {settings.sale_active ? 'Active' : 'Off'}
        </span>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-red-50 border-l-4 border-red-500 text-red-700 flex items-center text-sm">
          <AlertCircle className="w-4 h-4 mr-2 flex-shrink-0" />
          {error}
        </div>
      )}

      <label className="flex items-center justify-between cursor-pointer select-none">
        <span className="text-sm font-medium text-gray-700">Sale</span>
        <div className="flex items-center gap-3">
          {saving && <Loader2 className="w-4 h-4 text-gray-400 animate-spin" />}
          <span className="text-sm text-gray-600">{settings.sale_active ? 'On' : 'Off'}</span>
          <div className="relative">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={settings.sale_active}
              onChange={handleToggle}
              disabled={!loaded || saving}
            />
            <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
          </div>
        </div>
      </label>

      <p className="text-xs text-gray-400 mt-4">
        Takes effect on the storefront right away; open pages pick it up on their next visit or refresh.
        Pre-orders, sold-out items and gift cards are excluded.
      </p>
    </div>
  );
}
