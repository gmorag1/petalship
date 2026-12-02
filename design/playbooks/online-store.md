# Online store playbook

Goal: a shopper understands what you sell and sees products within seconds. Products are the hero, not a banner photo.

## 1. First screen
- Desktop 1440x900: header + a compact promo/hero no taller than 480px, and the top of a category row or product grid visible by y=800.
- What the most liked store designs of the past year share: the promo takes about a third of the first screen, and real product cards with price and an add button already show below it, often with a category or filter row.
- Better default: a split hero (text left, one product image right) at `py-12 md:py-16`, or skip the hero and open with a headline above a category row.
- Phone 390x844: headline, one-line value prop, "Shop now" button, and the first row of category tiles or products visible without scrolling. Hero image on phone max 240px tall, or hidden.
- Show the range of what is sold. Visitors judge the catalog from the home page; if a product type is not visible, they assume you do not sell it. Aim to surface at least 40% of product types (via category tiles) on the home page.
- Main action: "Shop now" or "Shop [category]", linking straight to a product grid.
- Logo: a simple drawing of the main product (a stick and puck, a sneaker, a mug). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, category links, search, account, cart with count.
2. Compact hero or promo strip (one message, one button). Optional thin announcement bar (free shipping, returns).
3. Shop by category: 4-8 tiles with image and label.
4. Best sellers or new arrivals: 4-8 product cards.
5. Value props row: shipping, returns, warranty, sizing help (3-4 icons, one line each).
6. Second product row or a featured collection with a short story.
7. Reviews: star rating summary + 3 short customer quotes.
8. Newsletter signup and footer (shipping, returns, contact, FAQ).

## 3. Images
- Product cards: one ratio for the whole store, `aspect-[4/5]` (apparel, gear) or `aspect-square` (small goods). `object-cover`, same background (light neutral) on every product shot.
- Category tiles: `aspect-[4/3]` or `aspect-square`, label below or on a dark gradient at the bottom.
- Hero image max 480px tall desktop, 240px phone. Prefer the product itself over lifestyle wide shots.
- Optional hover swap to a second image on desktop. Never autoplay video in cards.

## 4. Type and spacing
- h1 `text-3xl md:text-5xl` (stores need smaller heroes than landing pages). Section titles `text-2xl md:text-3xl` with a "View all" link aligned right.
- Product name `text-sm md:text-base font-medium`, price `text-base font-semibold`, old price `line-through text-muted`.
- Grid: `grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6` in `max-w-7xl`.

## 5. Color
- Neutral, near-white or warm off-white background so products carry the color. One accent for "Add to cart" and sale badges.
- Sale/discount in one consistent color (e.g. red-600), used only for price info.

## 6. Components
- Cart icon with live count badge; slide-over cart drawer on add.
- Product card: image, name, price, rating stars + count, quick "Add to cart" (or "Choose options" when sizes exist), optional badge (New, Sale).
- Filter chips and sort dropdown on collection pages; selected filters shown as removable chips.
- Product page: gallery left, title/price/options/add-to-cart right and above the fold, then details, sizing, shipping, reviews.
- Trust bits near the buy button: shipping time, return window, secure checkout.

## 7. Mobile
- 2-column product grid (never 1 big card per row for browsing).
- Category row as horizontal scroll (`overflow-x-auto snap-x`) with the next tile half visible.
- Sticky bottom "Add to cart" bar on product pages. Filters open in a bottom sheet.
- Search reachable from the header in one tap.

## 8. Self-check
1. On desktop, do at least 4 products or category tiles show within the first 1.5 screens?
2. On phone, is at least one row of products or categories visible in the first screen?
3. Is the hero shorter than 480px on desktop?
4. Do all product cards share one aspect ratio and background?
5. Does every product card show a price?
6. Is the cart icon with count visible in the header on both sizes?
7. Can a shopper reach a product grid in one tap from the first screen?
8. Is the product grid 2 columns on phone?
9. Are prices and names realistic (no "Product 1, $0.00")?

## Common mistakes
- A full-screen lifestyle photo before any product (the classic first-draft failure).
- A hero carousel as the main way to show the range; most visitors never see slide 2.
- Mixed product image ratios, so the grid looks jagged.
- Hiding price until hover, or "Add to cart" buttons in five styles.
- Only one category shown on the home page, so the store looks smaller than it is.
