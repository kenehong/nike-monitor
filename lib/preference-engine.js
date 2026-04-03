// Preference learning + scoring engine
// Learns from like/skip interactions, scores new products

import { getAllInteractions, getProduct, getAllProducts, setPreference, getPreferences } from "./db.js";

// Extract features from a product for scoring
export function extractFeatures(product) {
  const features = { categories: [], priceRange: "", colors: [], keywords: [] };

  // Category keywords from title + subtitle
  const text = `${product.title} ${product.subtitle}`.toLowerCase();
  const categoryPatterns = [
    "jordan", "dunk", "air max", "air force", "blazer", "pegasus",
    "vapormax", "react", "cortez", "waffle", "huarache", "presto",
    "metcon", "invincible", "infinity", "zoom", "flyknit",
    "tech fleece", "windrunner", "club", "sportswear",
    "phantom", "mercurial", "tiempo", "copa",
    "korea", "usa", "england", "france", "brazil",
  ];
  for (const cat of categoryPatterns) {
    if (text.includes(cat)) features.categories.push(cat);
  }

  // Product type keywords
  const typePatterns = [
    "jersey", "t-shirt", "hoodie", "jacket", "shorts", "pants",
    "shoes", "sneakers", "slides", "sandals",
    "hat", "cap", "bag", "backpack", "socks",
  ];
  for (const t of typePatterns) {
    if (text.includes(t)) features.keywords.push(t);
  }

  // Price range buckets
  const price = product.price || product.fullPrice || 0;
  if (price <= 50) features.priceRange = "0-50";
  else if (price <= 100) features.priceRange = "50-100";
  else if (price <= 150) features.priceRange = "100-150";
  else if (price <= 200) features.priceRange = "150-200";
  else features.priceRange = "200+";

  // Colors from description
  const colorText = (product.colorDescription || "").toLowerCase();
  const colorPatterns = [
    "black", "white", "red", "blue", "green", "yellow", "orange",
    "pink", "purple", "grey", "gray", "brown", "navy", "cream",
    "gold", "silver",
  ];
  for (const c of colorPatterns) {
    if (colorText.includes(c)) features.colors.push(c);
  }

  return features;
}

// Recalculate all preference weights from interactions
export async function recalculatePreferences() {
  const interactions = await getAllInteractions();
  if (interactions.length === 0) return;

  const weights = { categories: {}, priceRanges: {}, colors: {}, keywords: {} };
  const now = Date.now();
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  // Group interactions by product, get latest action per product
  const productActions = new Map();
  for (const ix of interactions) {
    productActions.set(ix.productId, ix);
  }

  for (const [productId, ix] of productActions) {
    const product = await getProduct(productId);
    if (!product) continue;

    const features = extractFeatures(product);
    const weeksOld = (now - ix.timestamp) / WEEK_MS;
    const decay = Math.pow(0.95, weeksOld);
    const delta = (ix.action === "like" ? 1 : -1) * decay;

    // Apply to each feature dimension
    for (const cat of features.categories) {
      weights.categories[cat] = (weights.categories[cat] || 0) + delta;
    }
    if (features.priceRange) {
      weights.priceRanges[features.priceRange] =
        (weights.priceRanges[features.priceRange] || 0) + delta;
    }
    for (const color of features.colors) {
      weights.colors[color] = (weights.colors[color] || 0) + delta;
    }
    for (const kw of features.keywords) {
      weights.keywords[kw] = (weights.keywords[kw] || 0) + delta;
    }
  }

  // Save each dimension
  await setPreference("categories", weights.categories);
  await setPreference("priceRanges", weights.priceRanges);
  await setPreference("colors", weights.colors);
  await setPreference("keywords", weights.keywords);

  console.log("[Preferences] Updated weights from", productActions.size, "interactions");
  return weights;
}

