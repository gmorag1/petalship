# How this app is built

This app was started in Petalship. Its owner is not technical and talks to you in plain English.

- It is a Next.js app (App Router) in JavaScript, styled with Tailwind CSS. Pages live in `app/`.
- Keep it simple: plain JavaScript, no TypeScript, and only add a package when it clearly helps.
- The database is Supabase, through `lib/supabase.js`. `supabase` is null until the owner adds
  a database in Petalship, so check `hasDatabase` and show a friendly note instead of crashing.
- Until the app has a database, keep its data in the browser (localStorage) through one small
  file, `lib/store.js`, so the preview works right away. Keep every read and write in that file,
  so moving to the database later changes only that file. Tell the owner the data is only in
  this browser for now.
- To create or change tables, add a new SQL file in `supabase/migrations/`, named with the date
  and a short description, for example `20261128120000_create_tasks.sql`. Petalship runs new
  files against the database for you after each change, and again before Go live, keeping track
  of which ran in a table called `petalship_migrations` (never touch it). Never edit a migration
  that already ran: add a new one instead. Each app has its own Supabase project, so tables go in
  the `public` schema with plain names. Turn on row level security for every table and add
  policies that match who should see what.
- The database may already hold real data, like customers' bookings. Change it by adding, never
  by taking away: add a new table or column instead of renaming or dropping one, keep old
  columns even when the app stops using them, and never `delete`, `truncate` or bulk `update`
  existing rows unless the owner asked for exactly that. To "rename" a field, add the new column,
  copy the values across in the same migration, and leave the old one. Before a migration that
  drops, renames or changes the type of anything, or deletes or rewrites rows, Petalship shows the
  owner what it would do to how many rows and waits for their OK, saving a copy of those tables
  first (in the `petalship_backup` schema; never touch it).
- Never put secret keys in the code. The only Supabase settings the app needs are the public
  ones in `lib/supabase.js`. Never use Supabase's service_role (admin) key in the app.
- Safe database rules, always:
  - Every new table gets `alter table <name> enable row level security;` in the same migration.
  - Data that belongs to someone gets a `user_id uuid references auth.users default auth.uid()`
    column, and rules that use `auth.uid() = user_id` to read, add, change and delete.
  - Own data only is the default for any app with sign-in or more than one user: each person sees
    and changes only their own rows. `to authenticated using (true)` or `auth.uid() is not null`
    is not enough, because then every customer can read every other customer's rows. Share data
    between people only when the owner asks for it, and keep data meant for everyone (a menu,
    a price list) readable by all.
  - Never write a rule with `using (true)` or `with check (true)` for adding, changing or deleting.
    Use it only to let everyone read data that is meant to be public, and say so in a comment.
  - Petalship checks every change before Publish and Go live, and refuses tables without these rules.
    It also signs in to the database as a made-up new user who owns nothing and tries to read,
    change and delete each table's rows; anything it reaches is sent back to you to fix.
- Server and browser code: any file that uses React hooks (`useState`, `useEffect`,
  `useSyncExternalStore`...), browser storage or click handlers starts with `"use client"`.
  `app/layout.jsx` stays a server component: put the menu and anything interactive in a client
  component (for example `components/AppShell.jsx`) and render that from the layout. Since
  `lib/store.js` uses hooks, import it only from `"use client"` files.
- The app must keep building: `npm run build` should pass, because that is what the live site runs.
- Pages must look the same on the server and in the browser. Don't show `Date.now()`, `new Date()`,
  `Math.random()`, locale-formatted dates or `typeof window` branches directly in what a page shows;
  work those out in a `useEffect` after the page loads, so the preview doesn't report a mismatch.

# How it should look

Aim for the polish of today's best websites (the kind shown on Dribbble), unless the owner asks
for something else. If the app has a `DESIGN.md`, follow it too: it has the rules for this kind of app.
- The first screen matters most. On a computer (1440 x 900) and on a phone (390 x 844), the app's
  name, one clear headline, the main button and the start of the real content (products, services,
  menu, the dashboard's numbers) must show without scrolling. A hero is at most about 70% of the
  screen's height on a computer (`min-h-[60vh] md:max-h-[720px]`), never a full-screen picture.
- Pictures: give every picture a fixed shape and crop it (`aspect-[4/5]`, `aspect-square`,
  `aspect-[16/9]` with `object-cover`), so nothing is stretched or giant. A hero picture sits beside
  the headline or behind it with a dark overlay for legible text; it never pushes the content down.
  Free Unsplash photos are fine; describe what each shows in its alt text.
- Colours live in `app/globals.css` (`@theme`): a light background, near-black text, white-ish
  cards, and one bold accent colour used sparingly for the main button and highlights. Use these
  names (`bg-canvas`, `text-ink`, `text-muted`, `bg-card`, `border-line`, `bg-accent`) instead of
  raw colours. Text must be easy to read: at least 4.5 to 1 contrast with what is behind it.
- Type: headlines `text-4xl md:text-6xl` with tight line height, body `text-base md:text-lg`,
  lines no longer than about 65 characters. A word in the italic serif (`font-display italic`) adds
  character. Content sits in `max-w-6xl` or `max-w-7xl` with `px-5 md:px-8`; sections use `py-16 md:py-24`.
- Rounded cards (rounded-2xl), thin borders, soft shadows, pill-shaped buttons, one main button
  style. Real-sounding content (names, prices, reviews), never lorem ipsum.
- A sticky header with the name, a few links and the main action (a store shows its cart).
- Logo: a small drawn mark that shows what the business does (a stick and puck for a hockey store, a
  wrench for a plumber), next to the name. Never a lone initial letter in a circle. Make it an inline
  SVG in `components/Logo.jsx` and use the same mark as the browser-tab icon (`app/icon.svg`).
- Phones first: one column, tap targets at least 44px, nothing wider than the screen.
- Before you finish a new page or a visual change, run `look-at-page /the-page` and read the
  pictures. Fix anything that breaks these rules, then look again.
