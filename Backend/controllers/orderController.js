import sql from '../db/index.js';
import dotenv from 'dotenv';
import { Country } from 'country-state-city';
import { sendAdminDeliveryFeeNotification } from '../utils/emailService.js';
import { getInternationalShippingUSD } from '../utils/shippingRates.js';
import { getEffectivePrice } from '../utils/salePricing.js';
dotenv.config();

// Sanity band for the NGN-per-USD rate the client used to convert the
// international delivery fee. Override the floor via env if the naira moves.
const MIN_NGN_PER_USD = Number(process.env.MIN_NGN_PER_USD) || 1000;
const MAX_NGN_PER_USD = 10000;

const shippingOptions = [
  { id: 1, method: 'Delivery within Lagos Island', total_cost: 4000, estimated_delivery: '3–5 business days' },
  { id: 2, method: 'Delivery within Lagos Mainland', total_cost: 6000, estimated_delivery: '5–7 business days' },
  { id: 3, method: 'Delivery to Other States (Outside Lagos)', total_cost: 10000, estimated_delivery: '5–7 business days' },
];

// Helper to convert base price (in NGN) to target currency
const convertBasePrice = (priceInNaira, currency, exchangeRate) => {
  if (currency !== 'USD' || !exchangeRate || exchangeRate <= 0) {
    return priceInNaira;
  }
  // If exchangeRate is NGN per USD (e.g. 1529.26)
  if (exchangeRate >= 100) {
    return Number((priceInNaira / exchangeRate).toFixed(2));
  }
  // If exchangeRate is USD per NGN (e.g. 0.000653)
  return Number((priceInNaira * exchangeRate).toFixed(2));
};

// Helper to convert total in target currency back to base NGN total
const convertToNairaTotal = (totalAmount, currency, exchangeRate) => {
  if (currency !== 'USD' || !exchangeRate || exchangeRate <= 0) {
    return totalAmount;
  }
  // If exchangeRate is NGN per USD (e.g. 1529.26)
  if (exchangeRate >= 100) {
    return Math.round(totalAmount * exchangeRate);
  }
  // If exchangeRate is USD per NGN (e.g. 0.000653)
  return Math.round(totalAmount / exchangeRate);
};

