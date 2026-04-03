# Nike Product Monitor v2 — Chrome/Edge Extension

Smart Nike product monitor with auto-learning preferences, auto-discovery, and price drop alerts.

## Architecture

```
manifest.json              MV3 config (module service worker)
background.js              Orchestrator — alarms, message routing, notifications
popup.html                 Popup UI — 3 tabs (Monitoring / Recommended / Price Drops)
popup.js                   Popup logic — rendering, interactions, settings
lib/
  db.js                    IndexedDB wrapper (products, priceHistory, interactions, preferences)
  nike-api.js              Nike API client (keyword search + discovery feed)
  preference-engine.js     Preference learning + scoring + taste profile generation
  price-tracker.js         Price recording + drop detection
icons/                     Extension icons (16/48/128px)
docs/learned/
  LEARNINGS.md             Evergreen insights
  fashion-profile.md       Auto-exported taste profile (read by Claude)
```

## How It Works

### Keyword Monitoring (every N minutes)
1. Fetch Nike product feed API for each keyword
2. Score products against learned preferences
3. Store in IndexedDB, record prices
4. New products → Chrome notification + badge

### Auto-Discovery (every 30 minutes)
1. Fetch newest products from Nike's broad feed (no keyword)
2. Filter out already-seen products
3. Score against preferences → high-score items go to "Recommended" tab
4. Also searches user's top preferred categories

### Preference Learning
1. User clicks 👍 (like) or 👎 (skip) on any product card
2. System extracts features: categories, price range, colors, keywords
3. Weights updated with time-decay (older interactions matter less)
4. Score = sigmoid-normalized weighted sum of matching features (0-100)
5. Products scoring > 60 appear in Recommended tab

### Price Drop Detection
1. Every check records current price in IndexedDB
2. Compares against max price in last 30 days
3. Alerts if drop > 10% or > $20

## Data Storage

| Store | Backend | Purpose |
|-------|---------|---------|
| Settings (keywords, intervals) | `chrome.storage.sync` | Small, syncs across devices |
| Products + scores | IndexedDB `products` | Full product metadata |
| Price history | IndexedDB `priceHistory` | Daily snapshots per product |
| Interactions | IndexedDB `interactions` | Like/skip log for learning |
| Preferences | IndexedDB `preferences` | Computed feature weights |

## Nike API

**Endpoint**: `https://api.nike.com/product_feed/threads/v2/`
- `searchTerms` — keyword query
- `filter=marketplace(US)` — US market
- `count` / `anchor` — pagination
- Images from `static.nike.com` via `squarishURL`

### Taste Profile Export
1. Profile tab shows learned preferences visually (stats, brands, colors, price ranges)
2. "Export" button downloads `fashion-profile.md` to Downloads/docs/learned/
3. Profile also saved to `chrome.storage.sync` for persistence across data clears
4. Claude reads `docs/learned/fashion-profile.md` in future conversations

## Development

```bash
# Load in Edge/Chrome
edge://extensions/ → Developer Mode → Load unpacked → select this folder

# After code changes, click reload on extensions page
```

## Feature Extraction Categories

The preference engine recognizes:
- **Brands/Lines**: jordan, dunk, air max, air force, blazer, pegasus, vapormax...
- **Product types**: jersey, t-shirt, hoodie, shoes, sneakers, hat, bag...
- **National teams**: korea, usa, england, france, brazil...
- **Colors**: black, white, red, blue, green, gold, silver...
- **Price ranges**: 0-50, 50-100, 100-150, 150-200, 200+
