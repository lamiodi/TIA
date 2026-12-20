// International delivery fees from Lagos, Nigeria (USD).
//
// Flat international rate set by the business: $45 USD for all destinations outside Nigeria.
//
// IMPORTANT: mirror of Frontend/src/utils/shippingRates.js. The order API
// validates international shipping_cost against this table. Change both together.

export const NIGERIA = 'Nigeria';
export const FLAT_INTERNATIONAL_SHIPPING_USD = 45;

// Explicit per-country rates (names must match utils/countries.js).
export const COUNTRY_SHIPPING_USD = {
  // North America
  'United States': FLAT_INTERNATIONAL_SHIPPING_USD,
  Canada: FLAT_INTERNATIONAL_SHIPPING_USD,
  Mexico: FLAT_INTERNATIONAL_SHIPPING_USD,

  // United Kingdom & Ireland
  'United Kingdom': FLAT_INTERNATIONAL_SHIPPING_USD,
  Ireland: FLAT_INTERNATIONAL_SHIPPING_USD,

  // Western & Northern Europe
  Germany: FLAT_INTERNATIONAL_SHIPPING_USD,
  France: FLAT_INTERNATIONAL_SHIPPING_USD,
  Netherlands: FLAT_INTERNATIONAL_SHIPPING_USD,
  Belgium: FLAT_INTERNATIONAL_SHIPPING_USD,
  Luxembourg: FLAT_INTERNATIONAL_SHIPPING_USD,
  Italy: FLAT_INTERNATIONAL_SHIPPING_USD,
  Spain: FLAT_INTERNATIONAL_SHIPPING_USD,
  Portugal: FLAT_INTERNATIONAL_SHIPPING_USD,
  Austria: FLAT_INTERNATIONAL_SHIPPING_USD,
  Switzerland: FLAT_INTERNATIONAL_SHIPPING_USD,
  Denmark: FLAT_INTERNATIONAL_SHIPPING_USD,
  Sweden: FLAT_INTERNATIONAL_SHIPPING_USD,
  Finland: FLAT_INTERNATIONAL_SHIPPING_USD,
  Norway: FLAT_INTERNATIONAL_SHIPPING_USD,
  Iceland: FLAT_INTERNATIONAL_SHIPPING_USD,
  Poland: FLAT_INTERNATIONAL_SHIPPING_USD,
  'Czech Republic': FLAT_INTERNATIONAL_SHIPPING_USD,
  Greece: FLAT_INTERNATIONAL_SHIPPING_USD,
  Malta: FLAT_INTERNATIONAL_SHIPPING_USD,
  Cyprus: FLAT_INTERNATIONAL_SHIPPING_USD,

  // Middle East
  'United Arab Emirates': FLAT_INTERNATIONAL_SHIPPING_USD,
  'Saudi Arabia': FLAT_INTERNATIONAL_SHIPPING_USD,
  Qatar: FLAT_INTERNATIONAL_SHIPPING_USD,
  Kuwait: FLAT_INTERNATIONAL_SHIPPING_USD,
  Bahrain: FLAT_INTERNATIONAL_SHIPPING_USD,
  Oman: FLAT_INTERNATIONAL_SHIPPING_USD,
  Israel: FLAT_INTERNATIONAL_SHIPPING_USD,
  Turkey: FLAT_INTERNATIONAL_SHIPPING_USD,

  // West Africa (ECOWAS lanes)
  Ghana: FLAT_INTERNATIONAL_SHIPPING_USD,
  Benin: FLAT_INTERNATIONAL_SHIPPING_USD,
  Togo: FLAT_INTERNATIONAL_SHIPPING_USD,
  Niger: FLAT_INTERNATIONAL_SHIPPING_USD,
  'Ivory Coast': FLAT_INTERNATIONAL_SHIPPING_USD,
  Cameroon: FLAT_INTERNATIONAL_SHIPPING_USD,
  Senegal: FLAT_INTERNATIONAL_SHIPPING_USD,
  'Sierra Leone': FLAT_INTERNATIONAL_SHIPPING_USD,
  Liberia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Gambia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Guinea: FLAT_INTERNATIONAL_SHIPPING_USD,
  Mali: FLAT_INTERNATIONAL_SHIPPING_USD,
  'Burkina Faso': FLAT_INTERNATIONAL_SHIPPING_USD,

  // Rest of Africa
  'South Africa': FLAT_INTERNATIONAL_SHIPPING_USD,
  Kenya: FLAT_INTERNATIONAL_SHIPPING_USD,
  Uganda: FLAT_INTERNATIONAL_SHIPPING_USD,
  Tanzania: FLAT_INTERNATIONAL_SHIPPING_USD,
  Rwanda: FLAT_INTERNATIONAL_SHIPPING_USD,
  Ethiopia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Zambia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Zimbabwe: FLAT_INTERNATIONAL_SHIPPING_USD,
  Botswana: FLAT_INTERNATIONAL_SHIPPING_USD,
  Namibia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Egypt: FLAT_INTERNATIONAL_SHIPPING_USD,
  Morocco: FLAT_INTERNATIONAL_SHIPPING_USD,

  // Asia
  India: FLAT_INTERNATIONAL_SHIPPING_USD,
  Pakistan: FLAT_INTERNATIONAL_SHIPPING_USD,
  China: FLAT_INTERNATIONAL_SHIPPING_USD,
  Singapore: FLAT_INTERNATIONAL_SHIPPING_USD,
  Malaysia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Philippines: FLAT_INTERNATIONAL_SHIPPING_USD,
  Indonesia: FLAT_INTERNATIONAL_SHIPPING_USD,
  Thailand: FLAT_INTERNATIONAL_SHIPPING_USD,
  Japan: FLAT_INTERNATIONAL_SHIPPING_USD,
  'South Korea': FLAT_INTERNATIONAL_SHIPPING_USD,

  // Oceania
  Australia: FLAT_INTERNATIONAL_SHIPPING_USD,
  'New Zealand': FLAT_INTERNATIONAL_SHIPPING_USD,

  // Caribbean & South America
  Jamaica: FLAT_INTERNATIONAL_SHIPPING_USD,
  'Trinidad and Tobago': FLAT_INTERNATIONAL_SHIPPING_USD,
  Brazil: FLAT_INTERNATIONAL_SHIPPING_USD,
  Argentina: FLAT_INTERNATIONAL_SHIPPING_USD,
};