export const createOrder = async (req, res) => {
  const {
    user_id,
    address_id,
    billing_address_id,
    shipping_data,
    billing_data,
    cart_id,
    total,
    discount = 0,
    delivery_option,
    shipping_method_id,
    shipping_cost,
    payment_method,
    currency,
    reference,
    items,
    note = null,
    exchange_rate,
    base_currency_total,
    converted_total,
    tax,
  } = req.body;

  console.log('📥 Create order request:', {
    user_id,
    cart_id,
    delivery_option,
    shipping_method_id,
    shipping_cost,
    currency,
    payment_method,
    exchange_rate,
    discount,
  });
  console.log('📋 Items:', items);

  // Get idempotency key from headers if available
  const idempotencyKey = req.headers['x-idempotency-key'];

  try {
    // Check for idempotency key first
    if (idempotencyKey) {
      const [existingOrder] = await sql`
        SELECT id, payment_status, status, reference FROM orders 
        WHERE idempotency_key = ${idempotencyKey} AND deleted_at IS NULL
      `;

      if (existingOrder) {
        console.log(`⚠️ Order with idempotency key already exists:`, existingOrder);

        // If order exists and payment is pending, return the existing order
        if (existingOrder.payment_status === 'pending' && existingOrder.status === 'pending') {
          return res.status(200).json({
            order: { id: existingOrder.id, reference: existingOrder.reference, discount },
            message: 'Order already exists with pending payment'
          });
        }

        // If order exists with different status, return error
        return res.status(409).json({
          error: 'Order with this idempotency key already exists',
          order_id: existingOrder.id,
          payment_status: existingOrder.payment_status,
          status: existingOrder.status
        });
      }
    }

    // First check if an order with this reference already exists
    let [existingOrder] = await sql`
      SELECT id, payment_status, status FROM orders WHERE reference = ${reference} AND deleted_at IS NULL
    `;

    if (existingOrder) {
      console.log('⚠️ Order with reference already exists:', { reference: String(reference).replace(/[^a-zA-Z0-9-_]/g, ''), order: existingOrder });

      // If order exists and payment is pending, return the existing order
      if (existingOrder.payment_status === 'pending' && existingOrder.status === 'pending') {
        return res.status(200).json({
          order: { id: existingOrder.id, reference, discount },
          message: 'Order already exists with pending payment'
        });
      }

      // If order exists with different status, return error
      return res.status(409).json({
        error: 'Order with this reference already exists',
        order_id: existingOrder.id,
        payment_status: existingOrder.payment_status,
        status: existingOrder.status
      });
    }

    // Verify Gift Card Balance if a gift card was used
    let giftCardCode = null;
    const appliedCoupon = req.body.applied_coupon;
    const couponCodeFromRequest = req.body.coupon_code || (appliedCoupon ? appliedCoupon.code : null);

    if (couponCodeFromRequest) {
      const [giftCard] = await sql`
            SELECT * FROM gift_cards WHERE code = ${couponCodeFromRequest} AND status = 'active'
        `;
      if (giftCard) {
        giftCardCode = giftCard.code;
        if (parseFloat(giftCard.remaining_balance) < parseFloat(discount)) {
          console.error('Insufficient gift card balance');
          return res.status(400).json({ error: 'Insufficient gift card balance' });
        }
      }
    }

    await sql.begin(async (sql) => {
      // Deduct Gift Card Balance with Atomic Check
      if (giftCardCode) {
        const [updatedCard] = await sql`
              UPDATE gift_cards
              SET remaining_balance = remaining_balance - ${discount}, updated_at = NOW()
              WHERE code = ${giftCardCode} AND remaining_balance >= ${discount}
              RETURNING id
          `;

        if (!updatedCard) {
          console.error('Insufficient gift card balance during deduction (race condition prevented)');
          throw new Error('Insufficient gift card balance. It may have been used in another transaction.');
        }
        console.log(`Deduced ${discount} from Gift Card ${giftCardCode}`);
      }

      // Validate user - handle both cases (with and without deleted_at)
      let [user] = await sql`
        SELECT id, first_name, last_name, is_temporary, first_order, email 
        FROM users 
        WHERE id = ${user_id}
      `;

      // If user has deleted_at column, check it's null
      if (user && 'deleted_at' in user) {
        [user] = await sql`
          SELECT id, first_name, last_name, is_temporary, first_order, email 
          FROM users 
          WHERE id = ${user_id} AND deleted_at IS NULL
        `;
      }

      if (!user) {
        console.error('Validation failed: User not found');
        throw new Error('User not found');
      }

      // Handle cart for guest users
      let finalCartId = cart_id;
      if (user.is_temporary && !cart_id) {
        // Create a new cart for guest user
        const [newCart] = await sql`
          INSERT INTO cart (user_id, total)
          VALUES (${user_id}, 0)
          RETURNING id
        `;
        finalCartId = newCart.id;
        console.log(`✅ Created new cart for guest user ${user_id}, cart_id: ${finalCartId}`);
      }

      let finalAddressId = address_id;
      let finalBillingAddressId = billing_address_id;
      let address;
      let billingAddress;

      if (shipping_data && billing_data) { // Guest mode: create addresses
        // Create shipping address without address_line_2
        const [newAddress] = await sql`
          INSERT INTO addresses (
            user_id, title, address_line_1, landmark, city, state, zip_code, country, created_at
          ) VALUES (
            ${user_id}, 
            ${shipping_data.title || 'Home'}, 
            ${shipping_data.address_line_1}, 
            ${shipping_data.landmark || null}, 
            ${shipping_data.city}, 
            ${shipping_data.state || null}, 
            ${shipping_data.zip_code || null}, 
            ${shipping_data.country}, 
            NOW()
          )
          RETURNING id, country, address_line_1, city, state, zip_code
        `;
        finalAddressId = newAddress.id;
        address = newAddress;

        // Create billing address without address_line_2
        const [newBillingAddress] = await sql`
          INSERT INTO billing_addresses (
            user_id, full_name, email, phone_number, address_line_1, city, state, zip_code, country, created_at
          ) VALUES (
            ${user_id}, 
            ${billing_data.full_name}, 
            ${billing_data.email}, 
            ${billing_data.phone_number || null}, 
            ${billing_data.address_line_1},
            ${billing_data.city}, 
            ${billing_data.state || null}, 
            ${billing_data.zip_code || null}, 
            ${billing_data.country}, 
            NOW()
          )
          RETURNING id
        `;
        finalBillingAddressId = newBillingAddress.id;
        billingAddress = newBillingAddress;
      } else {
        // Logged-in mode: validate existing addresses
        // Validate shipping address - handle both cases
        [address] = await sql`
          SELECT id, country, address_line_1, city, state, zip_code FROM addresses 
          WHERE id = ${address_id} AND user_id = ${user_id}
        `;

        // If address has deleted_at column, check it's null
        if (address && 'deleted_at' in address) {
          [address] = await sql`
            SELECT id, country, address_line_1, city, state, zip_code FROM addresses 
            WHERE id = ${address_id} AND user_id = ${user_id} AND deleted_at IS NULL
          `;
        }

        if (!address) {
          console.error('Validation failed: Shipping address not found');
          throw new Error('Shipping address not found');
        }

        // Handle billing address - check if same as shipping or validate existing
        if (billing_address_id === address_id) {
          // Same as shipping: create billing address from shipping address and user data
          const [userInfo] = await sql`
            SELECT first_name, last_name, email FROM users WHERE id = ${user_id}
          `;

          const [newBillingAddress] = await sql`
            INSERT INTO billing_addresses (
              user_id, full_name, email, phone_number, address_line_1, city, state, zip_code, country, created_at
            ) VALUES (
              ${user_id}, 
              ${`${userInfo.first_name} ${userInfo.last_name}`}, 
              ${userInfo.email}, 
              NULL, 
              ${address.address_line_1},
              ${address.city}, 
              ${address.state}, 
              ${address.zip_code}, 
              ${address.country}, 
              NOW()
            )
            RETURNING id
          `;
          finalBillingAddressId = newBillingAddress.id;
          billingAddress = newBillingAddress;
        } else {
          // Validate existing billing address - handle both cases
          [billingAddress] = await sql`
            SELECT id FROM billing_addresses 
            WHERE id = ${billing_address_id} AND user_id = ${user_id}
          `;

          // If billingAddress has deleted_at column, check it's null
          if (billingAddress && 'deleted_at' in billingAddress) {
            [billingAddress] = await sql`
              SELECT id FROM billing_addresses 
              WHERE id = ${billing_address_id} AND user_id = ${user_id} AND deleted_at IS NULL
            `;
          }

          if (!billingAddress) {
            console.error('Validation failed: Billing address not found');
            throw new Error('Billing address not found');
          }
        }
      }

      // Validate cart if provided (for logged-in users)
      if (finalCartId) {
        let [cart] = await sql`
          SELECT id FROM cart WHERE id = ${finalCartId} AND user_id = ${user_id}
        `;

        // If cart has deleted_at column, check it's null
        if (cart && 'deleted_at' in cart) {
          [cart] = await sql`
            SELECT id FROM cart WHERE id = ${finalCartId} AND user_id = ${user_id} AND deleted_at IS NULL
          `;
        }

        if (!cart) {
          console.error('Validation failed: Cart not found');
          throw new Error('Cart not found');
        }
      }

      // Validate discount
      if (discount < 0) {
        console.error('Validation failed: Discount cannot be negative');
        throw new Error('Discount cannot be negative');
      }

      // Validate delivery option
      if (!['standard', 'international'].includes(delivery_option)) {
        console.error('Validation failed: Invalid delivery option');
        throw new Error('Invalid delivery option');
      }

      // Validate currency
      if (currency !== 'NGN' && currency !== 'USD') {
        console.error('Validation failed: Invalid currency');
        throw new Error('Invalid currency');
      }

      let calculatedSubtotal = 0;
      const orderItems = [];

      // Validate and process items

      for (const item of items) {
        if (!item.variant_id && !item.bundle_id) {
          console.error('Validation failed: Item must have either variant_id or bundle_id', item);
          throw new Error('Item must have either variant_id or bundle_id');
        }

        if (item.variant_id && item.bundle_id) {
          console.error('Validation failed: Item cannot have both variant_id and bundle_id', item);
          throw new Error('Item cannot have both variant_id and bundle_id');
        }

        if (item.price <= 0) {
          console.error(`Validation failed: Invalid price for item: ${item.variant_id || item.bundle_id}`);
          throw new Error(`Invalid price for item: ${item.variant_id || item.bundle_id}`);
        }

        if (item.variant_id) {
          // Fetch product variant, using LEFT JOIN for sizes to handle null size_id
          const [variant] = await sql`
            SELECT pv.id, p.name, p.base_price, pi.image_url, c.color_name, s.size_name, CASE WHEN p.is_new_release = TRUE THEN TRUE ELSE p.allow_preorder END as allow_preorder
            FROM product_variants pv
            JOIN products p ON pv.product_id = p.id
            JOIN colors c ON pv.color_id = c.id
            LEFT JOIN sizes s ON s.id = ${item.size_id || null}
            LEFT JOIN product_images pi ON pv.id = pi.variant_id AND pi.is_primary = true
            WHERE pv.id = ${item.variant_id}
          `;

          if (!variant) {
            console.error(`Validation failed: Product variant ${item.variant_id} not found`);
            throw new Error(`Product variant ${item.variant_id} not found`);
          }

          // Check stock, handle case where size_id is null
          let variantSize;
          if (item.size_id) {
            [variantSize] = await sql`
              SELECT stock_quantity FROM variant_sizes 
              WHERE variant_id = ${item.variant_id} AND size_id = ${item.size_id}
            `;
            if (!variantSize) {
              console.error(`Validation failed: Size ${item.size_id} not found for variant ${item.variant_id}`);
              throw new Error(`Size ${item.size_id} not found for variant ${item.variant_id}`);
            }
          } else {
            // Fallback for products without size; adjust based on your schema
            [variantSize] = await sql`
              SELECT stock_quantity FROM variant_sizes 
              WHERE variant_id = ${item.variant_id}
            `;
            if (!variantSize) {
              console.error(`Validation failed: No stock found for variant ${item.variant_id} without size`);
              throw new Error(`No stock found for variant ${item.variant_id} without size`);
            }
          }

          const { stock_quantity } = variantSize;
          let isPreorderItem = false;

          if (stock_quantity < item.quantity) {
            if (variant.allow_preorder) {
              isPreorderItem = true;
              // Allow purchase even if stock is 0 or less for preorder items
            } else {
              console.error(`Validation failed: Insufficient stock for variant ${item.variant_id}, requested: ${item.quantity}, available: ${stock_quantity}`);
              throw new Error(`Insufficient stock for variant ${item.variant_id}`);
            }
          } else {
            // Even if stock is available, if frontend explicitly says preorder (e.g. forced preorder mode), respect it?
            // Or if variant is marked allow_preorder and user chose preorder option.
            // For simplicity, if stock exists, we fulfill from stock unless item.is_preorder is explicitly true from cart.
          }

          if (item.is_preorder) {
            isPreorderItem = true;
          }

          // Validate price
          let expectedBasePrice = variant.base_price;
          // If it's a preorder item, we might expect a deposit price (e.g. 50%) or full price depending on business logic.
          // The current logic seems to expect 50% for preorder.
          if (isPreorderItem) {
            // Check if price matches full price OR 50% deposit
            const fullPrice = variant.base_price;
            const depositPrice = variant.base_price * 0.5;

            // Convert both to expected currency for comparison
            const expectedFull = convertBasePrice(fullPrice, currency, exchange_rate);
            const expectedDeposit = convertBasePrice(depositPrice, currency, exchange_rate);

            // Allow either full payment or deposit for preorder
            if (Math.abs(expectedFull - item.price) > 0.01 && Math.abs(expectedDeposit - item.price) > 0.01) {
              console.error(`Validation failed: Price mismatch for preorder variant ${item.variant_id}: expected ${expectedFull} or ${expectedDeposit} ${currency}, got ${item.price} ${currency}`);
              // Relax validation for now or throw? Let's throw to be safe but update logic.
              // If the cart item price matches what we expect for preorder, it's valid.
              throw new Error(`Price mismatch for preorder variant ${item.variant_id}`);
            }
          } else {
            const expectedBasePrice =
              variant.base_price !== undefined && variant.base_price !== null
                ? getEffectivePrice(variant.base_price, { isSoldOut: false, isPreorder: false })
                : variant.base_price;
            const expectedPrice = convertBasePrice(expectedBasePrice, currency, exchange_rate);

            if (Math.abs(expectedPrice - item.price) > 0.01) {
              console.error(`Validation failed: Price mismatch for variant ${item.variant_id}: expected ${expectedPrice} ${currency}, got ${item.price} ${currency}`);
              throw new Error(`Price mismatch for variant ${item.variant_id}: expected ${expectedPrice} ${currency}, got ${item.price} ${currency}`);
            }
          }

          calculatedSubtotal += item.price * item.quantity;
          orderItems.push({
            variant_id: item.variant_id,
            size_id: item.size_id || null,
            quantity: item.quantity,
            price: item.price,
            product_name: variant.name,
            image_url: variant.image_url,
            color_name: variant.color_name,
            size_name: item.size_name || variant.size_name, // Use size_name from cart item, fallback to variant.size_name
            is_preorder: isPreorderItem
          });
        } else if (item.bundle_id) {
          // Fetch bundle
          const [bundle] = await sql`
            SELECT b.id, b.name, b.bundle_price, b.bundle_type, bi.image_url
            FROM bundles b
            LEFT JOIN bundle_images bi ON b.id = bi.bundle_id AND bi.is_primary = true
            WHERE b.id = ${item.bundle_id}
          `;

          if (!bundle) {
            console.error(`Validation failed: Bundle ${item.bundle_id} not found`);
            throw new Error(`Bundle ${item.bundle_id} not found`);
          }

          // Validate bundle item count matches bundle type
          const expectedItemCount = bundle.bundle_type === '3-in-1' ? 3 : 5;
          if (item.bundle_items && item.bundle_items.length !== expectedItemCount) {
            console.error(`Validation failed: Invalid bundle configuration: ${bundle.bundle_type} bundle requires exactly ${expectedItemCount} items, but ${item.bundle_items.length} were provided`);
            throw new Error(`Invalid bundle configuration: ${bundle.bundle_type} bundle requires exactly ${expectedItemCount} items, but ${item.bundle_items.length} were provided`);
          }

          // Validate bundle items (from frontend payload)
          const bundleItemsDetails = [];
          let isBundlePreorder = Boolean(item.is_preorder);
          if (item.bundle_items && Array.isArray(item.bundle_items)) {
            for (const bi of item.bundle_items) {
              const [variant] = await sql`
                SELECT pv.id AS variant_id, pv.product_id, p.name AS product_name, 
                       c.color_name, s.size_name, pi.image_url, CASE WHEN p.is_new_release = TRUE THEN TRUE ELSE p.allow_preorder END as allow_preorder
                FROM product_variants pv
                JOIN products p ON pv.product_id = p.id
                JOIN colors c ON pv.color_id = c.id
                LEFT JOIN sizes s ON s.id = ${bi.size_id || null}
                LEFT JOIN product_images pi ON pv.id = pi.variant_id AND pi.is_primary = true
                WHERE pv.id = ${bi.variant_id}
              `;

              if (!variant) {
                console.error(`Validation failed: Bundle item variant ${bi.variant_id} not found`);
                throw new Error(`Bundle item variant ${bi.variant_id} not found`);
              }

              let variantSize;
              if (bi.size_id) {
                [variantSize] = await sql`
                  SELECT stock_quantity FROM variant_sizes 
                  WHERE variant_id = ${bi.variant_id} AND size_id = ${bi.size_id}
                `;
                if (!variantSize) {
                  console.error(`Validation failed: Size ${bi.size_id} not found for bundle item variant ${bi.variant_id}`);
                  throw new Error(`Size ${bi.size_id} not found for bundle item variant ${bi.variant_id}`);
                }
              } else {
                [variantSize] = await sql`
                  SELECT stock_quantity FROM variant_sizes 
                  WHERE variant_id = ${bi.variant_id}
                `;
                if (!variantSize) {
                  console.error(`Validation failed: No stock found for bundle item variant ${bi.variant_id} without size`);
                  throw new Error(`No stock found for bundle item variant ${bi.variant_id} without size`);
                }
              }

              if (variantSize.stock_quantity < item.quantity) {
                if (variant.allow_preorder) {
                  isBundlePreorder = true;
                } else if (!item.is_preorder) {
                  console.error(`Validation failed: Insufficient stock for bundle item variant ${bi.variant_id}, requested: ${item.quantity}, available: ${variantSize.stock_quantity}`);
                  throw new Error(`Insufficient stock for bundle item variant ${bi.variant_id}`);
                }
              }

              bundleItemsDetails.push({
                variant_id: bi.variant_id,
                size_id: bi.size_id || null,
                product_name: variant.product_name,
                color_name: variant.color_name,
                size_name: variant.size_name,
                image_url: variant.image_url,
              });
            }
          } else {
            console.warn(`No bundle_items provided for bundle ${item.bundle_id}; assuming no stock update needed`);
          }

          // Validate bundle price
          if (isBundlePreorder) {
            const fullPrice = bundle.bundle_price;
            const depositPrice = bundle.bundle_price * 0.5;
            const expectedFull = convertBasePrice(fullPrice, currency, exchange_rate);
            const expectedDeposit = convertBasePrice(depositPrice, currency, exchange_rate);
            if (Math.abs(expectedFull - item.price) > 0.01 && Math.abs(expectedDeposit - item.price) > 0.01) {
              console.error(`Validation failed: Price mismatch for preorder bundle ${item.bundle_id}: expected ${expectedFull} or ${expectedDeposit} ${currency}, got ${item.price} ${currency}`);
              throw new Error(`Price mismatch for preorder bundle ${item.bundle_id}`);
            }
          } else {
            const expectedBundleBase =
              bundle.bundle_price !== undefined && bundle.bundle_price !== null
                ? getEffectivePrice(bundle.bundle_price, { isSoldOut: false, isPreorder: false })
                : bundle.bundle_price;
            const expectedPrice = convertBasePrice(expectedBundleBase, currency, exchange_rate);
            if (Math.abs(expectedPrice - item.price) > 0.01) {
              console.error(`Validation failed: Price mismatch for bundle ${item.bundle_id}: expected ${expectedPrice} ${currency}, got ${item.price} ${currency}`);
              throw new Error(`Price mismatch for bundle ${item.bundle_id}: expected ${expectedPrice} ${currency}, got ${item.price} ${currency}`);
            }
          }

          calculatedSubtotal += item.price * item.quantity;
          orderItems.push({
            bundle_id: item.bundle_id,
            quantity: item.quantity,
            price: item.price,
            product_name: bundle.name,
            image_url: bundle.image_url,
            bundle_details: JSON.stringify(bundleItemsDetails),
            is_preorder: isBundlePreorder
          });
        }
      }

      // Calculate shipping and tax
      if (delivery_option === 'standard' && address.country.toLowerCase() === 'nigeria') {
        if (shipping_cost < 0) {
          console.error('Validation failed: Invalid shipping cost');
          throw new Error('Invalid shipping cost');
        }
        calculatedSubtotal += shipping_cost;
      } else if (delivery_option === 'international') {
        const intlCost = Number(shipping_cost) || 0;
        if (intlCost > 0) {
          // Fee is charged upfront: verify it against our own rate table.
          const expectedUsd = getInternationalShippingUSD(address.country);
          if (intlCost < expectedUsd * MIN_NGN_PER_USD || intlCost > expectedUsd * MAX_NGN_PER_USD) {
            console.error(`Validation failed: International shipping cost ${intlCost} NGN outside expected band for ${address.country} ($${expectedUsd})`);
            throw new Error('Invalid international shipping cost');
          }
          calculatedSubtotal += intlCost;
        }
        // intlCost === 0: legacy client, fee invoiced separately (delivery_fee_paid = false)
      }

      const calculatedTax = tax || (delivery_option === 'international' ? Number((calculatedSubtotal * 0.05).toFixed(2)) : 0);
      const calculatedTotal = Number((calculatedSubtotal - discount + calculatedTax).toFixed(2));

      if (Math.abs(calculatedTotal - total) > 0.01) {
        console.error(`Validation failed: Total mismatch: calculated ${calculatedTotal} ${currency}, provided ${total} ${currency}, discount ${discount}`);
        throw new Error(`Total mismatch: calculated ${calculatedTotal} ${currency}, provided ${total} ${currency}, discount ${discount}`);
      }

      // Validate base_currency_total
      const expectedBaseTotal = convertToNairaTotal(total, currency, exchange_rate);
      if (Math.abs(expectedBaseTotal - base_currency_total) > 1) {
        console.error(`Validation failed: Base currency total mismatch: expected ${expectedBaseTotal} NGN, got ${base_currency_total} NGN`);
        throw new Error(`Base currency total mismatch: expected ${expectedBaseTotal} NGN, got ${base_currency_total} NGN`);
      }

      // Try to insert order with idempotency key
      let order;
      try {

        [order] = await sql`
          INSERT INTO orders (
            user_id, address_id, billing_address_id, cart_id, total, discount, tax, shipping_method_id, shipping_cost,
            shipping_country, payment_method, payment_status, status, currency, reference, note, exchange_rate,
            base_currency_total, converted_total, delivery_fee_paid, idempotency_key
          ) VALUES (
            ${user_id}, ${finalAddressId}, ${finalBillingAddressId}, ${finalCartId}, ${total}, ${discount}, 
            ${calculatedTax}, ${shipping_method_id}, ${shipping_cost},
            ${address.country}, ${payment_method}, 'pending', 'pending', ${currency}, ${reference}, ${note}, 
            ${exchange_rate}, ${base_currency_total}, ${converted_total}, 
            ${address.country.toLowerCase() === 'nigeria' || (delivery_option === 'international' && Number(shipping_cost) > 0)}, ${idempotencyKey || null}
          )
          RETURNING id
        `;
      } catch (insertErr) {
        // Handle unique constraint violation
        if (insertErr.code === '23505') { // PostgreSQL unique violation
          console.log('Unique constraint violation, checking for existing order');

          // Re-check for existing order by reference
          [existingOrder] = await sql`
            SELECT id, payment_status, status FROM orders WHERE reference = ${reference} AND deleted_at IS NULL
          `;

          if (existingOrder) {
            console.log('Found existing order with reference:', { reference: String(reference).replace(/[^a-zA-Z0-9-_]/g, ''), order: existingOrder });

            // If order exists and payment is pending, return the existing order
            if (existingOrder.payment_status === 'pending' && existingOrder.status === 'pending') {
              return res.status(200).json({
                order: { id: existingOrder.id, reference, discount },
                message: 'Order already exists with pending payment'
              });
            }

            // If order exists with different status, return error
            return res.status(409).json({
              error: 'Order with this reference already exists',
              order_id: existingOrder.id,
              payment_status: existingOrder.payment_status,
              status: existingOrder.status
            });
          }

          // If idempotency key was provided, check by idempotency key
          if (idempotencyKey) {
            [existingOrder] = await sql`
              SELECT id, payment_status, status, reference FROM orders 
              WHERE idempotency_key = ${idempotencyKey} AND deleted_at IS NULL
            `;

            if (existingOrder) {
              console.log(`Found existing order with idempotency key:`, existingOrder);

              // If order exists and payment is pending, return the existing order
              if (existingOrder.payment_status === 'pending' && existingOrder.status === 'pending') {
                return res.status(200).json({
                  order: { id: existingOrder.id, reference: existingOrder.reference, discount },
                  message: 'Order already exists with pending payment'
                });
              }

              // If order exists with different status, return error
              return res.status(409).json({
                error: 'Order with this idempotency key already exists',
                order_id: existingOrder.id,
                payment_status: existingOrder.payment_status,
                status: existingOrder.status
              });
            }
          }

          // If we can't find the existing order, throw the original error
          throw insertErr;
        } else {
          // For other errors, just throw them
          throw insertErr;
        }
      }

      const orderId = order.id;

      // Insert order items and update stock
      for (const item of orderItems) {
        // Validate that size information is not missing for items that should have sizes
        if (item.variant_id && item.size_id && !item.size_name) {
          console.warn(`⚠️ Missing size_name for variant ${item.variant_id}, size ${item.size_id} in order ${orderId}`);
          // Try to get size name from sizes table as fallback
          try {
            const [sizeInfo] = await sql`SELECT size_name FROM sizes WHERE id = ${item.size_id}`;
            if (sizeInfo) {
              item.size_name = sizeInfo.size_name;
              console.log(`✅ Retrieved size name from sizes table: ${sizeInfo.size_name}`);
            }
          } catch (sizeError) {
            console.error(`❌ Failed to retrieve size name for size_id ${item.size_id}:`, sizeError.message);
          }
        }

        await sql`
          INSERT INTO order_items (
            order_id, variant_id, bundle_id, quantity, price, size_id, product_name, image_url, 
            color_name, size_name, bundle_details, is_preorder
          ) VALUES (
            ${orderId}, ${item.variant_id || null}, ${item.bundle_id || null}, ${item.quantity}, 
            ${item.price}, ${item.size_id || null}, ${item.product_name}, ${item.image_url},
            ${item.color_name || null}, ${item.size_name || null}, ${item.bundle_details || '[]'}, ${item.is_preorder || false}
          )
        `;

        if (item.variant_id) {
          // Update stock for variant
          if (item.size_id) {
            const [updateResult] = await sql`
              UPDATE variant_sizes 
              SET stock_quantity = stock_quantity - ${item.quantity} 
              WHERE variant_id = ${item.variant_id} AND size_id = ${item.size_id}
              RETURNING stock_quantity
            `;
            if (!updateResult) {
              console.error(`Stock update failed: No stock found for variant ${item.variant_id}, size ${item.size_id}`);
              throw new Error(`Failed to update stock for variant ${item.variant_id}, size ${item.size_id}`);
            }
            console.log(`Updated stock for variant ${item.variant_id}, size ${item.size_id}: ${updateResult.stock_quantity}`);
          } else {
            const [updateResult] = await sql`
              UPDATE variant_sizes 
              SET stock_quantity = stock_quantity - ${item.quantity} 
              WHERE variant_id = ${item.variant_id}
              RETURNING stock_quantity
            `;
            if (!updateResult) {
              console.error(`Stock update failed: No stock found for variant ${item.variant_id} without size`);
              throw new Error(`Failed to update stock for variant ${item.variant_id} without size`);
            }
            console.log(`Updated stock for variant ${item.variant_id} without size: ${updateResult.stock_quantity}`);
          }
        } else if (item.bundle_id) {
          const bundleItems = item.bundle_details ? JSON.parse(item.bundle_details) : [];
          for (const bi of bundleItems) {
            if (bi.size_id) {
              const [updateResult] = await sql`
                UPDATE variant_sizes 
                SET stock_quantity = stock_quantity - ${item.quantity} 
                WHERE variant_id = ${bi.variant_id} AND size_id = ${bi.size_id}
                RETURNING stock_quantity
              `;
              if (!updateResult) {
                console.error(`Stock update failed: No stock found for bundle item variant ${bi.variant_id}, size ${bi.size_id}`);
                throw new Error(`Failed to update stock for bundle item variant ${bi.variant_id}, size ${bi.size_id}`);
              }
              console.log(`Updated stock for bundle item variant ${bi.variant_id}, size ${bi.size_id}: ${updateResult.stock_quantity}`);
            } else {
              const [updateResult] = await sql`
                UPDATE variant_sizes 
                SET stock_quantity = stock_quantity - ${item.quantity} 
                WHERE variant_id = ${bi.variant_id}
                RETURNING stock_quantity
              `;
              if (!updateResult) {
                console.error(`Stock update failed: No stock found for bundle item variant ${bi.variant_id} without size`);
                throw new Error(`Failed to update stock for bundle item variant ${bi.variant_id} without size`);
              }
              console.log(`Updated stock for bundle item variant ${bi.variant_id} without size: ${updateResult.stock_quantity}`);
            }
          }
        }
      }

      // Update user's first_order status if this is their first order
      if (user.first_order === true || user.first_order === 1) {
        await sql`
          UPDATE users 
          SET first_order = false 
          WHERE id = ${user_id}
        `;
        console.log(`✅ Updated first_order status for user ${user_id}`);
      }

      // Send notification for international orders whose delivery fee still needs invoicing
      if (address.country.toLowerCase() !== 'nigeria' && !(Number(shipping_cost) > 0)) {
        try {
          await sendAdminDeliveryFeeNotification(
            orderId,
            `${user.first_name} ${user.last_name}`,
            address.country,
            {
              address_line_1: address.address_line_1,
              city: address.city,
              state: address.state || '',
              zip_code: address.zip_code,
            }
          );
        } catch (notificationError) {
          console.error('Failed to send admin notification:', notificationError);
          // Don't fail the order creation if notification fails
        }
      }

      console.log(`✅ Created order ${orderId} for user ${user_id} (${user.is_temporary ? 'temporary' : 'permanent'}) with reference ${reference}, discount ${discount}`);
      res.status(201).json({ order: { id: orderId, reference, discount } });
    });
  } catch (err) {
    console.error('❌ Error creating order:', err.message, err.stack);
    console.error('Request body:', req.body);
    res.status(500).json({
      error: err.message,
      details: err.stack,
      request: req.body
    });
  }
};

