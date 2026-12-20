import { useEffect, useState } from 'react';

// Value stored in orders.payment_method for manual UK bank transfers.
export const UK_TRANSFER_METHOD = 'uk_bank_transfer';

// TIA's UK account. This is the only place these details live.
export const UK_BANK_DETAILS = {
  accountName: 'Faith Ojo',
  bankName: 'Clear Bank',
  sortCode: '04-08-31',
  accountNumber: '11137722',
  reference: 'TIA’s DESIGN',
};

const CACHE_KEY = 'ngnPerGbp';
const CACHE_MS = 6 * 60 * 60 * 1000;

const isValidRate = (rate) => typeof rate === 'number' && rate >= 500 && rate <= 10000;

const readCachedRate = () => {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (isValidRate(cached?.rate) && Date.now() - cached.timestamp < CACHE_MS) return cached.rate;
  } catch {
    // Ignore an unreadable cache entry.
  }
  return null;
};

/** Live NGN per 1 GBP, or null when no trustworthy rate is available. */
export const useNgnPerGbp = (enabled = true) => {
  const [rate, setRate] = useState(readCachedRate);

  useEffect(() => {
    if (!enabled || rate) return undefined;
    let active = true;
    fetch('https://api.exchangerate-api.com/v4/latest/GBP')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const fetched = data?.rates?.NGN;
        if (!active || !isValidRate(fetched)) return;
        localStorage.setItem(CACHE_KEY, JSON.stringify({ rate: fetched, timestamp: Date.now() }));
        setRate(fetched);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, rate]);

  return rate;
};

/** NGN total as pounds, rounded up to the penny. Null without a rate. */
export const toGbp = (ngn, ngnPerGbp) => {
  const amount = Number(ngn);
  if (!isValidRate(ngnPerGbp) || !Number.isFinite(amount) || amount <= 0) return null;
  return Math.ceil((amount / ngnPerGbp) * 100) / 100;
};

export const formatGbp = (amount) =>
  Number(amount).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });

// The quoted pounds amount is saved in the order note, so the customer and the
// admin both see the same figure later even if the exchange rate moves.
const NOTE_PREFIX = 'UK bank transfer, amount quoted:';

export const addQuoteToNote = (note, gbp) => {
  const line = `${NOTE_PREFIX} ${gbp ? formatGbp(gbp) : 'to be confirmed'}`;
  return note?.trim() ? `${note.trim()}\n${line}` : line;
};

export const readQuoteFromNote = (note) => {
  const start = String(note || '').lastIndexOf(NOTE_PREFIX);
  if (start === -1) return null;
  const match = String(note).slice(start + NOTE_PREFIX.length).match(/£[\d,]+\.\d{2}/);
  return match ? match[0] : null;
};

export const isAwaitingUkTransfer = (order) =>
  order?.payment_method === UK_TRANSFER_METHOD &&
  order?.payment_status === 'pending' &&
  order?.status !== 'cancelled';
