// Nike Product Monitor v2 — Service Worker (Module)

import { putProducts, getSeenIds, migrateFromV1, recordInteraction, getAllProducts } from "./lib/db.js";
import { searchProducts, discoverNewProducts } from "./lib/nike-api.js";
import { scoreProduct, recalculatePreferences, getTopCategories, generateTasteProfile, tasteProfileToMarkdown } from "./lib/preference-engine.js";
import { recordPrices, detectPriceDrops } from "./lib/price-tracker.js";

const ALARM_KEYWORD = "nikeKeywordCheck";
const ALARM_DISCOVERY = "nikeDiscoveryCheck";

// ---- Settings helpers ----

async function getSettings() {
  const defaults = { keywords: ["Korea"], checkInterval: 10, discoveryEnabled: true, discoveryInterval: 30 };
  const stored = await chrome.storage.sync.get(Object.keys(defaults));
  return { ...defaults, ...stored };
}

// ---- Notification ----

function notify(title, message, url) {
  const notifId = `nike-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  chrome.notifications.create(notifId, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message,
    priority: 2,
  });
  chrome.storage.local.set({ [`notif_${notifId}`]: url });
}

// ---- Keyword Check ----

async function checkKeywords() {
  const settings = await getSettings();
  const seenIds = new Set(await getSeenIds());
  const allResults = [];
  let newCount = 0;

  for (const keyword of settings.keywords) {
    const { products, total } = await searchProducts(keyword);
    if (products.length === 0) continue;

    // Score each product
    const scored = [];
    for (const p of products) {
      const { score, matchedFeatures } = await scoreProduct(p);
      scored.push({ ...p, score, matchedFeatures });
    }

    const newProducts = scored.filter((p) => !seenIds.has(p.id));
    newCount += newProducts.length;

    // Store all products + record prices
    await putProducts(scored);
    await recordPrices(products);

    // Mark as seen
    for (const p of newProducts) seenIds.add(p.id);

    allResults.push({ keyword, products: scored, total, newProducts });
  }

  // Check for price drops
  const allProducts = allResults.flatMap((r) => r.products);
  const drops = await detectPriceDrops(allProducts);

  // Save results for popup
  await chrome.storage.local.set({
    lastCheck: new Date().toISOString(),
    lastResults: allResults,
    lastDrops: drops,
  });

  // Badge
  const alertCount = newCount + drops.length;
  if (alertCount > 0) {
    chrome.action.setBadgeText({ text: String(alertCount) });
    chrome.action.setBadgeBackgroundColor({ color: "#FF6B35" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }

  // Notifications for new products (max 3)
  for (const result of allResults) {
    for (const p of result.newProducts.slice(0, 3)) {
      const priceStr = p.price ? ` — $${p.price}` : "";
      const scoreStr = p.score > 60 ? ` ★${p.score}` : "";
      notify(`Nike: ${result.keyword}`, `${p.title} ${p.subtitle}${priceStr}${scoreStr}`, p.url);
    }
    if (result.newProducts.length > 3) {
      notify(`Nike: ${result.keyword}`, `+${result.newProducts.length - 3} more new products`, "https://www.nike.com");
    }
  }

  // Notifications for price drops
  for (const drop of drops.slice(0, 2)) {
    notify(
      "Price Drop!",
      `${drop.product.title} — $${drop.previousPrice} → $${drop.currentPrice} (-${drop.dropPercent}%)`,
      drop.product.url
    );
  }

  console.log(`[Nike Monitor] Keyword check: ${newCount} new, ${drops.length} price drops`);
}

// ---- Discovery Check ----

async function checkDiscovery() {
  const settings = await getSettings();
  if (!settings.discoveryEnabled) return;

  const seenIds = new Set(await getSeenIds());
  const discovered = await discoverNewProducts(100);
  const newProducts = discovered.filter((p) => !seenIds.has(p.id));

  if (newProducts.length === 0) {
    console.log("[Nike Monitor] Discovery: no new products");
    return;
  }

  // Score new products
  const scored = [];
  for (const p of newProducts) {
    const { score, matchedFeatures } = await scoreProduct(p);
    scored.push({ ...p, score, matchedFeatures });
  }

  // Store and record prices
  await putProducts(scored);
  await recordPrices(newProducts);

  // Filter high-score recommendations
  const recommended = scored.filter((p) => p.score > 60).sort((a, b) => b.score - a.score);

  await chrome.storage.local.set({
    lastDiscovery: new Date().toISOString(),
    lastRecommended: recommended.slice(0, 30),
  });

  // Also do targeted discovery from top categories
  const topCats = await getTopCategories(3);
  for (const cat of topCats) {
    const { products } = await searchProducts(cat, 20);
    const catNew = products.filter((p) => !seenIds.has(p.id));
    if (catNew.length > 0) {
      const catScored = [];
      for (const p of catNew) {
        const { score, matchedFeatures } = await scoreProduct(p);
        catScored.push({ ...p, score, matchedFeatures });
      }
      await putProducts(catScored);
      const highScore = catScored.filter((p) => p.score > 70);
      for (const p of highScore.slice(0, 2)) {
        notify("Recommended", `${p.title} ${p.subtitle} — $${p.price} (★${p.score})`, p.url);
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  console.log(`[Nike Monitor] Discovery: ${newProducts.length} new, ${recommended.length} recommended`);
}

// ---- Alarm Handlers ----

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_KEYWORD) checkKeywords();
  if (alarm.name === ALARM_DISCOVERY) checkDiscovery();
});

// ---- Install / Startup ----

chrome.runtime.onInstalled.addListener(async () => {
  // Migrate v1 data
  await migrateFromV1();

  // Set default settings
  const { keywords } = await chrome.storage.sync.get("keywords");
  if (!keywords) await chrome.storage.sync.set({ keywords: ["Korea"] });

  const settings = await getSettings();

  chrome.alarms.create(ALARM_KEYWORD, {
    delayInMinutes: 0.1,
    periodInMinutes: settings.checkInterval,
  });

  chrome.alarms.create(ALARM_DISCOVERY, {
    delayInMinutes: 1,
    periodInMinutes: settings.discoveryInterval,
  });

  console.log("[Nike Monitor v2] Installed — keyword check every", settings.checkInterval, "min, discovery every", settings.discoveryInterval, "min");
});

// ---- Notification Click ----

chrome.notifications.onClicked.addListener(async (notifId) => {
  const key = `notif_${notifId}`;
  const data = await chrome.storage.local.get(key);
  if (data[key]) {
    chrome.tabs.create({ url: data[key] });
    chrome.storage.local.remove(key);
  }
  chrome.notifications.clear(notifId);
});

// ---- Messages from Popup ----

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    async checkNow() {
      await checkKeywords();
      return { ok: true };
    },
    async discoverNow() {
      await checkDiscovery();
      return { ok: true };
    },
    async likeProduct() {
      await recordInteraction(msg.productId, "like");
      await recalculatePreferences();
      return { ok: true };
    },
    async skipProduct() {
      await recordInteraction(msg.productId, "skip");
      await recalculatePreferences();
      return { ok: true };
    },
    clearBadge() {
      chrome.action.setBadgeText({ text: "" });
      return { ok: true };
    },
    async updateSettings() {
      await chrome.storage.sync.set(msg.settings);
      const s = await getSettings();
      chrome.alarms.create(ALARM_KEYWORD, { delayInMinutes: s.checkInterval, periodInMinutes: s.checkInterval });
      chrome.alarms.create(ALARM_DISCOVERY, { delayInMinutes: s.discoveryInterval, periodInMinutes: s.discoveryInterval });
      return { ok: true };
    },
    async generateProfile() {
      const profile = await generateTasteProfile();
      return { ok: true, profile };
    },
    async exportProfile() {
      const profile = await generateTasteProfile();
      const markdown = tasteProfileToMarkdown(profile);
      // data URL works in MV3 service workers (blob URLs don't)
      const dataUrl = "data:text/markdown;base64," + btoa(unescape(encodeURIComponent(markdown)));
      chrome.downloads.download({
        url: dataUrl,
        filename: "docs/learned/fashion-profile.md",
        saveAs: false,
      });
      // Also save to chrome.storage.sync for persistence
      const compact = {
        generatedAt: profile.generatedAt,
        stats: profile.stats,
        preferences: profile.preferences,
      };
      await chrome.storage.sync.set({ tasteProfile: compact });
      return { ok: true, markdown };
    },
  };

  const handler = handlers[msg.action];
  if (handler) {
    Promise.resolve(handler()).then(sendResponse);
    return true; // async
  }
});