// Score a single product against learned preferences
export async function scoreProduct(product) {
  const prefs = await getPreferences();
  if (prefs.length === 0) return { score: 50, matchedFeatures: [], isDefault: true };

  const prefMap = {};
  for (const p of prefs) prefMap[p.type] = p.weights || {};

  const features = extractFeatures(product);
  let totalScore = 0;
  let matchCount = 0;
  const matchedFeatures = [];

  // Categories
  for (const cat of features.categories) {
    const w = prefMap.categories?.[cat];
    if (w !== undefined) {
      totalScore += w;
      matchCount++;
      if (w > 0) matchedFeatures.push(cat);
    }
  }

  // Price range
  if (features.priceRange && prefMap.priceRanges?.[features.priceRange] !== undefined) {
    totalScore += prefMap.priceRanges[features.priceRange];
    matchCount++;
  }

  // Colors
  for (const color of features.colors) {
    const w = prefMap.colors?.[color];
    if (w !== undefined) {
      totalScore += w;
      matchCount++;
      if (w > 0) matchedFeatures.push(color);
    }
  }

  // Keywords
  for (const kw of features.keywords) {
    const w = prefMap.keywords?.[kw];
    if (w !== undefined) {
      totalScore += w;
      matchCount++;
      if (w > 0) matchedFeatures.push(kw);
    }
  }

  // Normalize: convert raw score to 0-100
  // Raw score can range widely, sigmoid-like normalization
  const normalized = matchCount > 0
    ? Math.round(50 + 50 * Math.tanh(totalScore / Math.max(matchCount, 1)))
    : 50;

  return { score: normalized, matchedFeatures, isDefault: false };
}

// Generate a structured taste profile from all learned data
export async function generateTasteProfile() {
  const prefs = await getPreferences();
  const interactions = await getAllInteractions();
  const products = await getAllProducts();

  const prefMap = {};
  for (const p of prefs) prefMap[p.type] = p.weights || {};

  // Sort features by weight, split into likes/dislikes
  function ranked(weights, topN = 5) {
    const entries = Object.entries(weights || {});
    const likes = entries.filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, topN);
    const dislikes = entries.filter(([, w]) => w < -0.3).sort((a, b) => a[1] - b[1]).slice(0, topN);
    return { likes, dislikes };
  }

  const categories = ranked(prefMap.categories);
  const priceRanges = ranked(prefMap.priceRanges);
  const colors = ranked(prefMap.colors);
  const keywords = ranked(prefMap.keywords);

  // Interaction stats
  const totalInteractions = interactions.length;
  const productActions = new Map();
  for (const ix of interactions) productActions.set(ix.productId, ix);
  const uniqueProducts = productActions.size;
  const likeCount = interactions.filter((ix) => ix.action === "like").length;
  const skipCount = interactions.filter((ix) => ix.action === "skip").length;
  const likeRate = totalInteractions > 0 ? Math.round((likeCount / totalInteractions) * 100) : 0;

  // Resolve all liked/skipped products
  const likedProducts = [];
  const skippedProducts = [];
  for (const [id, ix] of productActions) {
    const p = await getProduct(id);
    if (!p) continue;
    if (ix.action === "like") likedProducts.push({ ...p, interactedAt: ix.timestamp });
    else skippedProducts.push({ ...p, interactedAt: ix.timestamp });
  }
  likedProducts.sort((a, b) => (b.score || 0) - (a.score || 0));

  const topLiked = likedProducts.slice(0, 8).map((p) => ({
    title: p.title,
    subtitle: p.subtitle,
    price: p.price,
    fullPrice: p.fullPrice,
    score: p.score,
    color: p.colorDescription,
    url: p.url,
  }));

  // ---- Deep Analysis ----

  // 1. Cross-feature patterns (co-occurrence in liked products)
  const comboCounts = {};
  for (const p of likedProducts) {
    const f = extractFeatures(p);
    const tags = [...f.categories, ...f.keywords, f.priceRange, ...f.colors].filter(Boolean);
    // Count pairs
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        const pair = [tags[i], tags[j]].sort().join(" + ");
        comboCounts[pair] = (comboCounts[pair] || 0) + 1;
      }
    }
  }
  const topCombos = Object.entries(comboCounts)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([combo, count]) => ({ combo, count, percent: Math.round((count / likedProducts.length) * 100) }));

  // 2. Style archetype detection
  const archetype = detectStyleArchetype(prefMap, likedProducts);

  // 3. Temporal trends (recent 7 days vs older)
  const now = Date.now();
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const recentLikes = likedProducts.filter((p) => now - p.interactedAt < WEEK);
  const olderLikes = likedProducts.filter((p) => now - p.interactedAt >= WEEK);
  const recentFeatures = aggregateFeatures(recentLikes);
  const olderFeatures = aggregateFeatures(olderLikes);
  const trends = detectTrends(recentFeatures, olderFeatures);

  // 4. Brand concentration (diversity index)
  const brandCounts = {};
  for (const p of likedProducts) {
    const f = extractFeatures(p);
    for (const cat of f.categories) brandCounts[cat] = (brandCounts[cat] || 0) + 1;
  }
  const brandTotal = Object.values(brandCounts).reduce((a, b) => a + b, 0) || 1;
  const brandShares = Object.entries(brandCounts).map(([name, count]) => ({
    name, count, percent: Math.round((count / brandTotal) * 100),
  })).sort((a, b) => b.count - a.count);
  // Shannon diversity (0 = only one brand, higher = diverse)
  const diversityIndex = brandShares.length > 0
    ? -brandShares.reduce((sum, b) => {
        const p = b.count / brandTotal;
        return sum + (p > 0 ? p * Math.log2(p) : 0);
      }, 0)
    : 0;
  const maxDiversity = brandShares.length > 0 ? Math.log2(brandShares.length) : 1;
  const diversityLabel = diversityIndex / maxDiversity > 0.7 ? "Explorer"
    : diversityIndex / maxDiversity > 0.4 ? "Balanced" : "Loyalist";

  // 5. Price behavior
  const likedPrices = likedProducts.map((p) => p.price || p.fullPrice).filter(Boolean);
  const skippedPrices = skippedProducts.map((p) => p.price || p.fullPrice).filter(Boolean);
  const avgLikedPrice = likedPrices.length > 0 ? Math.round(likedPrices.reduce((a, b) => a + b, 0) / likedPrices.length) : 0;
  const avgSkippedPrice = skippedPrices.length > 0 ? Math.round(skippedPrices.reduce((a, b) => a + b, 0) / skippedPrices.length) : 0;
  const saleSeeker = likedProducts.filter((p) => p.price && p.fullPrice && p.price < p.fullPrice).length;
  const saleSeekerRate = likedProducts.length > 0 ? Math.round((saleSeeker / likedProducts.length) * 100) : 0;

  return {
    generatedAt: new Date().toISOString(),
    stats: { totalInteractions, uniqueProducts, likeCount, skipCount, likeRate, totalProductsSeen: products.length },
    preferences: { categories, priceRanges, colors, keywords },
    topLikedProducts: topLiked,
    analysis: {
      archetype,
      topCombos,
      trends,
      brandDiversity: { index: diversityIndex.toFixed(2), label: diversityLabel, brands: brandShares.slice(0, 6) },
      pricing: { avgLikedPrice, avgSkippedPrice, saleSeekerRate },
    },
  };
}