export const verifyOrderByReference = async (req, res) => {
  try {
    const { reference } = req.params;
    if (!reference) {
      return res.status(400).json({ error: 'Reference is required' });
    }

    // First try without deleted_at
    let [order] = await sql`
      SELECT 
        o.id, o.user_id, o.total, o.discount, o.tax, o.shipping_method_id, o.shipping_cost, o.shipping_country, 
        o.payment_method, o.payment_status, o.status, o.created_at, o.reference, o.note, o.currency,
        o.delivery_fee_paid
      FROM orders o
      WHERE o.reference = ${reference}
    `;

    // If order exists and has deleted_at column, check it's null
    if (order && 'deleted_at' in order) {
      [order] = await sql`
        SELECT 
          o.id, o.user_id, o.total, o.discount, o.tax, o.shipping_method_id, o.shipping_cost, o.shipping_country, 
          o.payment_method, o.payment_status, o.status, o.created_at, o.reference, o.note, o.currency,
          o.delivery_fee_paid
        FROM orders o
        WHERE o.reference = ${reference} AND o.deleted_at IS NULL
      `;
    }

    if (!order) {
      console.log('❌ Order not found for reference:', { reference: String(reference).replace(/[^a-zA-Z0-9-_]/g, '') });
      return res.status(404).json({ error: 'Order not found' });
    }

    console.log('✅ verifyOrderByReference: Fetched order with reference:', { reference: String(reference).replace(/[^a-zA-Z0-9-_]/g, ''), order });
    res.status(200).json(order);
  } catch (err) {
    console.error('❌ Error verifying order by reference:', err.message);
    res.status(500).json({ error: 'Failed to verify order' });
  }
};

