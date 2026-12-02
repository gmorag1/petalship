# Shared design rules (apply to every new app)

Read this file first, then the category file for the app you are building. When a category file and this file disagree, the category file wins.

## 1. First screen
- Check two viewports: desktop 1440x900 and phone 390x844. The rules below apply to both.
- Visible without scrolling: brand name, navigation (or a menu button on phones), a headline that says what this is, and one primary button.
- The visitor must see the start of the real content (products, services, menu, listings, work) in the first screen or the very top of the second one.
- Hero height: never `h-screen` or `min-h-screen`. Cap the hero at about 70-80% of the viewport on desktop (e.g. `min-h-[60vh] max-h-[720px]`, or just let padding set the height).
- Let the next section peek above the fold. A screen that looks "finished" makes people think the page ends there.
- On phones the headline and primary button must sit above roughly y=700px. If a hero image pushes them lower, shrink or drop the image on phones.
- No carousels or auto-rotating sliders in the hero. Use one static image or a grid.

## 2. Layout and spacing
- Use an 8px grid: Tailwind spacing steps 2, 4, 6, 8, 12, 16, 24 (8px to 96px). Avoid odd values like `p-[13px]`.
- Container: `mx-auto max-w-6xl px-4 sm:px-6 lg:px-8` for marketing pages, `max-w-7xl` for grids of products or listings.
- Section padding: `py-16 md:py-24`. Hero: `pt-12 pb-16 md:pt-16 md:pb-24`.
- Gaps inside grids: `gap-4 md:gap-6` (cards), `gap-8 md:gap-12` (feature columns).
- Body text line length: `max-w-prose` (about 65 characters). Never let paragraphs run the full container width.

## 3. Type scale
- One sans font family for UI (e.g. Inter or the system stack). Optionally one display or serif font for headings only. Never more than two families.
- h1: `text-4xl md:text-6xl font-semibold tracking-tight`. Keep it to 2 lines on desktop, 4 on phone.
- h2: `text-3xl md:text-4xl font-semibold tracking-tight`. h3: `text-xl font-semibold`.
- Body: `text-base md:text-lg leading-relaxed`. Small/meta: `text-sm text-muted`. Never below `text-xs` for anything a user must read.
- Sentence case for headings and buttons. No ALL CAPS paragraphs; caps only for short eyebrow labels (`text-xs uppercase tracking-wider`).

## 4. Color tokens
- Neutral base plus one accent. Define tokens once (CSS variables or Tailwind theme): `bg`, `surface`, `border`, `text`, `muted`, `accent`, `accent-foreground`, plus `success`, `warning`, `danger` for states.
- The accent is for primary buttons, links and small highlights only. Not for large backgrounds or body text.
- Text contrast at least 4.5:1 (3:1 for text 24px+ or bold 19px+). Gray text on white: use slate-600 or darker. Text over photos needs a dark overlay or a solid panel behind it.
- Pick a palette that fits the category (see category file). Avoid default "AI purple gradient" unless the brand asks for it.

## 5. Components and consistency
- One primary button style across the whole app (filled accent, `rounded-lg`, `h-11 px-5`). One secondary style (outline or ghost). Never three competing styles.
- One radius scale: pick `rounded-lg` for buttons/inputs and `rounded-xl` or `rounded-2xl` for cards, and keep it everywhere.
- One shadow level for cards (`shadow-sm`) and one for overlays (`shadow-lg`). Prefer borders (`border border-border`) over heavy shadows.
- Icons from one set (e.g. lucide-react), one stroke width, sized 16-20px inline.
- Header: sticky `top-0 z-40` with a solid or blurred background, height 56-72px.
- Footer: contact, key links, small print. Not a second homepage.

## 6. Images
- Always use `next/image` (or `<img>` with `width`, `height`, `loading="lazy"` below the fold). Give every image `alt` text.
- Put images in a box with a fixed aspect ratio (`aspect-[4/5]`, `aspect-square`, `aspect-[16/9]`, `aspect-[3/2]`) and `object-cover`. Never let a raw photo decide the layout height.
- Cap hero and banner images: `max-h-[560px]` desktop, `max-h-[320px]` phone, unless the category file says otherwise.
- All cards in one grid share the same aspect ratio and crop. Mixed ratios in a grid look broken.
- No image wider than its container. No full-bleed photo unless it is the hero and still obeys the height cap.
- Use placeholders that look real (e.g. Unsplash URLs matching the subject, or neutral blocks with a label), never broken links.

## 6b. Logo
- Never use a plain initial in a circle or square (a "B" for Ben, a "G" for Grace) as the logo. It says nothing about the business and looks like a placeholder.
- Make a simple mark that shows what the business is or does: the product, the tool, the dish, the place. Examples: a crossed stick and puck for a hockey store, a wrench or water drop for a plumber, a coffee cup for a cafe, a paw for a dog walker, a house roof for real estate, a leaf for a garden service.
- Draw it as a small inline SVG component (`components/Logo.jsx`), flat, one or two colors from the palette, readable at 24px. No photos, no gradients, no fine detail that disappears when small.
- Pair the mark with the business name in the heading font: mark left, name right, vertically centered. The mark alone is the favicon (`app/icon.svg`).
- The same logo appears in the header, the footer and the browser tab. Never show different versions on different pages.
- If the owner gives their own logo file, use it as is and skip all of this.

## 7. Content
- Real-looking content, never lorem ipsum: plausible product names, prices, times, addresses, names, quotes. Mark it as sample data in code comments so the owner can replace it.
- Headlines say what the thing is and who it is for in plain words. Avoid "Welcome to our website" and "Unlock your potential".
- Every page has exactly one primary action. Repeat it at the end of the page.
- No giant empty areas: if a section has less than 3 items, use a different layout instead of a sparse grid.

## 8. Accessibility and mobile
- Tap targets at least 44x44px (`h-11` buttons, `p-3` icon buttons). 8px minimum space between targets.
- Visible focus styles (`focus-visible:ring-2 ring-accent ring-offset-2`). All interactive things reachable by keyboard.
- Phones: single column, `text-base` minimum for inputs (prevents iOS zoom), no horizontal page scroll. Horizontal scroll is allowed only inside a deliberate row (`overflow-x-auto snap-x`) that shows a partial next card.
- Respect `prefers-reduced-motion`. Animations under 300ms, no scroll-jacking, no parallax on phones.
- Semantic HTML: one `h1` per page, headings in order, `button` for actions, `a` for navigation, labels on every input.

## 9. Generic self-check (answer yes/no from desktop and phone screenshots)
1. On the phone screenshot, are the headline and primary button visible without scrolling?
2. On the desktop screenshot, is the hero shorter than about 80% of the 900px viewport, with the next section peeking in?
3. Does real content (products, services, menu, work, listings) start within the first 1.5 screens on both sizes?
4. Is there exactly one primary button style, and is it the same everywhere?
5. Do all cards in each grid share the same image ratio and height?
6. Is all body text dark enough to read easily (no light gray on white, no text on busy photos)?
7. Are paragraphs narrow (about 65 characters per line) on desktop?
8. Is all content realistic, with no lorem ipsum, "Product 1", or broken images?
9. Is there no horizontal page scroll on the phone screenshot?
10. Does the page use at most two fonts, one accent color, and one radius style?
11. Is the logo a small mark that shows what the business does (not a lone initial letter), next to the name, and is the same mark the browser-tab icon?
If any answer is no, fix it before showing the draft.
