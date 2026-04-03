// Price history recording + drop detection

import { addPriceSnapshot, getPriceHistory } from "./db.js";

// Record current prices for a batch of products
export async function recordPrices(products) {
  for (const p of products) {
    if (p.price > 0) {
      await addPriceSnapshot(p.id, p.price, p.fullPrice);
    }
  }
}

// Detect significant price drops
// Returns array of { product, currentPrice, previousPrice, dropPercent, dropAmount }
export async function detectPriceDrops(products, thresholdPercent = 10, thresholdAmount = 20) {
  const drops = [];

  for (const p of products) {
    if (!p.price || p.price <= 0) continue;

    const history = await getPriceHistory(p.id, 30);
    if (history.length < 2) continue;

    // Find max price in recent history (excluding today)
    const pastPrices = history.slice(0, -1);
    if (pastPrices.length === 0) continue;

    const maxPast = Math.max(...pastPrices.map((h) => h.price));
    if (maxPast <= p.price) continue;

    const dropAmount = maxPast - p.price;
    const dropPercent = Math.round((dropAmount / maxPast) * 100);

    if (dropPercent >= thresholdPercent || dropAmount >= thresholdAmount) {
      drops.push({
        product: p,
        currentPrice: p.price,
        previousPrice: maxPast,
        dropPercent,
        dropAmount,
      });
    }
  }

  return drops.sort((a, b) => b.dropPercent - a.dropPercent);
}

// Build SVG sparkline for price history
export function buildPriceSparkline(history, width = 120, height = 32) {
  if (!history || history.length < 2) return "";

  const prices = history.map((h) => h.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || 1;

  const points = prices.map((price, i) => {
    const x = (i / (prices.length - 1)) * width;
    const y = height - ((price - min) / range) * (height - 4) - 2;
    return `${x},${y}`;
  }).join(" ");

  // Color: green if price went down, red if up, gray if flat
  const first = prices[0];
  const last = prices[prices.length - 1];
  const color = last < first ? "#4ade80" : last > first ? "#f87171" : "#666";

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${(prices.length - 1) / (prices.length - 1) * width}" cy="${height - ((last - min) / range) * (height - 4) - 2}" r="2" fill="${color}"/>
  </svg>`;
}