// Aggregate feature frequencies from a list of products
function aggregateFeatures(products) {
  const freq = { categories: {}, colors: {}, keywords: {}, priceRanges: {} };
  for (const p of products) {
    const f = extractFeatures(p);
    for (const cat of f.categories) freq.categories[cat] = (freq.categories[cat] || 0) + 1;
    for (const c of f.colors) freq.colors[c] = (freq.colors[c] || 0) + 1;
    for (const k of f.keywords) freq.keywords[k] = (freq.keywords[k] || 0) + 1;
    if (f.priceRange) freq.priceRanges[f.priceRange] = (freq.priceRanges[f.priceRange] || 0) + 1;
  }
  return freq;
}

// Detect what changed between recent and older preferences
function detectTrends(recent, older) {
  const shifts = [];
  const allDims = ["categories", "colors", "keywords", "priceRanges"];
  for (const dim of allDims) {
    const allKeys = new Set([...Object.keys(recent[dim] || {}), ...Object.keys(older[dim] || {})]);
    for (const key of allKeys) {
      const r = recent[dim]?.[key] || 0;
      const o = older[dim]?.[key] || 0;
      if (r > 0 && o === 0) shifts.push({ feature: key, direction: "new", detail: `started liking ${key} recently` });
      else if (o > 0 && r === 0 && o >= 2) shifts.push({ feature: key, direction: "fading", detail: `${key} interest is fading` });
      else if (r > o && o > 0) shifts.push({ feature: key, direction: "rising", detail: `${key} is trending up` });
    }
  }
  return shifts.slice(0, 6);
}

