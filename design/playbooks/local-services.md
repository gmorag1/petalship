# Local services and booking playbook (plumber, salon, cleaner, tutor, trainer)

Goal: in one glance the visitor knows what you do, where you work, that you are trustworthy, and how to book or call. Contact beats decoration.

## 1. First screen
- Desktop 1440x900: headline naming the service and the area ("Emergency plumbing in Portland and Beaverton"), a primary button ("Book online" or "Get a free quote"), a secondary "Call (503) 555-0134" link, and a trust line (star rating + review count, years in business, licensed/insured).
- Hero max 640px tall. Split layout: text left, one real-looking photo right (team, van, finished work, salon chair).
- Phone 390x844: headline, primary button, tap-to-call button, and rating line all visible without scrolling. Photo on phone max 220px or below the buttons.
- Phone number and hours visible in the header on every page.
- Services should start right below the hero.
- Logo: the tool of the trade (a wrench, a paint roller, scissors, a paw for pet care). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, Services, Pricing, Reviews, Area, phone link, "Book" button.
2. Hero with headline, booking button, call button, trust line.
3. Services grid: 3-6 cards with icon or photo, short description, "from $X" price, duration.
4. How it works: 3 steps (Book, We arrive / You visit, Done) with numbers.
5. Reviews: rating summary + 3 named quotes with neighborhood or date.
6. Before/after or gallery (real-looking work photos), 3-6 images.
7. Service area (list of towns, optional static map) and hours.
8. FAQ (pricing, guarantees, cancellation) + final booking CTA + footer with address, phone, license number.

## 3. Images
- Hero photo `aspect-[4/3]` or `aspect-[4/5]`, `object-cover`, `rounded-2xl`, max 560px tall.
- Service cards: `aspect-[3/2]` photo or a 40px icon, never both styles mixed in one grid.
- Gallery: all `aspect-square` or all `aspect-[4/3]`; before/after pairs side by side with labels.
- Team photos: `aspect-square rounded-full` 64-96px, consistent crop at the face.

## 4. Type and spacing
- h1 `text-4xl md:text-5xl`. Services title `text-3xl`. Price text `text-sm font-medium`.
- Container `max-w-6xl`, sections `py-16 md:py-20`.

## 5. Color
- Trades (plumber, electrician, cleaner): white or light gray base, a confident accent (blue, teal, orange). Salons and spas: warm off-white, soft neutral, muted accent (sage, terracotta, deep plum).
- Booking button in the accent everywhere. Call button as outline.

## 6. Components
- Booking bar or card: service select, date, "See times" button. Or a "Book online" button that opens a booking page with service, time slots, and contact steps.
- Price list: service name, duration, price, aligned in rows (salons) or "from $X" cards (trades).
- Trust row: rating stars, review platform name, license/insured badge, guarantee.
- Staff picker for salons: photo, name, specialty, next available time.
- Quote form: name, phone, email, short description, optional photo upload. Max 5 fields.

## 7. Mobile
- Sticky bottom bar with two buttons: "Call" and "Book" (each at least 44px tall, full width split).
- `tel:` links on every phone number.
- Time slots as a grid of pill buttons, at least 44px tall, 3 per row.

## 8. Self-check
1. On phone, are "Book" and "Call" both reachable without scrolling?
2. Does the headline name the service and the area?
3. Is a rating or review count visible in the first screen?
4. Do services show prices or "from" prices?
5. Is the phone number in the header on desktop and tappable on phone?
6. Does the services section start right below the hero on desktop?
7. Are hours and service area listed on the home page?
8. Is the quote/booking form 5 fields or fewer?

## Common mistakes
- A stock photo hero with a vague slogan and no phone number.
- Burying booking behind a "Contact us" page with a long form.
- Prices hidden entirely ("call for pricing") when a range would do.
- Generic stock people instead of the team, the van, or real work.
- Reviews with no names or dates, which read as fake.
