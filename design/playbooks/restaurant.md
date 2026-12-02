# Restaurant and cafe playbook

Goal: a hungry person (often on a phone, right before a meal) finds the menu, hours, location, and how to book or order in under 10 seconds.

## 1. First screen
- Desktop 1440x900: restaurant name, one line on the cuisine and vibe, buttons "Reserve a table" (primary) and "View menu" (secondary), plus today's hours and the address in a small info row.
- Food photography is welcome, but cap the hero at 640px and keep the text on a dark overlay (`bg-black/45`) or on a solid panel beside the photo.
- What the most liked restaurant designs share: a large serif headline with the dish photo beside it (not a dark full-bleed photo behind everything), two buttons, and 3-4 signature dishes already peeking into the first screen.
- Phone 390x844: name, "Reserve" or "Order online", "Menu", and "Open today 11am to 10pm" visible without scrolling.
- Menu, hours, address, phone, reservations, and ordering must be reachable from the header on every page.
- Logo: the signature dish or a utensil (a noodle bowl, a pizza slice, a coffee cup). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, Menu, Reserve, Order, Location, phone.
2. Hero: name, tagline, two buttons, info row (hours today, neighborhood, price level).
3. Menu highlights: 4-6 signature dishes with photo, name, short description, price, and a "Full menu" link.
4. About / story: 2-3 sentences + one photo of the room or the chef.
5. Full menu or menu tabs (Breakfast, Lunch, Dinner, Drinks) as real HTML text, never a PDF only.
6. Reviews or press quotes (3 short ones).
7. Location: address, map, hours table, parking/transit note.
8. Private events or catering (optional), then footer.

## 3. Images
- Dish cards: `aspect-square` or `aspect-[4/3]`, `object-cover`, same lighting style and angle across cards.
- Hero: `aspect-[16/9]` max 640px desktop, `aspect-[4/3]` max 280px phone.
- Interior shot for the story section `aspect-[3/2]`. No more than 8-10 photos on the home page.

## 4. Type and spacing
- A display or serif font for the name and headings is fitting here; body stays a clean sans.
- h1 `text-4xl md:text-6xl`. Menu item name `text-base font-semibold`, description `text-sm text-muted`, price `text-base font-medium tabular-nums` aligned right.
- Menu in `max-w-3xl` or two columns on desktop (`md:grid-cols-2 gap-x-12`).

## 5. Color
- Warm neutral base (cream, stone, charcoal) with one accent drawn from the cuisine or brand (tomato red, olive, mustard). Dark themes are fine for bars and evening spots, but keep text contrast at 4.5:1.

## 6. Components
- Info row/chips: open now status, hours today, price level, cuisine.
- Menu list: dish name, dotted or spaced line, price; dietary tags (V, VG, GF) as small chips with a legend.
- Menu category tabs that stick under the header while scrolling the menu.
- Reservation widget: party size, date, time, "Find a table". Or a button to the booking provider.
- Hours table with today highlighted.

## 7. Mobile
- Sticky bottom bar: "Reserve" (or "Order") + "Call" + "Directions".
- Menu categories as a horizontal scroll row of chips.
- Address opens maps; phone opens the dialer.

## 8. Self-check
1. On phone, are the reserve/order button and today's hours visible without scrolling?
2. Is the menu readable as HTML text with prices?
3. Is the address and a map or directions link on the home page?
4. Do dish photos share one ratio and style?
5. Is text over the hero photo easy to read (overlay or panel)?
6. Are dietary tags explained by a legend?
7. Can the menu be reached in one tap from the first screen?

## Common mistakes
- Menu only as a PDF download.
- A full-screen autoplay food video with the hours buried in the footer.
- Fancy script fonts for body text or prices.
- No price on menu items.
- Different hours shown in two places.
