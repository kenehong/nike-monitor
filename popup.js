// Nike Monitor v2 — Popup Script (Module)

// ---- DOM refs ----
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const $keywords = $("#keywords");
const $newKeyword = $("#newKeyword");
const $addBtn = $("#addBtn");
const $checkNow = $("#checkNow");
const $clearBadge = $("#clearBadge");
const $status = $("#status");
const $interval = $("#interval");
const $monitorResults = $("#monitorResults");
const $recommendedResults = $("#recommendedResults");
const $dropResults = $("#dropResults");
const $recBadge = $("#recBadge");
const $dropBadge = $("#dropBadge");
const $profileContent = $("#profileContent");
const $exportProfile = $("#exportProfile");
const $refreshProfile = $("#refreshProfile");
const $exportStatus = $("#exportStatus");

// ---- Element helper ----
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (k === "className") node.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (typeof c === "string") node.appendChild(document.createTextNode(c));
    else if (c) node.appendChild(c);
  }
  return node;
}

// ---- Tabs ----
$$(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    $$(".tab").forEach((t) => t.classList.remove("active"));
    $$(".panel").forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    $(`#panel-${tab.dataset.tab}`).classList.add("active");
  });
});

// ---- Keywords (stored in chrome.storage.sync) ----
async function getKeywords() {
  const { keywords } = await chrome.storage.sync.get("keywords");
  return keywords || ["Korea"];
}

async function renderKeywords() {
  const keywords = await getKeywords();
  $keywords.replaceChildren();
  for (const kw of keywords) {
    const removeBtn = el("span", { className: "remove", text: "\u00d7" });
    removeBtn.addEventListener("click", async () => {
      const updated = keywords.filter((k) => k !== kw);
      await chrome.storage.sync.set({ keywords: updated });
      renderKeywords();
    });
    $keywords.appendChild(el("span", { className: "keyword-tag" }, [kw, removeBtn]));
  }
}

async function addKeyword() {
  const val = $newKeyword.value.trim();
  if (!val) return;
  const keywords = await getKeywords();
  if (keywords.includes(val)) { $newKeyword.value = ""; return; }
  keywords.push(val);
  await chrome.storage.sync.set({ keywords });
  $newKeyword.value = "";
  renderKeywords();
}

$addBtn.addEventListener("click", addKeyword);
$newKeyword.addEventListener("keydown", (e) => { if (e.key === "Enter") addKeyword(); });

// ---- Product Card Builder ----
function scoreClass(score) {
  if (score >= 70) return "score-high";
  if (score >= 50) return "score-mid";
  return "score-low";
}

