import PDFDocument from 'pdfkit';
import cron from 'node-cron';
import { Resend } from 'resend';
import sql from '../db/index.js';

const TIMEZONE = 'Africa/Lagos';
// Earlier months can be downloaded, but are never emailed.
const FIRST_EMAILED_MONTH = '2026-12';

export const isValidMonth = (month) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month || '');

const currentMonth = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit' })
    .format(new Date())
    .slice(0, 7);

const shiftMonth = (month, by) => {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
};

const monthLabel = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

// The built-in PDF fonts have no naira sign, so amounts use the currency code.
const money = (amount, currency = 'NGN') =>
  `${currency} ${Number(amount || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

const totalsByCurrency = (orders) => {
  const totals = {};
  for (const o of orders) totals[o.currency] = (totals[o.currency] || 0) + Number(o.total);
  return Object.entries(totals).map(([c, t]) => money(t, c)).join(' + ') || money(0);
};

// The built-in fonts cover Latin-1 only. Drop accents, then replace the rest.
const clean = (text) =>
  String(text ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');

// Includes hidden orders (deleted_at set), so unpaid ones are still counted.
const getOrders = (month) => sql`
  SELECT
    o.id, o.reference, o.total, o.status, o.payment_status, o.payment_method, o.shipping_country,
    COALESCE(o.currency, 'NGN') AS currency,
    to_char(o.created_at AT TIME ZONE 'UTC' AT TIME ZONE ${TIMEZONE}, 'DD Mon HH24:MI') AS ordered_at,
    TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS customer,
    (
      SELECT string_agg(
        oi.quantity || ' x ' || COALESCE(oi.product_name, 'Item') || COALESCE(' (' || oi.size_name || ')', ''),
        ', ' ORDER BY oi.id
      )
      FROM order_items oi WHERE oi.order_id = o.id
    ) AS items
  FROM orders o
  LEFT JOIN users u ON u.id = o.user_id
  WHERE to_char(o.created_at AT TIME ZONE 'UTC' AT TIME ZONE ${TIMEZONE}, 'YYYY-MM') = ${month}
  ORDER BY o.created_at
`;

const COLUMNS = [
  { label: 'Date', width: 70, value: (o) => o.ordered_at },
  { label: 'Order', width: 125, value: (o) => `#${o.id}\n${clean(o.reference)}` },
  { label: 'Customer', width: 115, value: (o) => clean(o.customer) || 'Unknown' },
  { label: 'Items', width: 230, value: (o) => clean(o.items) || '-' },
  { label: 'Country', width: 80, value: (o) => clean(o.shipping_country) || '-' },
  { label: 'Status', width: 65, value: (o) => o.status || '-' },
  { label: 'Total', width: 85, value: (o) => money(o.total, o.currency), align: 'right' },
];

const buildPdf = (month, orders) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const bottom = doc.page.height - 50;
    const paid = orders.filter((o) => o.payment_status === 'completed');
    const unpaid = orders.filter((o) => o.payment_status !== 'completed');

    const row = (cells, { bold = false } = {}) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      const height = Math.max(...cells.map((text, i) => doc.heightOfString(text, { width: COLUMNS[i].width - 8 }))) + 10;
      if (doc.y + height > bottom) {
        doc.addPage();
        if (!bold) row(COLUMNS.map((c) => c.label), { bold: true });
        doc.font('Helvetica').fontSize(9);
      }
      const y = doc.y;
      let x = left;
      cells.forEach((text, i) => {
        doc.fillColor('#1e1e1e').text(text, x, y + 5, { width: COLUMNS[i].width - 8, align: COLUMNS[i].align });
        x += COLUMNS[i].width;
      });
      doc.moveTo(left, y + height).lineTo(right, y + height).lineWidth(bold ? 1 : 0.5).strokeColor(bold ? '#1e1e1e' : '#d4d4d4').stroke();
      doc.y = y + height;
    };

    const table = (title, list, emptyText) => {
      if (doc.y + 70 > bottom) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#1e1e1e').text(title, left, doc.y);
      doc.moveDown(0.3);
      if (!list.length) {
        doc.font('Helvetica').fontSize(10).text(emptyText, left, doc.y);
      } else {
        row(COLUMNS.map((c) => c.label), { bold: true });
        list.forEach((o) => row(COLUMNS.map((c) => c.value(o))));
      }
      doc.moveDown(1.5);
    };

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#1e1e1e').text(`The TiaBrand orders, ${monthLabel(month)}`, left, 36);
    doc.font('Helvetica').fontSize(10).fillColor('#555555');
    const made = new Date().toLocaleString('en-GB', { timeZone: TIMEZONE, dateStyle: 'medium', timeStyle: 'short' });
    doc.text(month === currentMonth() ? `Month still in progress. Figures up to ${made}.` : `Created ${made}.`);
    doc.moveDown(1);
    doc.fillColor('#1e1e1e').fontSize(12);
    doc.font('Helvetica-Bold').text(`Revenue: ${totalsByCurrency(paid)}`);
    doc.font('Helvetica').text(`Paid orders: ${paid.length}`).text(`Unpaid orders: ${unpaid.length}`);
    doc.moveDown(1.2);

    table('Paid orders', paid, 'No paid orders this month.');
    if (unpaid.length) table('Unpaid orders (not counted in revenue)', unpaid);

    const { count } = doc.bufferedPageRange();
    for (let i = 0; i < count; i += 1) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor('#555555').text(`Page ${i + 1} of ${count}`, left, doc.page.height - 30, { width: right - left, align: 'right' });
    }
    doc.end();
  });

