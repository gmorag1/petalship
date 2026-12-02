# Real estate and listings playbook (homes, rentals, directories, marketplaces)

Goal: the visitor starts searching right away and sees real listings with price, photo, and key facts. Search and good photos drive everything.

## 1. First screen
- Desktop 1440x900: a compact hero (max 520px) with a headline and a search bar (location, type, price, "Search") as the main action, plus the top row of featured listings visible by y=850.
- Alternative for single-agent sites: agent name, area served, "Search homes" and "Book a call" buttons, featured listings right below.
- Phone 390x844: headline, search field, and search button visible without scrolling; the first listing card starts within the first screen or right below.
- Logo: what is listed (a house roof, a car, a key). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, Buy, Rent, Sell, Agents/About, saved listings (heart with count), "Contact" (primary).
2. Hero with search bar (location input with suggestions, type select, price range, search button).
3. Featured or new listings: 6-8 cards.
4. Browse by area or type: 4-6 tiles (neighborhoods, property types).
5. Why us / numbers: homes sold, average days on market, rating.
6. Agent or team: photo, name, phone, short bio.
7. Testimonials (2-3), then market insight or blog (optional).
8. Final CTA (book a valuation / contact), footer.

Results page: filters bar on top (price, beds, baths, type, more), list on the left and map on the right on desktop (`lg:grid-cols-[1fr_480px]`), sort dropdown, result count.

## 3. Images
- Listing cards: `aspect-[4/3]` or `aspect-[3/2]`, `object-cover`, `rounded-xl`, same ratio everywhere; optional image count badge and swipeable photos.
- Listing detail: gallery grid (one large + 4 small) with "Show all photos", capped at 520px tall on desktop.
- Area tiles `aspect-[4/3]` with label on a dark gradient.
- Hero image max 520px desktop, 220px phone, or a solid color with the search bar.

## 4. Type and spacing
- h1 `text-3xl md:text-5xl`. Price on cards `text-xl font-semibold tabular-nums`, facts line (beds, baths, sq ft) `text-sm text-muted`, address `text-sm`.
- Grid `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6` in `max-w-7xl`.

## 5. Color
- Clean white or light neutral base; one trustworthy accent (navy, deep green, teal) for search and contact buttons. Status badges (New, Price drop, Pending) in small muted chips.

## 6. Components
- Search bar with location autocomplete, filter chips with active state and "Clear all", sort, saved/heart button on each card, map with price pins, listing card (photo, price, beds/baths/size, address, badge), agent contact card, mortgage or price estimate block, schedule-a-tour form.
- Listing detail: title + price + key facts + contact card above the fold, then description, features list, map, neighborhood info (schools, transit), price history.

## 7. Mobile
- Search collapses to one tappable field that opens a full-screen search sheet.
- Results as single-column cards; a floating "Map" toggle button switches list and map.
- Filters in a bottom sheet with a sticky "Show 124 homes" button.
- Listing detail: sticky bottom bar with "Contact agent" and "Schedule tour".

## 8. Self-check
1. Is the search bar visible in the first screen on both sizes?
2. On desktop, do at least 3 listings show within the first 1.5 screens?
3. Does every listing card show price, photo, key facts, and location?
4. Do all listing photos share one ratio?
5. Can filters be cleared in one tap, with active filters shown?
6. On phone, is there a clear way to switch between list and map?
7. Is a contact or tour action visible above the fold on listing pages?
8. Are prices and addresses realistic and consistent?

## Common mistakes
- A full-screen drone video before the search bar.
- Listing cards missing price or with stretched photos.
- Filters that only offer coarse preset ranges with no way to type exact values.
- Map and list fighting for space on phones.
- Cluttered result pages with ads and banners between listings.