function buildProductCard(p, { isNew = false, showScore = false, dropInfo = null } = {}) {
  const card = el("div", { className: "product" });

  // Image (clickable → open product page)
  const imgWrap = el("div", { className: "product-img-wrap" });
  imgWrap.addEventListener("click", () => chrome.tabs.create({ url: p.url }));
  if (p.imageUrl) {
    imgWrap.appendChild(el("img", { src: p.imageUrl, alt: "", loading: "lazy" }));
  } else {
    imgWrap.appendChild(el("div", { style: { width: "72px", height: "72px", background: "#0d0d0d" } }));
  }
  card.appendChild(imgWrap);

  // Info
  const info = el("div", { className: "product-info" });

  // Title (clickable)
  const titleEl = el("div", { className: "product-title", text: p.title });
  titleEl.addEventListener("click", () => chrome.tabs.create({ url: p.url }));
  info.appendChild(titleEl);

  // Subtitle
  const subText = [p.subtitle, p.colorDescription].filter(Boolean).join(" ");
  if (subText) info.appendChild(el("div", { className: "product-subtitle", text: subText }));

  // Meta row: price + score + badges
  const meta = el("div", { className: "product-meta" });

  // Price
  const priceDiv = el("div", { className: "product-price" });
  if (p.price && p.fullPrice && p.price < p.fullPrice) {
    priceDiv.appendChild(el("span", { className: "sale", text: `$${p.price}` }));
    priceDiv.appendChild(document.createTextNode(" "));
    priceDiv.appendChild(el("s", { style: { color: "#555", fontWeight: "400" } }, [`$${p.fullPrice}`]));
  } else if (p.price) {
    priceDiv.textContent = `$${p.price}`;
  }
  meta.appendChild(priceDiv);

  // Score badge
  if (showScore && p.score !== undefined && p.score !== 50) {
    meta.appendChild(el("span", { className: `product-score ${scoreClass(p.score)}`, text: `★${p.score}` }));
  }

  // NEW badge
  if (isNew) meta.appendChild(el("span", { className: "product-new", text: "NEW" }));

  // Price drop badge
  if (dropInfo) {
    meta.appendChild(el("span", { className: "product-drop", text: `-${dropInfo.dropPercent}%` }));
  }

  // Matched features
  if (p.matchedFeatures && p.matchedFeatures.length > 0) {
    const featureText = p.matchedFeatures.slice(0, 3).join(", ");
    meta.appendChild(el("span", { className: "product-features", text: featureText }));
  }

  info.appendChild(meta);
  card.appendChild(info);

  // Like / Skip buttons
  const actions = el("div", { className: "product-actions" });

  const likeBtn = el("button", { className: "btn-like", text: "\u2191" });
  likeBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: "likeProduct", productId: p.id });
    likeBtn.classList.add("active");
    skipBtn.classList.remove("active");
  });

  const skipBtn = el("button", { className: "btn-skip", text: "\u2193" });
  skipBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: "skipProduct", productId: p.id });
    skipBtn.classList.add("active");
    likeBtn.classList.remove("active");
  });

  actions.appendChild(likeBtn);
  actions.appendChild(skipBtn);
  card.appendChild(actions);

  return card;
}

// ---- Render Monitor Tab ----
async function renderMonitor() {
  const { lastResults, lastCheck } = await chrome.storage.local.get(["lastResults", "lastCheck"]);

  if (lastCheck) {
    $status.textContent = `Last: ${new Date(lastCheck).toLocaleTimeString()}`;
  } else {
    $status.textContent = "Not checked yet";
  }

  $monitorResults.replaceChildren();

  if (!lastResults || lastResults.length === 0) {
    $monitorResults.appendChild(el("div", { className: "empty", text: 'Click "Check Now" to start monitoring.' }));
    return;
  }

  for (const group of lastResults) {
    const groupDiv = el("div", { className: "product-group" });

    const header = el("div", { className: "group-header" });
    header.appendChild(el("span", { text: `"${group.keyword}"` }));
    const newCount = group.newProducts?.length || 0;
    header.appendChild(el("span", { className: "count", text: `${group.total} total, ${newCount} new` }));
    groupDiv.appendChild(header);

    const newIds = new Set((group.newProducts || []).map((p) => p.id));
    // Sort new products first, then by score
    const products = [...group.products]
      .sort((a, b) => {
        const aNew = newIds.has(a.id) ? 1 : 0;
        const bNew = newIds.has(b.id) ? 1 : 0;
        if (bNew !== aNew) return bNew - aNew;
        return (b.score || 0) - (a.score || 0);
      })
      .slice(0, 20);

    if (products.length === 0) {
      groupDiv.appendChild(el("div", { className: "empty", text: "No products found" }));
    }

    for (const p of products) {
      groupDiv.appendChild(buildProductCard(p, { isNew: newIds.has(p.id), showScore: true }));
    }
    $monitorResults.appendChild(groupDiv);
  }
}

