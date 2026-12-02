# SaaS product landing page playbook

Goal: in about 5 seconds the visitor knows what the product does, who it is for, and how to start. Show the product, not abstract art.

## 1. First screen
- Desktop 1440x900: headline (what it does, under 10 words), subhead (who it is for and the main benefit, 1-2 lines), primary button ("Start free" / "Get started"), secondary button ("Book a demo" or "See how it works"), a reassurance line ("Free 14-day trial. No credit card."), and the top of a product screenshot.
- Hero text centered or left aligned in `max-w-3xl`, padding `pt-16 pb-12 md:pt-24 md:pb-16`. The product screenshot sits directly below or to the right and may be cut off by the fold; that is good, it invites scrolling.
- Phone 390x844: headline, subhead, primary button visible without scrolling; screenshot starts below.
- Logo strip or a single proof line ("Used by 2,000+ teams") visible within the first 1.2 screens.
- Logo: a shape that hints at what the product does (a check mark for tasks, a chart bar for analytics, a chat bubble for messaging). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, Product, Pricing, Customers, Docs, "Sign in" (text) + "Start free" (primary).
2. Hero with headline, subhead, two buttons, reassurance line.
3. Product screenshot or short UI demo in a framed container.
4. Social proof: logo row (5-6 greyscale logos) or one metric.
5. Features: 3 benefit-led blocks, each with a short title, 1-2 sentences, and a UI crop. Alternate left/right on desktop.
6. How it works: 3 steps.
7. Testimonials: 2-3 quotes with name, role, company, photo.
8. Pricing: 2-3 tiers, one marked "Most popular", then FAQ (5-8 questions), then final CTA band and footer.

## 3. Images
- Product screenshot: real-looking UI (build it as a component or a crisp image), `rounded-xl border shadow-lg`, `aspect-[16/10]`, max width `max-w-5xl`. Never a blurry or illegible screenshot.
- Feature visuals: cropped UI parts at `aspect-[4/3]`, same frame style.
- Logos: same height (`h-6 md:h-8`), greyscale, evenly spaced.
- Avoid stock photos of people at laptops and 3D blobs unless the brand calls for it.

## 4. Type and spacing
- h1 `text-4xl md:text-6xl font-semibold tracking-tight`, max 2 lines desktop. Subhead `text-lg md:text-xl text-muted max-w-2xl`.
- Feature titles `text-2xl md:text-3xl`. Small eyebrow labels above section titles (`text-sm font-medium text-accent`).
- Containers `max-w-6xl`; pricing `max-w-5xl`; FAQ `max-w-3xl`.

## 5. Color
- White or very light gray base (or a deep neutral dark theme), one brand accent for buttons, links, and highlights. Subtle tinted section backgrounds (`bg-slate-50`) to separate sections; no rainbow gradients.

## 6. Components
- Pricing cards: plan name, price per month, billing toggle (monthly/yearly), 4-6 feature checks, button; highlighted plan gets the accent border.
- Logo cloud, testimonial cards, FAQ accordion, final CTA band.
- Comparison table for pricing detail (optional, below cards).

## 7. Mobile
- Hero buttons stack full width (`w-full sm:w-auto`). Feature blocks become image-then-text.
- Pricing cards stack, highlighted plan first.
- Header collapses to logo, "Start free" button, menu button.

## 8. Self-check
1. Can you say what the product does from the headline alone?
2. On phone, is the primary button visible without scrolling?
3. Is a product screenshot visible within the first 1.2 screens on desktop?
4. Is social proof (logos, metric, or quote) visible before the features section ends?
5. Are there at most 2 buttons in the hero, with one clearly primary?
6. Do pricing cards show a price and one highlighted plan?
7. Is the screenshot crisp and readable, not a gray placeholder?
8. Is there a final CTA at the bottom of the page?

## Common mistakes
- Clever but vague headline ("The future of work, reimagined").
- Abstract illustration instead of the product UI.
- Twelve feature icons in a grid with one-word labels.
- Full-screen gradient hero that pushes everything below the fold.
- Hiding pricing behind "Contact sales" for a self-serve product.
