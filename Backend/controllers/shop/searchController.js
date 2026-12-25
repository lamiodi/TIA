// controllers/shop/searchController.js
import sql from '../../db/index.js';
import { getSalePricing, isSizesOutOfStock } from '../../utils/salePricing.js';

export const searchProducts = async (req, res) => {
  try {
    const { q } = req.query;
    
    if (!q || q.trim() === '') {
      return res.status(400).json({ message: 'Search query is required' });
    }
    
    const searchTerm = `%${q.trim().toLowerCase()}%`;
    
    // Check if search term matches a category
    const isCategorySearch = [
      'brief', 'briefs', 
      'gym', 'gymwear', 
      'set', 'sets', 'bundle', 'bundles',
      'new', 'new arrivals', 
      '3in1', '3 in 1', 
      '5in1', '5 in 1'
    ].includes(q.trim().toLowerCase());
    
    // Search in products
    let productQuery = sql`
      SELECT 
        p.id AS product_id,
        p.base_price AS price,
        pv.id AS variant_id,
        pv.name AS variant_name,
        pv.video_url,
        p.name AS product_name,
        p.created_at,
        p.category,
        p.allow_preorder,
        (
          SELECT pi.image_url 
          FROM product_images pi 
          WHERE pi.variant_id = pv.id
          ORDER BY COALESCE(pi.sort_order, 0) ASC, pi.is_primary DESC, pi.id ASC
          LIMIT 1
        ) AS primary_image,
        c.color_name,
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
    
    // If it's a category search, filter by category
    if (isCategorySearch) {
      const categoryMap = {
        'brief': 'Briefs',
        'briefs': 'Briefs',
        'gym': 'Gymwears',
        'gymwear': 'Gymwears',
        'set': 'Sets',
        'sets': 'Sets',
        'bundle': 'Sets',
        'bundles': 'Sets',
        'new': 'new',
        'new arrivals': 'new',
        '3in1': '3-in-1',
        '3 in 1': '3-in-1',
        '5in1': '5-in-1',
        '5 in 1': '5-in-1'
      };
      
      const category = categoryMap[q.trim().toLowerCase()];
      
      // For bundle types, we need to search in bundles table
      if (category === '3-in-1' || category === '5-in-1') {
        // We'll handle bundle types in the bundle query below
        productQuery = sql`
          ${productQuery}
          AND (LOWER(p.name) LIKE ${searchTerm} 
               OR LOWER(pv.name) LIKE ${searchTerm})
        `;
      } else {
        productQuery = sql`
          ${productQuery}
          AND p.category = ${category}
        `;
      }
    } else {
      // Otherwise search by name
      productQuery = sql`
        ${productQuery}
        AND (LOWER(p.name) LIKE ${searchTerm} 
             OR LOWER(pv.name) LIKE ${searchTerm})
      `;
    }
    
    const productRes = await productQuery;
    
    // Search in bundles
    let bundleQuery = sql`
      SELECT 
        MIN(b.id) AS id,
        p.id AS product_id,
        p.name,
        MIN(b.bundle_price) AS price,
        MIN(b.video_url) AS video_url,
        ARRAY_AGG(DISTINCT b.bundle_type) AS bundle_types,
        p.category,
        (
          SELECT COALESCE(SUM(vs.stock_quantity), 0)
          FROM product_variants pv_s
          JOIN variant_sizes vs ON vs.variant_id = pv_s.id
          WHERE pv_s.product_id = p.id AND pv_s.is_active = TRUE
        ) AS total_stock,
        (
          SELECT bi.image_url
          FROM bundle_images bi
          WHERE bi.bundle_id = MIN(b.id)
          ORDER BY COALESCE(bi.sort_order, 0) ASC, bi.is_primary DESC, bi.id ASC
          LIMIT 1
        ) AS image,
        FALSE AS is_product,
        p.created_at,
        p.allow_preorder
      FROM bundles b
      JOIN products p ON b.product_id = p.id
      WHERE b.is_active = TRUE
    `;
    
    // If it's a category search, filter by category or bundle type
    if (isCategorySearch) {
      const categoryMap = {
        'brief': 'Briefs',
        'briefs': 'Briefs',
        'gym': 'Gymwears',
        'gymwear': 'Gymwears',
        'set': 'Sets',
        'sets': 'Sets',
        'bundle': 'Sets',
        'bundles': 'Sets',
        'new': 'new',
        'new arrivals': 'new',
        '3in1': '3-in-1',
        '3 in 1': '3-in-1',
        '5in1': '5-in-1',
        '5 in 1': '5-in-1'
      };
      
      const category = categoryMap[q.trim().toLowerCase()];
      
      // For bundle types, filter by bundle_type
      if (category === '3-in-1' || category === '5-in-1') {
        bundleQuery = sql`
          ${bundleQuery}
          AND b.bundle_type = ${category}
        `;
      } else {
        bundleQuery = sql`
          ${bundleQuery}
          AND p.category = ${category}
        `;
      }
    } else {
      // Otherwise search by name
      bundleQuery = sql`
        ${bundleQuery}
        AND LOWER(p.name) LIKE ${searchTerm}
      `;
    }
    
    bundleQuery = sql`
      ${bundleQuery}
      GROUP BY p.id, p.name, p.created_at, p.category, p.allow_preorder
    `;
    
    const bundleRes = await bundleQuery;
    
    // Format products
    const products = productRes.map(row => {
      const isOutOfStock = isSizesOutOfStock(row.sizes);
      const isPreorder = isOutOfStock && Boolean(row.allow_preorder);
      const isSoldOut = isOutOfStock && !isPreorder;
      const pricing = getSalePricing(row.price, { isSoldOut: isOutOfStock, isPreorder });

      return {
        id: row.product_id,
        name: row.variant_name,
        productName: row.product_name,
        price: pricing.price,
        original_price: pricing.original_price,
        discount_percentage: pricing.discount_percentage,
        is_on_sale: pricing.is_on_sale,
        is_sold_out: isSoldOut,
        image: row.primary_image || 'https://via.placeholder.com/300x300?text=No+Image',
        video_url: row.video_url || null,
        color: row.color_name,
        variantId: row.variant_id,
        is_product: true,
        created_at: row.created_at,
        category: row.category,
        sizes: row.sizes,
        allow_preorder: row.allow_preorder
      };
    });
    
    // Format bundles
    const bundles = bundleRes.map(row => {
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
        created_at: row.created_at,
        category: row.category,
        allow_preorder: row.allow_preorder
      };
    });
    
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

    // Combine results and keep available items above pre-order and sold-out items
    const searchResults = [...products, ...bundles].sort(
      (a, b) => getAvailabilityRank(a) - getAvailabilityRank(b)
    );
    
    return res.status(200).json(searchResults);
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({
      message: 'Failed to search products',
      ...(process.env.NODE_ENV === 'development' && { error: err.message })
    });
  }
};