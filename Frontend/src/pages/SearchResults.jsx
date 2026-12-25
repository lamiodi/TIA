import React, { useState, useEffect, useCallback, useMemo, useContext, useRef } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import Navbar2 from '../components/Navbar2';
import Footer from '../components/Footer';
import Button from '../components/Button';
import { useAuth } from '../context/AuthContext';
import { CurrencyContext } from '../pages/CurrencyContext';
import { getCardImageUrl, optimizeCloudinaryVideoUrl } from '../utils/imageUtils';
import { resolveDisplayPricing } from '../utils/salePricing';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL
  ? `${import.meta.env.VITE_API_BASE_URL}/api`
  : 'https://tia-backend-r331.onrender.com/api';

const api = axios.create({ baseURL: API_BASE_URL });

const SearchResults = () => {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sortBy, setSortBy] = useState('default');
  const [page, setPage] = useState(1);
  const [searchParams] = useSearchParams();
  const [mobileLayout, setMobileLayout] = useState('two');
  const [searchCategory, setSearchCategory] = useState(searchParams.get('category') || ''); // New state
  const { user } = useAuth();
  const { currency, exchangeRate, country, loading: contextLoading } = useContext(CurrencyContext);
  const navigate = useNavigate();
  const itemsPerPage = 16;
  
  // Get search query parameter
  const searchQuery = searchParams.get('q');

  const fetchSearchResults = useCallback(async () => {
    if (!searchQuery) {
      setLoading(false);
      return;
    }
    
    setLoading(true);
    setError(null);
    try {
      let url = `/shopall/search?q=${encodeURIComponent(searchQuery)}`;
      
      // Add category filter if provided
      if (searchCategory) {
        url += `&category=${encodeURIComponent(searchCategory)}`;
      }
      
      const res = await api.get(url);
  
      if (!Array.isArray(res.data)) {
        throw new Error('Unexpected response format');
      }
  
      const processedData = res.data.map(item => {
        const baseItem = {
          id: item.id,
          name: item.name,
          price: item.price,
          original_price: item.original_price,
          discount_percentage: item.discount_percentage,
          is_on_sale: item.is_on_sale,
          is_sold_out: item.is_sold_out,
          image: item.image,
          video_url: item.video_url || null,
          created_at: item.created_at,
          allow_preorder: item.allow_preorder
        };
  
        if (!item.is_product) {
          return {
            ...baseItem,
            is_product: false,
            bundle_types: item.bundle_types || [],
          };
        }
  
        return {
          ...baseItem,
          is_product: true,
          variantId: item.variantId,
          sizes: item.sizes || [],
        };
      });
  
      setProducts(processedData);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to fetch search results');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, searchCategory]);

  useEffect(() => {
    fetchSearchResults();
  }, [fetchSearchResults]);

  // 0 = Available/in-stock, 1 = Out-of-stock pre-order, 2 = Sold out
  const getAvailabilityRank = useCallback((product) => {
    if (!product?.is_product) {
      return product?.is_sold_out ? (product.allow_preorder ? 1 : 2) : 0;
    }
    const sizes = product.sizes || [];
    const isOutOfStock = Array.isArray(sizes) && sizes.length > 0 &&
      sizes.every(sz => (Number(sz.stock_quantity) || 0) <= 0);
    if (!isOutOfStock) return 0;
    return product.allow_preorder ? 1 : 2;
  }, []);

  const filteredProducts = useMemo(() => {
    let filtered = [...products];

    filtered.sort((a, b) => {
      const rankDiff = getAvailabilityRank(a) - getAvailabilityRank(b);
      if (rankDiff !== 0) return rankDiff;

      switch (sortBy) {
        case 'price-low':
          return (a.price || 0) - (b.price || 0);
        case 'price-high':
          return (b.price || 0) - (a.price || 0);
        case 'name':
          return (a.name || '').localeCompare(b.name || '');
        case 'newest':
          return new Date(b.created_at || 0) - new Date(a.created_at || 0);
        default:
          return 0;
      }
    });
    return filtered;
  }, [products, sortBy, getAvailabilityRank]);

  const displayedProducts = useMemo(() => {
    return filteredProducts.slice(0, page * itemsPerPage);
  }, [filteredProducts, page]);

  const hasMoreProducts = displayedProducts.length < filteredProducts.length;

  const handleAddToCart = async (id, name, isProduct) => {
    // Redirect to product details page for proper size/color selection
    navigate(`/product/${id}`);
  };

  const handleImageError = (e) => {
    e.target.src = 'https://via.placeholder.com/400x500?text=No+Image';
  };

  if (loading || contextLoading) {
    return (
      <div className="typography container-padding flex flex-col min-h-screen">
        <Navbar2 />
        <div className={`grid gap-2 sm:gap-3 md:gap-4 lg:gap-5 mb-8 ${
          mobileLayout === 'one' 
            ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
            : 'grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
        }`}>
          {[...Array(12)].map((_, index) => (
            <div key={index} className="bg-gray-100 rounded-xl p-3 animate-pulse shadow-sm">
              <div className="w-full aspect-[3/4] bg-gray-200 rounded-lg mb-3"></div>
              <div className="h-4 bg-gray-200 rounded mb-2"></div>
              <div className="h-3 bg-gray-200 rounded w-2/3 mb-3"></div>
              <div className="h-8 bg-gray-200 rounded-lg"></div>
            </div>
          ))}
        </div>
        <Footer />
      </div>
    );
  }

  if (error) {
    return (
      <div className="typography container-padding flex flex-col min-h-screen">
        <Navbar2 />
        <div className="text-center py-12">
          <h3 className="text-red-600 mb-4">Error</h3>
          <p className="text-gray-600">{error}</p>
          <button 
            onClick={fetchSearchResults}
            className="mt-4 bg-accent text-black px-6 py-2 rounded hover:bg-accent-dark transition"
          >
            Try Again
          </button>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen">
      <Navbar2 />
      <div className="typography container-padding flex flex-col pt-20 py-8 px-2 sm:px-3 lg:px-4 flex-1">
        <div className="mb-10">
          <div className="border-b border-gray-200 pb-6">
            <h1 className="text-4xl font-bold text-gray-900 mb-3">
              Search Results for <span className="text-blue-600">"{searchQuery}"</span>
            </h1>
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-blue-100 text-blue-800">
                  {filteredProducts.length} product{filteredProducts.length !== 1 ? 's' : ''} found
                </span>
              </div>
              {filteredProducts.length > 0 && (
                <p className="text-sm text-gray-600 font-medium">
                  Showing <span className="font-bold text-gray-900">{Math.min(displayedProducts.length, filteredProducts.length)}</span> of <span className="font-bold text-gray-900">{filteredProducts.length}</span> products
                </p>
              )}
            </div>
          </div>
        </div>
        
        <div className="mb-10">
          <div className="bg-gray-50 rounded-xl p-6 border border-gray-200">
            <div className="flex flex-col lg:flex-row gap-6 items-start lg:items-end">
               <div className="flex flex-row gap-6 flex-1">
                <div className="flex-1 min-w-0">
                  <label className="block text-sm font-semibold text-gray-800 mb-3">Filter by Category</label>
                  <select
                    value={searchCategory}
                    onChange={(e) => setSearchCategory(e.target.value)}
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900 font-medium transition-all duration-200 hover:border-gray-400"
                  >
                    <option value="">All Categories</option>
                    <option value="briefs">Briefs</option>
                    <option value="gymwear">Gymwear</option>
                    <option value="new">New Arrivals</option>
                    <option value="3in1">3 in 1</option>
                    <option value="5in1">5 in 1</option>
                  </select>
                </div>
                
                <div className="flex-1 min-w-0">
                  <label className="block text-sm font-semibold text-gray-800 mb-3">Sort Products</label>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900 font-medium transition-all duration-200 hover:border-gray-400"
                  >
                    <option value="default">Default Order</option>
                    <option value="price-low">Price: Low to High</option>
                    <option value="price-high">Price: High to Low</option>
                    <option value="name">Name: A to Z</option>
                    <option value="newest">Newest First</option>
                  </select>
                </div>
              </div>
              
              <div className="sm:hidden w-full lg:w-auto">
                <label className="block text-sm font-semibold text-gray-800 mb-3">Display View</label>
                <div className="flex bg-white rounded-xl p-2 border-2 border-gray-300 w-full">
                  <button
                    onClick={() => setMobileLayout('one')}
                    className={`flex-1 p-3 rounded-lg transition-all duration-200 text-sm font-semibold ${
                      mobileLayout === 'one'
                        ? 'bg-blue-600 text-white shadow-md'
                        : 'text-gray-600 hover:text-gray-800 hover:bg-gray-50'
                    }`}
                    title="Single column view"
                  >
                    <svg className="w-4 h-4 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                  </button>
                  <button
                    onClick={() => setMobileLayout('two')}
                    className={`flex-1 p-3 rounded-lg transition-all duration-200 text-sm font-semibold ${
                      mobileLayout === 'two'
                        ? 'bg-blue-600 text-white shadow-md'
                        : 'text-gray-600 hover:text-gray-800 hover:bg-gray-50'
                    }`}
                    title="Two column view"
                  >
                    <svg className="w-4 h-4 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h7M4 12h7M4 18h7M15 6h5M15 12h5M15 18h5" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        
        {filteredProducts.length === 0 ? (
          <div className="text-center py-12">
            <h3 className="text-xl font-medium mb-2">No results found</h3>
            <p className="text-gray-600">Try a different search term or browse our categories</p>
          </div>
        ) : (
          <>
            <div className={`grid gap-4 sm:gap-5 md:gap-6 mb-8 ${
              mobileLayout === 'one' 
                ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
                : 'grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
            }`}>
              {displayedProducts.map((product, index) => (
                <ProductCard
                  key={`${product.is_product ? 'product' : 'bundle'}-${product.id}-${index}`}
                  product={product}
                  onAddToCart={handleAddToCart}
                  onImageError={handleImageError}
                  priority={index < 4}
                />
              ))}
            </div>
            
            {hasMoreProducts && (
              <div className="flex justify-center">
                <Button
                  label={`Load More (${filteredProducts.length - displayedProducts.length} remaining)`}
                  variant="tertiary"
                  size="medium"
                  stateProp="default"
                  className="w-38"
                  divClassName="w-full h-9"
                  iconclassname="text-base"
                  onClick={() => setPage(prev => prev + 1)}
                />
              </div>
            )}
          </>
        )}
      </div>
      <Footer />
    </div>
  );
};

const ProductCard = ({ product, onAddToCart, onImageError, priority = false }) => {
  const { id, name, price, image, video_url, is_product, variantId, bundle_types, allow_preorder } = product;
  const { currency, exchangeRate, country } = useContext(CurrencyContext);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const cardRef = useRef(null);
  const videoRef = useRef(null);
  
  // Clean product name (remove trailing "– Something")
  let displayName = name || 'Unnamed Product';
  if (displayName.includes('–')) {
    displayName = displayName.split('–')[0].trim();
  }
  
  // Generate product URL based on type
  const productUrl = is_product
    ? `/product/${id}${variantId ? `?variant=${variantId}` : ''}`
    : `/bundle/${id}`;
    
  const sizes = product.sizes || [];
  const isSoldOut = is_product
    ? Array.isArray(sizes) && sizes.length > 0 && sizes.every(sz => (Number(sz.stock_quantity) || 0) <= 0)
    : Boolean(product.is_sold_out);
  const isPreorder = isSoldOut && allow_preorder;
  const pricing = resolveDisplayPricing(product, { isSoldOut, isPreorder });

  const isUSD = currency === 'USD' || country !== 'Nigeria';
  const safeRate = (typeof exchangeRate === 'number' && exchangeRate >= 100) ? exchangeRate : 1529.26;
  const displayPrice = isUSD ? (pricing.price / safeRate) : pricing.price;
  const displayOriginalPrice = isUSD ? (pricing.original_price / safeRate) : pricing.original_price;
  const displayCurrency = isUSD ? 'USD' : 'NGN';

  const optimizedImage = useMemo(() => getCardImageUrl(image, 550), [image]);
  const optimizedVideo = useMemo(() => {
    if (!video_url) return null;
    return optimizeCloudinaryVideoUrl(video_url, { width: 550, quality: 'auto:eco' });
  }, [video_url]);

  const hasVideo = !!optimizedVideo && !videoFailed;

  useEffect(() => {
    if (!hasVideo || !cardRef.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsInView(entry.isIntersecting);
      },
      { rootMargin: '300px 0px', threshold: 0.05 }
    );
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [hasVideo]);

  useEffect(() => {
    if (!hasVideo || !videoRef.current) return;
    videoRef.current.defaultMuted = true;
    videoRef.current.muted = true;
    if (isInView) {
      const playPromise = videoRef.current.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {});
      }
    } else {
      videoRef.current.pause();
    }
  }, [isInView, hasVideo]);

  const setVideoRef = (el) => {
    videoRef.current = el;
    if (el) {
      el.defaultMuted = true;
      el.muted = true;
      if (isInView) {
        el.play().catch(() => {});
      }
    }
  };

  return (
    <div 
      ref={cardRef}
      onMouseEnter={() => {
        if (videoRef.current) {
          videoRef.current.play().catch(() => {});
        }
      }}
      className="group bg-white shadow-lg rounded-xl overflow-hidden hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1 flex flex-col h-full border border-gray-100"
    >
      <Link to={productUrl} className="block relative overflow-hidden">
        <div className="relative w-full aspect-[3/4] overflow-hidden bg-gradient-to-br from-gray-50 to-gray-100">
          {!imgLoaded && (
            <div className="absolute inset-0 bg-stone-200/60 animate-pulse pointer-events-none" />
          )}
          <img
            src={optimizedImage}
            alt={displayName}
            className={`w-full h-full object-cover object-center group-hover:scale-110 transition-transform duration-500 ease-out ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            } transition-opacity duration-300`}
            onError={onImageError}
            onLoad={() => setImgLoaded(true)}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            decoding="async"
          />

          {/* Variant Video */}
          {hasVideo && (
            <video
              ref={setVideoRef}
              src={optimizedVideo}
              autoPlay
              muted
              loop
              playsInline
              webkit-playsinline="true"
              preload="metadata"
              disablePictureInPicture
              disableRemotePlayback
              onLoadedData={() => setVideoReady(true)}
              onCanPlay={() => setVideoReady(true)}
              onPlay={() => setVideoReady(true)}
              onPlaying={() => setVideoReady(true)}
              onError={() => setVideoFailed(true)}
              className={`absolute inset-0 w-full h-full object-cover object-center pointer-events-none group-hover:scale-110 transition-opacity duration-500 ease-out ${
                videoReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-all duration-300 pointer-events-none"></div>
          
          {/* Status Overlay */}
          {pricing.is_on_sale && !isPreorder && !isSoldOut && (
            <div className="absolute top-3 left-3 z-20">
              <span className="bg-red-600 text-white text-xs px-3 py-1.5 rounded-full font-semibold shadow-md backdrop-blur-sm">
                {pricing.discount_percentage}% OFF
              </span>
            </div>
          )}
          {isPreorder ? (
            <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex items-center justify-center z-30">
              <span className="bg-blue-600 text-white px-3 py-1 text-xs font-bold uppercase tracking-widest">
                Pre-order
              </span>
            </div>
          ) : isSoldOut && (
            <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex items-center justify-center z-30">
              <span className="bg-red-600 text-white px-3 py-1 text-xs font-bold uppercase tracking-widest">
                Sold Out
              </span>
            </div>
          )}

          {/* Updated to show all bundle types */}
          {bundle_types && bundle_types.length > 0 && (
            <div className="absolute top-3 right-3 flex flex-col gap-1">
              {bundle_types.map((type, index) => (
                <span key={index} className="bg-Primarycolor text-white text-xs px-3 py-1.5 rounded-full font-semibold shadow-md backdrop-blur-sm">
                  {type}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="p-3 sm:p-4">
          <h3 className="text-sm sm:text-base font-semibold text-Primarycolor mb-2 line-clamp-2 leading-tight group-hover:text-Primarycolor transition-colors duration-200">
            {displayName}
          </h3>
          <div className="flex items-baseline gap-2 flex-wrap">
            <p className="text-lg sm:text-xl font-semibold font-Manrope text-Accent">
              {Number(displayPrice).toLocaleString(isUSD ? 'en-US' : 'en-NG', { 
                style: 'currency', 
                currency: displayCurrency,
                minimumFractionDigits: 0,
                maximumFractionDigits: isUSD ? 2 : 0
              })}
            </p>
            {pricing.is_on_sale && (
              <p className="text-xs sm:text-sm font-normal font-Manrope text-gray-400 line-through">
                {Number(displayOriginalPrice).toLocaleString(isUSD ? 'en-US' : 'en-NG', { 
                  style: 'currency', 
                  currency: displayCurrency,
                  minimumFractionDigits: 0,
                  maximumFractionDigits: isUSD ? 2 : 0
                })}
              </p>
            )}
          </div>
        </div>
      </Link>
      <div className="p-3 sm:p-4 pt-1 mt-auto">
        <Link to={productUrl}>
          <button
            className="w-full bg-gradient-to-r from-black to-gray-800 text-white font-semibold py-3 px-4 rounded-lg hover:from-gray-800 hover:to-black active:scale-95 text-sm transition-all duration-200 flex items-center justify-center gap-2 shadow-lg hover:shadow-xl transform group-hover:translate-y-0"
          >
            {isPreorder ? 'Pre-order Now' : 'Shop Now'}
          </button>
        </Link>
      </div>
    </div>
  );
};

export default SearchResults;