// Classify style archetype based on preference patterns
function detectStyleArchetype(prefMap, likedProducts) {
  const cats = prefMap.categories || {};
  const kws = prefMap.keywords || {};
  const colors = prefMap.colors || {};
  const prices = prefMap.priceRanges || {};

  const scores = {};

  // Streetwear — dunk, air force, jordan + sneakers/shoes
  scores["Streetwear"] = (cats.dunk || 0) + (cats["air force"] || 0) + (cats.jordan || 0) * 0.5
    + (kws.sneakers || 0) + (kws.shoes || 0) * 0.5;

  // Retro Collector — jordan, dunk, blazer, cortez + high price tolerance
  scores["Retro Collector"] = (cats.jordan || 0) * 1.5 + (cats.dunk || 0) + (cats.blazer || 0)
    + (cats.cortez || 0) + (prices["150-200"] || 0) + (prices["200+"] || 0);

  // Performance Runner — pegasus, vapormax, invincible, zoom, flyknit
  scores["Performance Runner"] = (cats.pegasus || 0) + (cats.vapormax || 0) + (cats.invincible || 0)
    + (cats.zoom || 0) + (cats.flyknit || 0) + (cats.react || 0);

  // Athleisure — tech fleece, sportswear, hoodie, jacket
  scores["Athleisure"] = (cats["tech fleece"] || 0) * 1.5 + (cats.sportswear || 0)
    + (kws.hoodie || 0) + (kws.jacket || 0) + (kws.pants || 0);

  // Football/Soccer — mercurial, phantom, tiempo, jersey, korea/usa/england
  scores["Football Fan"] = (cats.mercurial || 0) + (cats.phantom || 0) + (cats.tiempo || 0)
    + (cats.korea || 0) * 2 + (cats.usa || 0) + (cats.england || 0) + (cats.france || 0)
    + (cats.brazil || 0) + (kws.jersey || 0) * 1.5;

  // Minimalist — monochrome preference (black/white dominant, low color diversity)
  const monoScore = (colors.black || 0) + (colors.white || 0);
  const colorNoise = Object.entries(colors).filter(([c]) => c !== "black" && c !== "white" && c !== "grey" && c !== "gray")
    .reduce((sum, [, w]) => sum + Math.max(0, w), 0);
  scores["Minimalist"] = monoScore - colorNoise * 0.5;

  // Budget Hunter — low price range preference + sale items
  const saleCount = likedProducts.filter((p) => p.price && p.fullPrice && p.price < p.fullPrice).length;
  scores["Budget Hunter"] = (prices["0-50"] || 0) * 1.5 + (prices["50-100"] || 0)
    - (prices["200+"] || 0) + saleCount * 0.3;

  // Sort and pick top
  const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const top = sorted[0];
  const secondary = sorted[1];

  if (top[1] <= 0) return { primary: "Exploring", secondary: null, confidence: "low" };

  const confidence = top[1] > 3 ? "high" : top[1] > 1.5 ? "medium" : "low";
  return {
    primary: top[0],
    secondary: secondary[1] > 1 ? secondary[0] : null,
    confidence,
    scores: Object.fromEntries(sorted.filter(([, s]) => s > 0)),
  };
}

