
import sql from '../../db/index.js';
import { getSalePricing, isSizesOutOfStock } from '../../utils/salePricing.js';

export const getShopAll = async (req, res) => {
  try {
    const { category } = req.query;
    const catLower = category ? category.toLowerCase() : 'all';

    let productQuery = sql`
      SELECT 
        p.id AS product_id,
        p.base_price AS price,
        pv.id AS variant_id,
        pv.name AS variant_name,
        pv.video_url,
        (
          SELECT pi.image_url 
          FROM product_images pi 
          WHERE pi.variant_id = pv.id
          ORDER BY COALESCE(pi.sort_order, 0) ASC, pi.is_primary DESC, pi.id ASC
          LIMIT 1
        ) AS primary_image,
        c.color_name,
        p.category,
        p.gender,
        p.created_at,
        p.is_new_release,
        CASE WHEN p.is_new_release = TRUE THEN TRUE ELSE p.allow_preorder END AS allow_preorder,
        (
          SELECT COALESCE(json_agg(
            json_build_object(
              'stock_quantity', vs.stock_quantity
            )
          ), '[]'::json)
          FROM variant_sizes vs
          WHERE vs.variant_id = pv.id
        ) AS sizes
      FROM products p
      JOIN product_variants pv ON p.id = pv.product_id
      JOIN colors c ON pv.color_id = c.id
      WHERE p.is_active = TRUE AND pv.is_active = TRUE
    `;

    let bundleQuery = sql`
      SELECT 
        b.id,
        p.id AS product_id,
        b.name,
        b.bundle_price AS price,
        b.video_url,
        p.category,
        p.gender,
        p.created_at,
        p.is_new_release,
        CASE WHEN p.is_new_release = TRUE THEN TRUE ELSE p.allow_preorder END AS allow_preorder,
        ARRAY_AGG(b.bundle_type) AS bundle_types,
        (
          SELECT COALESCE(SUM(vs.stock_quantity), 0)
          FROM product_variants pv_s
          JOIN variant_sizes vs ON vs.variant_id = pv_s.id
          WHERE pv_s.product_id = p.id AND pv_s.is_active = TRUE
        ) AS total_stock,
        (
          SELECT bi.image_url
          FROM bundle_images bi
          WHERE bi.bundle_id = b.id
          ORDER BY COALESCE(bi.sort_order, 0) ASC, bi.is_primary DESC, bi.id ASC
          LIMIT 1
        ) AS image
      FROM bundles b
      JOIN products p ON b.product_id = p.id
      WHERE b.is_active = TRUE
    `;

    // Apply Filters
    if (catLower === 'his') {
      productQuery = sql`${productQuery} AND (p.gender = 'Male' OR p.gender = 'Unisex')`;
      bundleQuery = sql`${bundleQuery} AND (p.gender = 'Male' OR p.gender = 'Unisex')`;
    } else if (catLower === 'hers') {
      productQuery = sql`${productQuery} AND (p.gender = 'Female' OR p.gender = 'Unisex')`;
      bundleQuery = sql`${bundleQuery} AND (p.gender = 'Female' OR p.gender = 'Unisex')`;
    } else if (catLower === 'new') {
      productQuery = sql`${productQuery} AND p.is_new_release = TRUE`;
      bundleQuery = sql`${bundleQuery} AND p.is_new_release = TRUE`;
    } else if (catLower === '3in1') {
      // Legacy/Direct support if needed, though frontend might not use it anymore
      bundleQuery = sql`${bundleQuery} AND b.bundle_type = '3-in-1'`;
      // Don't fetch products for bundle-only filter
      productQuery = sql`${productQuery} AND 1=0`; 
    } else if (catLower === '5in1') {
      bundleQuery = sql`${bundleQuery} AND b.bundle_type = '5-in-1'`;
      productQuery = sql`${productQuery} AND 1=0`;
    } else if (catLower === 'briefs') {
      // Robust filter for briefs (name or category)
      const keyword = '%brief%';
      const keyword2 = '%boxer%';
      const keyword3 = '%trunk%';
      const keyword4 = '%underwear%';
      
      productQuery = sql`${productQuery} AND (
        LOWER(p.category) LIKE '%brief%' OR 
        p.name ILIKE ${keyword} OR 
        p.name ILIKE ${keyword2} OR 
        p.name ILIKE ${keyword3} OR 
        p.name ILIKE ${keyword4}
      )`;
      
      bundleQuery = sql`${bundleQuery} AND (
        LOWER(p.category) LIKE '%brief%' OR 
        b.bundle_type ILIKE ${keyword} OR 
        b.bundle_type ILIKE ${keyword2}
      )`;
    } else if (catLower === 'lounge sets' || catLower === 'lounge set') {
      // User requested "Lounge Sets" to show ALL female products
      productQuery = sql`${productQuery} AND (LOWER(p.gender) = 'female' OR LOWER(p.gender) = 'unisex')`;
      bundleQuery = sql`${bundleQuery} AND (LOWER(p.gender) = 'female' OR LOWER(p.gender) = 'unisex')`;
    } else if (catLower !== 'all') {
        // Fallback for specific categories like 'briefs' if still used directly
        productQuery = sql`${productQuery} AND LOWER(p.category) = ${catLower}`;
        bundleQuery = sql`${bundleQuery} AND LOWER(p.category) = ${catLower}`;
    }

    // Finish Bundle Query Group By
    bundleQuery = sql`${bundleQuery} GROUP BY b.id, p.id, b.name, b.bundle_price, b.video_url, p.category, p.gender, p.created_at, p.is_new_release, p.allow_preorder`;

    // Execute in parallel
    const [products, bundles] = await Promise.all([productQuery, bundleQuery]);

    // Format Products
    const formattedProducts = products.map(row => {
      const isOutOfStock = isSizesOutOfStock(row.sizes);
      const isPreorder = isOutOfStock && Boolean(row.allow_preorder);
      const isSoldOut = isOutOfStock && !isPreorder;
      const pricing = getSalePricing(row.price, { isSoldOut: isOutOfStock, isPreorder });

      return {
        id: row.product_id,
        name: row.variant_name,
        price: pricing.price,
        original_price: pricing.original_price,
        discount_percentage: pricing.discount_percentage,
        is_on_sale: pricing.is_on_sale,
        is_sold_out: isSoldOut,
        image: row.primary_image || 'https://via.placeholder.com/300x300?text=No+Image',
        video_url: row.video_url || null,
        color: row.color_name,
        variantId: row.variant_id,
        category: row.category,
        gender: row.gender,
        is_product: true,
        sizes: row.sizes,
        created_at: row.created_at,
        is_new_release: row.is_new_release,
        allow_preorder: row.allow_preorder
      };
    });

    // Format Bundles
    const formattedBundles = bundles.map(row => {
      const hasStockInfo = row.total_stock !== undefined && row.total_stock !== null;
      const isOutOfStock = hasStockInfo ? Number(row.total_stock) <= 0 : false;
      const isPreorder = isOutOfStock && Boolean(row.allow_preorder);
      const isSoldOut = isOutOfStock && !isPreorder;
      const pricing = getSalePricing(row.price, { isSoldOut: isOutOfStock, isPreorder });

      return {
        id: row.id,
        name: row.name,
        price: pricing.price,
        original_price: pricing.original_price,
        discount_percentage: pricing.discount_percentage,
        is_on_sale: pricing.is_on_sale,
        is_sold_out: isSoldOut,
        total_stock: hasStockInfo ? Number(row.total_stock) : null,
        image: row.image || 'https://via.placeholder.com/300x300?text=No+Image',
        video_url: row.video_url || null,
        is_product: false,
        bundle_types: row.bundle_types,
        category: row.category,
        gender: row.gender,
        created_at: row.created_at,
        is_new_release: row.is_new_release,
        allow_preorder: row.allow_preorder
      };
    });

    // Combine
    const allItems = [...formattedProducts, ...formattedBundles];

    // 0 = Available/in-stock, 1 = Out-of-stock pre-order, 2 = Sold out
    const getAvailabilityRank = (item) => {
      if (!item?.is_product) {
        return item?.is_sold_out ? (item.allow_preorder ? 1 : 2) : 0;
      }
      const sizes = item.sizes;
      const isOutOfStock = isSizesOutOfStock(sizes);
      if (!isOutOfStock) return 0;
      return item.allow_preorder ? 1 : 2;
    };

    // Sort: Availability (In-stock -> Pre-order -> Sold out) -> New Releases -> Featured (Espresso Martini) -> Creation date (newest first)
    allItems.sort((a, b) => {
      // 1. Availability Priority
      const rankDiff = getAvailabilityRank(a) - getAvailabilityRank(b);
      if (rankDiff !== 0) return rankDiff;

      // 2. New Release Priority
      if (a.is_new_release && !b.is_new_release) return -1;
      if (!a.is_new_release && b.is_new_release) return 1;

      // 3. Featured priority: Espresso Martini
      const aIsEspresso = (a.name || '').toLowerCase().includes('espresso martini');
      const bIsEspresso = (b.name || '').toLowerCase().includes('espresso martini');
      if (aIsEspresso && !bIsEspresso) return -1;
      if (!aIsEspresso && bIsEspresso) return 1;

      // 4. Creation Date (Newest first)
      return new Date(b.created_at) - new Date(a.created_at);
    });

    return res.status(200).json(allItems);

  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({
      message: 'Failed to fetch shop items',
      error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
};