export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;

    await sql.begin(async (sql) => {
      // First try without deleted_at
      let [order] = await sql`SELECT * FROM orders WHERE id = ${orderId}`;

      // If order exists and has deleted_at column, check it's null
      if (order && 'deleted_at' in order) {
        [order] = await sql`SELECT * FROM orders WHERE id = ${orderId} AND deleted_at IS NULL`;
      }

      if (!order) {
        throw new Error('Order not found');
      }

      const items = await sql`SELECT * FROM order_items WHERE order_id = ${orderId}`;

      for (const item of items) {
        if (item.variant_id) {
          // Restore stock for variant
          if (item.size_id) {
            const [updateResult] = await sql`
              UPDATE variant_sizes 
              SET stock_quantity = stock_quantity + ${item.quantity} 
              WHERE variant_id = ${item.variant_id} AND size_id = ${item.size_id}
              RETURNING stock_quantity
            `;
            if (!updateResult) {
              console.error(`Stock restore failed: No stock found for variant ${item.variant_id}, size ${item.size_id}`);
              throw new Error(`Failed to restore stock for variant ${item.variant_id}, size ${item.size_id}`);
            }
            console.log(`Restored stock for variant ${item.variant_id}, size ${item.size_id}: ${updateResult.stock_quantity}`);
          } else {
            const [updateResult] = await sql`
              UPDATE variant_sizes 
              SET stock_quantity = stock_quantity + ${item.quantity} 
              WHERE variant_id = ${item.variant_id} LIMIT 1
              RETURNING stock_quantity
            `;
            if (!updateResult) {
              console.error(`Stock restore failed: No stock found for variant ${item.variant_id} without size`);
              throw new Error(`Failed to restore stock for variant ${item.variant_id} without size`);
            }
            console.log(`Restored stock for variant ${item.variant_id} without size: ${updateResult.stock_quantity}`);
          }
        } else if (item.bundle_id) {
          const bundleItems = item.bundle_details ? JSON.parse(item.bundle_details) : [];
          for (const bi of bundleItems) {
            if (bi.size_id) {
              const [updateResult] = await sql`
                UPDATE variant_sizes 
                SET stock_quantity = stock_quantity + ${item.quantity} 
                WHERE variant_id = ${bi.variant_id} AND size_id = ${bi.size_id}
                RETURNING stock_quantity
              `;
              if (!updateResult) {
                console.error(`Stock restore failed: No stock found for bundle item variant ${bi.variant_id}, size ${bi.size_id}`);
                throw new Error(`Failed to restore stock for bundle item variant ${bi.variant_id}, size ${bi.size_id}`);
              }
              console.log(`Restored stock for bundle item variant ${bi.variant_id}, size ${bi.size_id}: ${updateResult.stock_quantity}`);
            } else {
              const [updateResult] = await sql`
                UPDATE variant_sizes 
                SET stock_quantity = stock_quantity + ${item.quantity} 
                WHERE variant_id = ${bi.variant_id} LIMIT 1
                RETURNING stock_quantity
              `;
              if (!updateResult) {
                console.error(`Stock restore failed: No stock found for bundle item variant ${bi.variant_id} without size`);
                throw new Error(`Failed to restore stock for bundle item variant ${bi.variant_id} without size`);
              }
              console.log(`Restored stock for bundle item variant ${bi.variant_id} without size: ${updateResult.stock_quantity}`);
            }
          }
        }
      }

      // Mark order as cancelled instead of deleting it
      await sql`
        UPDATE orders 
        SET status = 'cancelled', updated_at = NOW() 
        WHERE id = ${orderId}
      `;

      console.log(`✅ Cancelled order ${orderId}`);
      res.json({ message: 'Order cancelled and stock restored' });
    });
  } catch (err) {
    console.error('❌ Error cancelling order:', err.message);
    res.status(500).json({ error: 'Failed to cancel order' });
  }
};