// ---- Render Recommended Tab ----
async function renderRecommended() {
  const { lastRecommended } = await chrome.storage.local.get("lastRecommended");

  $recommendedResults.replaceChildren();

  if (!lastRecommended || lastRecommended.length === 0) {
    const msg = el("div", { className: "cold-start" });
    msg.appendChild(el("p", {}, [
      el("strong", { text: "No recommendations yet" }),
    ]));
    msg.appendChild(el("p", { text: "Like or skip products in the Monitoring tab to teach the engine your taste. After a few interactions, recommendations will appear here.", style: { marginTop: "8px" } }));
    $recommendedResults.appendChild(msg);
    return;
  }

  $recBadge.textContent = lastRecommended.length;
  $recBadge.style.display = lastRecommended.length > 0 ? "inline-block" : "none";

  const groupDiv = el("div", { className: "product-group" });
  const header = el("div", { className: "group-header" });
  header.appendChild(el("span", { text: "Based on your preferences" }));
  header.appendChild(el("span", { className: "count", text: `${lastRecommended.length} matches` }));
  groupDiv.appendChild(header);

  for (const p of lastRecommended.slice(0, 20)) {
    groupDiv.appendChild(buildProductCard(p, { showScore: true }));
  }
  $recommendedResults.appendChild(groupDiv);
}

// ---- Render Price Drops Tab ----
async function renderDrops() {
  const { lastDrops } = await chrome.storage.local.get("lastDrops");

  $dropResults.replaceChildren();

  if (!lastDrops || lastDrops.length === 0) {
    $dropResults.appendChild(el("div", { className: "empty", text: "No price drops detected yet. Price tracking starts after the first check." }));
    return;
  }

  $dropBadge.textContent = lastDrops.length;
  $dropBadge.style.display = lastDrops.length > 0 ? "inline-block" : "none";

  const groupDiv = el("div", { className: "product-group" });
  const header = el("div", { className: "group-header" });
  header.appendChild(el("span", { text: "Recent Price Drops" }));
  header.appendChild(el("span", { className: "count", text: `${lastDrops.length} drops` }));
  groupDiv.appendChild(header);

  for (const drop of lastDrops) {
    const card = buildProductCard(drop.product, { showScore: true, dropInfo: drop });

    // Add price drop detail
    const dropDetail = el("div", {
      style: { fontSize: "10px", fontFamily: "var(--font)", color: "#32d74b", padding: "2px 0 0 84px" },
      text: `$${drop.previousPrice} → $${drop.currentPrice} (saved $${drop.dropAmount})`,
    });
    card.appendChild(dropDetail);
    groupDiv.appendChild(card);
  }
  $dropResults.appendChild(groupDiv);
}

// ---- Render Profile Tab ----
function buildProfileTags(items, type) {
  const container = el("div", { className: "profile-tags" });
  for (const [name, weight] of items) {
    const tag = el("span", { className: `profile-tag ${type}` }, [
      name,
      el("span", { className: "weight", text: `${weight > 0 ? "+" : ""}${weight.toFixed(1)}` }),
    ]);
    container.appendChild(tag);
  }
  return container;
}

function buildProfileSection(label, data) {
  const section = el("div", { className: "profile-section" });
  section.appendChild(el("div", { className: "profile-label", text: label }));

  if (data.likes.length === 0 && data.dislikes.length === 0) {
    section.appendChild(el("div", { style: { fontSize: "10px", color: "#555" }, text: "Not enough data" }));
    return section;
  }

  if (data.likes.length > 0) section.appendChild(buildProfileTags(data.likes, "like"));
  if (data.dislikes.length > 0) section.appendChild(buildProfileTags(data.dislikes, "dislike"));
  return section;
}