// Zone fallbacks for countries not listed above.
const EUROPE = new Set([
  'Albania', 'Andorra', 'Belarus', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia',
  'Estonia', 'Hungary', 'Latvia', 'Liechtenstein', 'Lithuania', 'Moldova', 'Monaco',
  'Montenegro', 'North Macedonia', 'Romania', 'Russia', 'San Marino', 'Serbia',
  'Slovakia', 'Slovenia', 'Ukraine', 'Vatican City',
]);
const AFRICA = new Set([
  'Algeria', 'Angola', 'Burundi', 'Cabo Verde', 'Central African Republic', 'Chad',
  'Comoros', 'Congo', 'Democratic Republic of the Congo', 'Djibouti', 'Equatorial Guinea',
  'Eritrea', 'Eswatini', 'Gabon', 'Guinea-Bissau', 'Lesotho', 'Libya', 'Madagascar',
  'Malawi', 'Mauritania', 'Mauritius', 'Mozambique', 'Sao Tome and Principe',
  'Seychelles', 'Somalia', 'South Sudan', 'Sudan', 'Tunisia',
]);
const MIDDLE_EAST = new Set(['Iran', 'Iraq', 'Jordan', 'Lebanon', 'Palestine', 'Syria', 'Yemen']);

export const ZONE_SHIPPING_USD = {
  europe: FLAT_INTERNATIONAL_SHIPPING_USD,
  africa: FLAT_INTERNATIONAL_SHIPPING_USD,
  middleEast: FLAT_INTERNATIONAL_SHIPPING_USD,
  restOfWorld: FLAT_INTERNATIONAL_SHIPPING_USD,
};

export const isNigeria = (country) =>
  String(country || '').trim().toLowerCase() === NIGERIA.toLowerCase();

/** USD delivery fee for an international destination, or 0 for Nigeria. */
export const getInternationalShippingUSD = (country) => {
  const name = String(country || '').trim();
  if (!name || isNigeria(name)) return 0;
  return FLAT_INTERNATIONAL_SHIPPING_USD;
};

/** Delivery fee converted to NGN (whole naira) using NGN-per-USD rate. */
export const getInternationalShippingNGN = (country, ngnPerUsd) => {
  const usd = getInternationalShippingUSD(country);
  const rate = Number(ngnPerUsd);
  if (!usd || !Number.isFinite(rate) || rate <= 0) return 0;
  return Math.round(usd * rate);
};

export const INTERNATIONAL_DELIVERY_ESTIMATE = '7–14 business days';