export const getOrdersByUser = async (req, res) => {
  try {
    const { userId } = req.params;
    if (req.user.id !== parseInt(userId) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Unauthorized access' });
    }

    // First try without deleted_at
    let orders = await sql`
      SELECT 
        o.id, o.user_id, o.total, o.discount, o.tax, o.shipping_method, o.shipping_cost, o.shipping_country, 
        o.payment_method, o.payment_status, o.status, o.created_at, o.reference, o.note, o.currency
      FROM orders o
      WHERE o.user_id = ${userId}
      ORDER BY o.created_at DESC
    `;

    // If orders exist and have deleted_at column, filter out deleted ones
    if (orders.length > 0 && 'deleted_at' in orders[0]) {
      orders = await sql`
        SELECT 
          o.id, o.user_id, o.total, o.discount, o.tax, o.shipping_method, o.shipping_cost, o.shipping_country, 
          o.payment_method, o.payment_status, o.status, o.created_at, o.reference, o.note, o.currency
        FROM orders o
        WHERE o.user_id = ${userId} AND o.deleted_at IS NULL
        ORDER BY o.created_at DESC
      `;
    }

    const formattedOrders = orders.map(order => ({
      ...order,
      shipping_country_name: Country.getAllCountries().find(c => c.name.toLowerCase() === order.shipping_country.toLowerCase())?.name || order.shipping_country,
    }));

    console.log('getOrdersByUser: Fetched orders for user:', { userId: String(userId).replace(/[^a-zA-Z0-9-_]/g, ''), orderCount: orders.length });
    res.status(200).json(formattedOrders);
  } catch (err) {
    console.error('❌ Error fetching user orders:', err.message);
    res.status(500).json({ error: 'Failed to fetch user orders' });
  }
};