async function renderProfile() {
  $profileContent.replaceChildren();

  let resp;
  try {
    resp = await chrome.runtime.sendMessage({ action: "generateProfile" });
  } catch (e) {
    console.warn("[Profile] Could not load profile:", e);
  }
  if (!resp?.ok || !resp.profile) {
    $profileContent.appendChild(el("div", { className: "empty", text: "No preference data yet. Like or skip products to start building your profile." }));
    return;
  }

  const { stats, preferences, topLikedProducts } = resp.profile;

  // Stats grid
  const statsGrid = el("div", { className: "profile-stats" });
  const statItems = [
    { value: stats.totalProductsSeen, label: "Products Seen" },
    { value: stats.uniqueProducts, label: "Rated" },
    { value: `${stats.likeRate}%`, label: "Like Rate" },
    { value: stats.likeCount, label: "Likes" },
  ];
  for (const s of statItems) {
    const stat = el("div", { className: "profile-stat" });
    stat.appendChild(el("div", { className: "profile-stat-value", text: String(s.value) }));
    stat.appendChild(el("div", { className: "profile-stat-label", text: s.label }));
    statsGrid.appendChild(stat);
  }
  $profileContent.appendChild(statsGrid);

  const analysis = resp.profile.analysis;

  // Style archetype
  if (analysis?.archetype?.primary && analysis.archetype.primary !== "Exploring") {
    const archSection = el("div", { className: "profile-section" });
    archSection.appendChild(el("div", { className: "profile-label", text: "Style Identity" }));
    let label = analysis.archetype.primary;
    if (analysis.archetype.secondary) label += ` + ${analysis.archetype.secondary}`;
    archSection.appendChild(el("div", { style: { fontSize: "12px", color: "#e0e0e0", letterSpacing: "1px" }, text: label }));
    archSection.appendChild(el("div", { style: { fontSize: "9px", color: "#666", marginTop: "2px" }, text: `confidence: ${analysis.archetype.confidence}` }));
    $profileContent.appendChild(archSection);
  }

  // Preference sections
  $profileContent.appendChild(buildProfileSection("Brands & Lines", preferences.categories));
  $profileContent.appendChild(buildProfileSection("Product Types", preferences.keywords));
  $profileContent.appendChild(buildProfileSection("Price Range", preferences.priceRanges));
  $profileContent.appendChild(buildProfileSection("Colors", preferences.colors));

  // Cross-feature combos
  if (analysis?.topCombos?.length > 0) {
    const comboSection = el("div", { className: "profile-section" });
    comboSection.appendChild(el("div", { className: "profile-label", text: "Style Patterns" }));
    for (const { combo, count, percent } of analysis.topCombos.slice(0, 5)) {
      const row = el("div", { style: { fontSize: "10px", padding: "2px 0", display: "flex", justifyContent: "space-between" } });
      row.appendChild(el("span", { text: combo, style: { color: "#e0e0e0" } }));
      row.appendChild(el("span", { text: `${count}x (${percent}%)`, style: { color: "#666" } }));
      comboSection.appendChild(row);
    }
    $profileContent.appendChild(comboSection);
  }

  // Brand diversity
  if (analysis?.brandDiversity?.brands?.length > 0) {
    const divSection = el("div", { className: "profile-section" });
    divSection.appendChild(el("div", { className: "profile-label", text: `Brand Mix: ${analysis.brandDiversity.label}` }));
    for (const b of analysis.brandDiversity.brands.slice(0, 5)) {
      const row = el("div", { style: { display: "flex", alignItems: "center", gap: "6px", padding: "2px 0" } });
      row.appendChild(el("span", { text: b.name, style: { fontSize: "10px", color: "#e0e0e0", width: "70px" } }));
      const barWrap = el("div", { style: { flex: "1", height: "4px", background: "#1a1a1a" } });
      barWrap.appendChild(el("div", { style: { width: `${b.percent}%`, height: "4px", background: "#e0e0e0" } }));
      row.appendChild(barWrap);
      row.appendChild(el("span", { text: `${b.percent}%`, style: { fontSize: "9px", color: "#666", width: "30px", textAlign: "right" } }));
      divSection.appendChild(row);
    }
    $profileContent.appendChild(divSection);
  }

  // Pricing behavior
  if (analysis?.pricing?.avgLikedPrice > 0) {
    const priceSection = el("div", { className: "profile-section" });
    priceSection.appendChild(el("div", { className: "profile-label", text: "Price Behavior" }));
    const { avgLikedPrice, avgSkippedPrice, saleSeekerRate } = analysis.pricing;
    priceSection.appendChild(el("div", { style: { fontSize: "10px", color: "#e0e0e0" }, text: `Avg liked: $${avgLikedPrice}` }));
    if (avgSkippedPrice > 0) priceSection.appendChild(el("div", { style: { fontSize: "10px", color: "#666" }, text: `Avg skipped: $${avgSkippedPrice}` }));
    if (saleSeekerRate > 0) priceSection.appendChild(el("div", { style: { fontSize: "10px", color: "#32d74b" }, text: `Sale items in likes: ${saleSeekerRate}%` }));
    $profileContent.appendChild(priceSection);
  }

  // Trends
  if (analysis?.trends?.length > 0) {
    const trendSection = el("div", { className: "profile-section" });
    trendSection.appendChild(el("div", { className: "profile-label", text: "Recent Trends" }));
    for (const t of analysis.trends) {
      const icon = t.direction === "new" ? "+" : t.direction === "rising" ? "\u2191" : "\u2193";
      const color = t.direction === "fading" ? "#666" : "#e0e0e0";
      trendSection.appendChild(el("div", { style: { fontSize: "10px", color, padding: "1px 0" }, text: `${icon} ${t.detail}` }));
    }
    $profileContent.appendChild(trendSection);
  }

  // Top liked products
  if (topLikedProducts.length > 0) {
    const section = el("div", { className: "profile-section" });
    section.appendChild(el("div", { className: "profile-label", text: "Top Liked" }));
    for (const p of topLikedProducts) {
      const price = p.price ? `$${p.price}` : "";
      const line = el("div", { style: { fontSize: "10px", color: "#aaa", padding: "2px 0" } });
      line.appendChild(el("span", { text: p.title, style: { color: "#e0e0e0" } }));
      if (price) line.appendChild(el("span", { text: ` — ${price}`, style: { color: "#888" } }));
      section.appendChild(line);
    }
    $profileContent.appendChild(section);
  }
}

