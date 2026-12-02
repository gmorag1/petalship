# Community, blog and content site playbook

Goal: readers see fresh content immediately and can read comfortably. The writing is the product, so typography matters more than imagery.

## 1. First screen
- Desktop 1440x900: site name with a one-line description of what it covers, nav (topics, about, subscribe), and the latest or featured post plus at least 2 more post cards visible by y=850.
- No separate hero banner needed. If you use one, it is the featured post itself (image + title + excerpt), max 480px tall.
- Phone 390x844: site name, subscribe or join button, and the featured post title visible without scrolling.
- Community sites: show active threads or recent posts in the first screen, plus "Join" as the primary action.
- Logo: the topic itself (a book, a mountain, a guitar pick). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Header: logo, topic links, search, "Subscribe" / "Join" (primary), sign in.
2. Featured post: large card (image, category, title, excerpt, author, date, read time).
3. Latest posts: grid or list of 6-9 cards.
4. Topics/categories: chips or small tiles.
5. Newsletter signup band (email field + button, one line of what they get and how often).
6. Popular posts or community highlights (top threads, members, upcoming events).
7. Footer: about, topics, RSS, socials.

Article page order: category, title, subtitle, author + date + read time, cover image, body, tags, author bio, related posts, comments.

## 3. Images
- Post card covers: one ratio site-wide, `aspect-[16/9]` or `aspect-[3/2]`, `object-cover`, `rounded-lg`.
- Article cover: `aspect-[2/1]` inside `max-w-4xl`, max 480px tall.
- In-article images: `max-w-3xl`, natural ratio, with a caption below in `text-sm text-muted`.
- Avatars `h-8 w-8` (cards) and `h-12 w-12` (bylines).

## 4. Type and spacing
- Article body: `text-lg leading-8` (18px, ~1.75 line height), `max-w-prose` (about 65 characters). Use Tailwind Typography (`prose prose-lg`) with token colors.
- Serif body text works well for long reads; keep UI (nav, meta) in sans.
- h1 on articles `text-3xl md:text-5xl`, h2 inside articles `text-2xl` with `mt-12 mb-4`.
- Card title `text-lg md:text-xl font-semibold`, excerpt 2 lines (`line-clamp-2`).

## 5. Color
- White or warm paper background, near-black text (`slate-900` / `stone-900`), one accent for links and buttons. Links underlined in body text.
- Optional dark mode with the same tokens. Category colors, if used, are muted and limited to small chips.

## 6. Components
- Post card (image, category chip, title, excerpt, author, date, read time).
- Newsletter form, topic chips, search, pagination or "Load more".
- Table of contents sidebar on long articles (desktop only, sticky).
- Community: thread list rows (title, author, reply count, last activity), reactions, comment box, member badges.

## 7. Mobile
- Single column cards; featured post first.
- Topic chips as a horizontal scroll row.
- Article body `text-[17px]` or `text-lg`, `px-5`, no sidebars.
- Sticky slim header that hides on scroll down and returns on scroll up (optional).

## 8. Self-check
1. On desktop, are at least 3 posts visible within the first 1.2 screens?
2. Is article body text at least 17-18px with about 65 characters per line?
3. Does every post card show title, date, and author or read time?
4. Do all cover images share one ratio?
5. Is the subscribe/join action visible in the first screen on phone?
6. Are body links visibly different (underline or color) from body text?
7. Is the article page free of distracting sidebars on phone?

## Common mistakes
- Full-width body text with 120+ characters per line.
- Light gray body text that fails contrast.
- A giant brand hero that pushes every post below the fold.
- Popups asking to subscribe before the reader has read anything.
- Posts with no dates, which makes the site look abandoned.