// Export taste profile as markdown string
export function tasteProfileToMarkdown(profile) {
  const { stats, preferences, topLikedProducts, analysis, generatedAt } = profile;
  const date = new Date(generatedAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  let md = `# Fashion Taste Profile\n\n`;
  md += `> Auto-generated from Nike Monitor interactions on ${date}\n\n`;

  // Style Identity
  if (analysis?.archetype) {
    const { primary, secondary, confidence } = analysis.archetype;
    md += `## Style Identity\n\n`;
    md += `**${primary}**`;
    if (secondary) md += ` with ${secondary} tendencies`;
    md += ` (confidence: ${confidence})\n\n`;
  }

  // Stats
  md += `## Activity\n\n`;
  md += `| Metric | Value |\n|--------|-------|\n`;
  md += `| Products seen | ${stats.totalProductsSeen} |\n`;
  md += `| Products rated | ${stats.uniqueProducts} |\n`;
  md += `| Likes | ${stats.likeCount} |\n`;
  md += `| Skips | ${stats.skipCount} |\n`;
  md += `| Like rate | ${stats.likeRate}% |\n\n`;

  // Preferences
  function formatWeights(label, data) {
    let s = `## ${label}\n\n`;
    if (data.likes.length > 0) {
      s += `**Likes:** ${data.likes.map(([name, w]) => `${name} (${w.toFixed(1)})`).join(", ")}\n\n`;
    }
    if (data.dislikes.length > 0) {
      s += `**Dislikes:** ${data.dislikes.map(([name, w]) => `${name} (${w.toFixed(1)})`).join(", ")}\n\n`;
    }
    if (data.likes.length === 0 && data.dislikes.length === 0) {
      s += `_Not enough data yet_\n\n`;
    }
    return s;
  }

  md += formatWeights("Brands & Lines", preferences.categories);
  md += formatWeights("Product Types", preferences.keywords);
  md += formatWeights("Price Range", preferences.priceRanges);
  md += formatWeights("Colors", preferences.colors);

  // Cross-feature patterns
  if (analysis?.topCombos?.length > 0) {
    md += `## Style Patterns (Feature Combos)\n\n`;
    md += `Frequently co-occurring features in liked products:\n\n`;
    for (const { combo, count, percent } of analysis.topCombos) {
      md += `- **${combo}** — ${count}x (${percent}% of likes)\n`;
    }
    md += "\n";
  }

  // Brand diversity
  if (analysis?.brandDiversity) {
    const { label, brands } = analysis.brandDiversity;
    md += `## Brand Diversity: ${label}\n\n`;
    if (brands.length > 0) {
      for (const b of brands) {
        const bar = "█".repeat(Math.max(1, Math.round(b.percent / 5)));
        md += `- ${b.name} ${bar} ${b.percent}% (${b.count})\n`;
      }
      md += "\n";
    }
  }

  // Pricing behavior
  if (analysis?.pricing) {
    const { avgLikedPrice, avgSkippedPrice, saleSeekerRate } = analysis.pricing;
    md += `## Pricing Behavior\n\n`;
    if (avgLikedPrice > 0) md += `- Average liked price: **$${avgLikedPrice}**\n`;
    if (avgSkippedPrice > 0) md += `- Average skipped price: $${avgSkippedPrice}\n`;
    if (avgLikedPrice > 0 && avgSkippedPrice > 0) {
      const diff = avgLikedPrice - avgSkippedPrice;
      if (Math.abs(diff) > 10) {
        md += `- ${diff > 0 ? "Willing to pay more for items you like" : "Price-conscious — tends to skip expensive items"}\n`;
      }
    }
    if (saleSeekerRate > 0) md += `- Sale items in likes: ${saleSeekerRate}%\n`;
    md += "\n";
  }

  // Trends
  if (analysis?.trends?.length > 0) {
    md += `## Recent Trends\n\n`;
    for (const t of analysis.trends) {
      const icon = t.direction === "new" ? "🆕" : t.direction === "rising" ? "📈" : "📉";
      md += `- ${icon} ${t.detail}\n`;
    }
    md += "\n";
  }

  // Top liked examples with images
  if (topLikedProducts.length > 0) {
    md += `## Top Liked Products\n\n`;
    for (const p of topLikedProducts) {
      const price = p.price ? `$${p.price}` : "";
      const fullPrice = p.fullPrice && p.fullPrice !== p.price ? ` ~~$${p.fullPrice}~~` : "";
      const color = p.color ? ` — ${p.color}` : "";
      const score = p.score ? ` [score: ${p.score}]` : "";
      md += `- **${p.title}** ${p.subtitle || ""}\n`;
      md += `  ${price}${fullPrice}${color}${score}\n`;
    }
    md += "\n";
  }

  // Summary
  md += `## Summary\n\n`;
  const topCats = preferences.categories.likes.slice(0, 3).map(([n]) => n);
  const topColors = preferences.colors.likes.slice(0, 3).map(([n]) => n);
  const topPrice = preferences.priceRanges.likes[0]?.[0] || "unknown";
  const topTypes = preferences.keywords.likes.slice(0, 2).map(([n]) => n);

  if (topCats.length > 0 || topColors.length > 0) {
    const parts = [];
    if (analysis?.archetype?.primary) parts.push(`스타일: ${analysis.archetype.primary}`);
    if (topCats.length > 0) parts.push(`브랜드: ${topCats.join(", ")}`);
    if (topTypes.length > 0) parts.push(`아이템: ${topTypes.join(", ")}`);
    if (topColors.length > 0) parts.push(`색상: ${topColors.join("/")}`);
    if (topPrice !== "unknown") parts.push(`가격대: $${topPrice}`);
    if (analysis?.brandDiversity?.label) parts.push(`다양성: ${analysis.brandDiversity.label}`);
    md += parts.join("\n") + "\n";
  } else {
    md += `아직 데이터가 부족합니다. 더 많은 제품에 좋아요/스킵을 눌러주세요.\n`;
  }

  return md;
}

// Get top preferred categories for targeted discovery
export async function getTopCategories(n = 3) {
  const prefs = await getPreferences();
  const catPref = prefs.find((p) => p.type === "categories");
  if (!catPref?.weights) return [];

  return Object.entries(catPref.weights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .filter(([, w]) => w > 0)
    .map(([cat]) => cat);
}