// The PDF is the official copy. The other columns hold the same figures in a
// form that can be read and queried directly in the database.
const ensureTable = async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS monthly_records (
      month text PRIMARY KEY,
      pdf bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      emailed_at timestamptz
    )
  `;
  await sql`
    ALTER TABLE monthly_records
      ADD COLUMN IF NOT EXISTS revenue_ngn numeric,
      ADD COLUMN IF NOT EXISTS paid_orders integer,
      ADD COLUMN IF NOT EXISTS unpaid_orders integer,
      ADD COLUMN IF NOT EXISTS orders jsonb
  `;
  // Holds customer names, so block access through any public database API.
  await sql`ALTER TABLE monthly_records ENABLE ROW LEVEL SECURITY`;
};

const saveRecord = async (month) => {
  const orders = await getOrders(month);
  const paid = orders.filter((o) => o.payment_status === 'completed');
  const revenue = paid.filter((o) => o.currency === 'NGN').reduce((sum, o) => sum + Number(o.total), 0);
  const pdf = await buildPdf(month, orders);
  await sql`
    INSERT INTO monthly_records (month, pdf, revenue_ngn, paid_orders, unpaid_orders, orders)
    VALUES (
      ${month}, ${pdf}, ${revenue.toFixed(2)}, ${paid.length}, ${orders.length - paid.length},
      ${sql.json(orders.map((o) => ({ ...o, total: Number(o.total) })))}
    )
    ON CONFLICT (month) DO NOTHING
  `;
};

/** The saved PDF for a finished month if there is one, otherwise a fresh one. */
export const getMonthlyRecord = async (month) => {
  await ensureTable();
  const [saved] = await sql`SELECT pdf FROM monthly_records WHERE month = ${month}`;
  return saved ? saved.pdf : buildPdf(month, await getOrders(month));
};

/** Save last month's PDF and email it once. Safe to run repeatedly. */
export const sendLastMonthRecord = async () => {
  const month = shiftMonth(currentMonth(), -1);
  if (month < FIRST_EMAILED_MONTH) return;
  try {
    await ensureTable();
    const [saved] = await sql`SELECT 1 FROM monthly_records WHERE month = ${month}`;
    if (!saved) await saveRecord(month);

    // Claim the email first so two servers can't both send it.
    const [claimed] = await sql`
      UPDATE monthly_records SET emailed_at = now()
      WHERE month = ${month} AND emailed_at IS NULL
      RETURNING pdf
    `;
    if (!claimed) return;

    try {
      const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
        from: 'The TiaBrand <support@thetiabrand.org>',
        to: process.env.ADMIN_EMAIL,
        subject: `Orders record for ${monthLabel(month)}`,
        html: `<p>The orders record for ${monthLabel(month)} is attached as a PDF.</p>`,
        attachments: [{ filename: `TiaBrand-orders-${month}.pdf`, content: Buffer.from(claimed.pdf) }],
      });
      if (error) throw new Error(error.message);
      console.log(`Monthly record for ${month} emailed`);
    } catch (err) {
      await sql`UPDATE monthly_records SET emailed_at = NULL WHERE month = ${month}`;
      throw err;
    }
  } catch (err) {
    console.error(`Monthly record for ${month} failed, will retry:`, err.message);
  }
};

// Checks daily, so a failed email or a sleeping server only delays the record.
export const startMonthlyRecords = () => {
  cron.schedule('10 0 * * *', sendLastMonthRecord, { timezone: TIMEZONE });
  sendLastMonthRecord();
};
