// Nike API client — keyword search + discovery feed

const NIKE_API = "https://api.nike.com/product_feed/threads/v2/";
const BASE_FILTERS = [
  "marketplace(US)",
  "language(en)",
  "channelId(d9a5bc42-4b9c-4976-858a-f159cf99c647)",
  "exclusiveAccess(true,false)",
];

function buildUrl(params = {}) {
  const sp = new URLSearchParams();
  sp.set("anchor", params.anchor || 0);
  sp.set("count", params.count || 50);
  for (const f of BASE_FILTERS) sp.append("filter", f);
  if (params.searchTerms) sp.set("searchTerms", params.searchTerms);
  if (params.sort) sp.set("sort", params.sort);
  return `${NIKE_API}?${sp.toString()}`;
}

function parseProduct(obj) {
  const product = obj.productInfo?.[0] || {};
  const merchProduct = product.merchProduct || {};
  const merchPrice = product.merchPrice || {};

  // Image: squarishURL from subnodes (static.nike.com CDN)
  const subnodes = obj.publishedContent?.nodes?.[0]?.nodes || [];
  const firstSubnode = subnodes.find((n) => n.properties?.squarishURL);
  const imageUrl =
    firstSubnode?.properties?.squarishURL ||
    firstSubnode?.properties?.squarish?.url ||
    product.imageUrls?.productImageUrl ||
    "";

  const slug = obj.publishedContent?.properties?.seo?.slug || "";

  return {
    id: obj.id,
    title: merchProduct.labelName || slug || "Unknown",
    subtitle: merchProduct.subtitle || "",
    price: merchPrice.currentPrice || 0,
    fullPrice: merchPrice.fullPrice || 0,
    currency: merchPrice.currency || "USD",
    status: merchProduct.status || "",
    url: slug ? `https://www.nike.com/t/${slug}` : `https://www.nike.com`,
    imageUrl,
    lastUpdated: obj.lastFetchTime || "",
    colorDescription: product.colorsDescription || "",
    // Extra fields for preference engine
    productType: merchProduct.productType || "",
    channels: merchProduct.channels || [],
    styleColor: merchProduct.styleColor || "",
  };
}

// Fetch products by keyword
export async function searchProducts(keyword, count = 50) {
  try {
    const resp = await fetch(buildUrl({ searchTerms: keyword, count }));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return {
      products: (data.objects || []).map(parseProduct),
      total: data.pages?.totalResources || 0,
    };
  } catch (err) {
    console.error(`[Nike API] Search error for "${keyword}":`, err);
    return { products: [], total: 0 };
  }
}

// Fetch newest products (discovery — no keyword)
export async function discoverNewProducts(count = 100) {
  try {
    // Fetch 2 pages of newest products
    const results = [];
    for (let anchor = 0; anchor < count; anchor += 50) {
      const resp = await fetch(
        buildUrl({ count: Math.min(50, count - anchor), anchor })
      );
      if (!resp.ok) break;
      const data = await resp.json();
      results.push(...(data.objects || []).map(parseProduct));
      if (!data.pages?.next) break;
      // Small delay between pages
      await new Promise((r) => setTimeout(r, 1000));
    }
    return results;
  } catch (err) {
    console.error("[Nike API] Discovery error:", err);
    return [];
  }
}

// Fetch products by category (for targeted discovery)
export async function searchByCategory(category, count = 30) {
  return searchProducts(category, count);
}