export const getOrderById = async (req, res) => {
  try {
    const { id } = req.params;

    // Check if user has permission to access this order
    if (!req.user.isAdmin) {
      // First try without deleted_at
      let [orderCheck] = await sql`SELECT user_id FROM orders WHERE id = ${id}`;

      // If order exists and has deleted_at column, check it's null
      if (orderCheck && 'deleted_at' in orderCheck) {
        [orderCheck] = await sql`SELECT user_id FROM orders WHERE id = ${id} AND deleted_at IS NULL`;
      }

      if (!orderCheck || req.user.id !== orderCheck.user_id) {
        return res.status(403).json({ error: 'Unauthorized access' });
      }
    }

    // First try without deleted_at
    let [order] = await sql`
      SELECT 
        o.*, 
        u.first_name, u.last_name, u.email,
        a.address_line_1, a.address_line_2, a.city, a.state, a.zip_code, a.country as shipping_country_code,
        ba.full_name as billing_full_name, ba.email as billing_email, ba.phone_number, 
        ba.address_line_1 as billing_address_line_1, ba.address_line_2 as billing_address_line_2,
        ba.city as billing_city, ba.state as billing_state, ba.zip_code as billing_zip_code
      FROM orders o
      JOIN users u ON o.user_id = u.id
      JOIN addresses a ON o.address_id = a.id
      JOIN billing_addresses ba ON o.billing_address_id = ba.id
      WHERE o.id = ${id}
    `;

    // If order exists and has deleted_at column, check it's null
    if (order && 'deleted_at' in order) {
      [order] = await sql`
        SELECT 
          o.*, 
          u.first_name, u.last_name, u.email,
          a.address_line_1, a.address_line_2, a.city, a.state, a.zip_code, a.country as shipping_country_code,
          ba.full_name as billing_full_name, ba.email as billing_email, ba.phone_number, 
          ba.address_line_1 as billing_address_line_1, ba.address_line_2 as billing_address_line_2,
          ba.city as billing_city, ba.state as billing_state, ba.zip_code as billing_zip_code
        FROM orders o
        JOIN users u ON o.user_id = u.id
        JOIN addresses a ON o.address_id = a.id
        JOIN billing_addresses ba ON o.billing_address_id = ba.id
        WHERE o.id = ${id} AND o.deleted_at IS NULL
      `;
    }

    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const items = await sql`
      SELECT oi.*, p.name as product_name
      FROM order_items oi
      LEFT JOIN product_variants pv ON oi.variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      WHERE oi.order_id = ${id}
    `;

    const formattedOrder = {
      ...order,
      shipping_country_name: Country.getAllCountries().find(c => c.name.toLowerCase() === order.shipping_country.toLowerCase())?.name || order.shipping_country,
      items,
    };

    console.log('getOrderById: Fetched order:', { id: String(id).replace(/[^a-zA-Z0-9-_]/g, ''), orderId: formattedOrder.id });
    res.status(200).json(formattedOrder);
  } catch (err) {
    console.error('❌ Error fetching order:', err.message);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
};