// ---- Profile Export ----
$exportProfile.addEventListener("click", async () => {
  $exportProfile.disabled = true;
  $exportStatus.textContent = "Exporting...";
  try {
    const resp = await chrome.runtime.sendMessage({ action: "exportProfile" });
    if (resp?.ok) {
      $exportStatus.textContent = "Saved to Downloads/docs/learned/fashion-profile.md";
    } else {
      $exportStatus.textContent = "Export failed";
    }
  } catch (e) {
    $exportStatus.textContent = "Export failed — extension context required";
  }
  $exportProfile.disabled = false;
});

$refreshProfile.addEventListener("click", renderProfile);

// ---- Actions ----
$checkNow.addEventListener("click", async () => {
  $checkNow.textContent = "";
  $checkNow.appendChild(el("span", { className: "spinner" }));
  $checkNow.appendChild(document.createTextNode(" Checking..."));
  $checkNow.disabled = true;
  await chrome.runtime.sendMessage({ action: "checkNow" });
  setTimeout(async () => {
    await renderAll();
    $checkNow.textContent = "Check Now";
    $checkNow.disabled = false;
  }, 2000);
});

$clearBadge.addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "clearBadge" });
});

// ---- Interval ----
async function loadInterval() {
  const { checkInterval } = await chrome.storage.sync.get("checkInterval");
  if (checkInterval) $interval.value = String(checkInterval);
}

$interval.addEventListener("change", () => {
  const mins = parseInt($interval.value);
  chrome.runtime.sendMessage({ action: "updateSettings", settings: { checkInterval: mins } });
});

// ---- Init ----
async function renderAll() {
  await renderMonitor();
  await renderRecommended();
  await renderDrops();
  await renderProfile();
}

async function init() {
  await renderKeywords();
  await loadInterval();
  await renderAll();
}

init();
