import { useState } from 'react';
import { Check, Copy, MessageCircle } from 'lucide-react';
import { toast } from 'react-toastify';
import { UK_BANK_DETAILS, readQuoteFromNote } from '../utils/ukBankTransfer';

const WHATSAPP_NUMBER = '2348104117122';

const UkBankTransferDetails = ({ order }) => {
  const [copied, setCopied] = useState('');
  const amount = readQuoteFromNote(order.note);

  const rows = [
    amount && { label: 'Amount to send', value: amount, copy: amount.replace(/[£,]/g, '') },
    { label: 'Account name', value: UK_BANK_DETAILS.accountName },
    { label: 'Bank', value: UK_BANK_DETAILS.bankName },
    { label: 'Sort code', value: UK_BANK_DETAILS.sortCode, copy: UK_BANK_DETAILS.sortCode.replace(/-/g, '') },
    { label: 'Account number', value: UK_BANK_DETAILS.accountNumber },
    { label: 'Reference', value: UK_BANK_DETAILS.reference },
  ].filter(Boolean);

  const handleCopy = async ({ label, value, copy }) => {
    try {
      await navigator.clipboard.writeText(copy || value);
      setCopied(label);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      toast.error(`Couldn't copy the ${label.toLowerCase()}. Please select and copy it.`);
    }
  };

  const message = amount
    ? `Hello, I have sent ${amount} by UK bank transfer for order #${order.id} (${order.reference}). Here is my proof of payment.`
    : `Hello, I chose UK bank transfer for order #${order.id} (${order.reference}). Please confirm the amount in pounds.`;

  return (
    <section
      aria-label="UK bank transfer details"
      className="bg-white p-4 md:p-6 rounded-lg shadow-md text-left w-full max-w-md sm:max-w-lg lg:max-w-2xl xl:max-w-3xl mx-auto mb-6"
    >
      <h3 className="text-lg font-bold text-Primarycolor font-Manrope">Send your bank transfer</h3>
      <p className="text-sm text-Accent font-Jost mt-1 mb-4">
        {amount
          ? 'Use these details for a transfer from a UK bank account.'
          : 'Message us on WhatsApp for the exact amount in pounds before you send your transfer.'}
      </p>

      <dl className="border-t border-gray-200">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3 border-b border-gray-200 py-2">
            <div className="min-w-0">
              <dt className="text-sm text-Accent font-Jost">{row.label}</dt>
              <dd className="text-base font-medium text-Primarycolor font-Jost break-words">{row.value}</dd>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(row)}
              aria-label={`Copy ${row.label.toLowerCase()}`}
              className="flex h-11 items-center gap-1.5 px-3 rounded-md text-sm text-Primarycolor font-Jost hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-Primarycolor"
            >
              {copied === row.label ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
              {copied === row.label ? 'Copied' : 'Copy'}
            </button>
          </div>
        ))}
      </dl>

      <p className="text-sm text-Accent font-Jost mt-4">
        {amount ? 'Once you have paid, send us proof of payment' : 'When you message us, please include your order number'} so we can match it to
        order <strong className="text-Primarycolor">#{order.id}</strong>. Unpaid orders are cancelled after 72 hours.
      </p>
      <a
        href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 w-full bg-Primarycolor text-Secondarycolor py-3 px-4 rounded-md hover:bg-gray-800 transition-colors font-Jost flex items-center justify-center gap-2 text-sm md:text-base"
      >
        <MessageCircle className="h-5 w-5" />
        {amount ? 'Send proof on WhatsApp' : 'Get the amount on WhatsApp'}
      </a>
    </section>
  );
};

export default UkBankTransferDetails;
