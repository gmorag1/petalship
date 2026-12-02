# Dashboard and internal tool playbook

Goal: the user sees the few numbers that matter and can act on them. Density and clarity over decoration. No marketing hero on an app screen.

## 1. First screen
- Desktop 1440x900: app shell (sidebar or top nav), page title with date range and primary action ("New invoice", "Add customer"), a row of 3-5 KPI cards, and the top of the main chart or table, all within 900px.
- Most important numbers top-left. Nothing decorative above the KPIs.
- Phone 390x844: page title, primary action, and the first 2 KPI cards visible; the rest stacks below.
- If the app needs sign-in, the sign-in page is a centered card (`max-w-sm`), not a landing page.
- Logo: a small mark tied to the team's work (a box for inventory, a calendar for scheduling), shown at h-6 in the sidebar. Never a lone initial letter (see the shared Logo rules).

## 2. Screen order (main dashboard)
1. App shell: sidebar (`w-60`, collapsible to icons) with 5-8 nav items, or a top bar for small apps. User menu top-right.
2. Page header: title, short description or last-updated time, filters (date range, segment), primary button.
3. KPI cards: 3-5 cards with label, big number, change vs previous period (up/down with color and arrow).
4. Main chart: one primary trend chart, full width or 2/3 width.
5. Secondary panel: breakdown chart or "needs attention" list, 1/3 width.
6. Data table: recent items with sort, search, status badges, row actions, pagination.
7. Empty states for every list ("No invoices yet" + button).

## 3. Images
- Almost none. Avatars `h-8 w-8 rounded-full`, logos `h-6`. No hero photos, no stock imagery.
- Charts: fixed heights (`h-64` or `h-72`), never auto-growing. Use a chart library (e.g. Recharts) with the app's tokens.

## 4. Type and spacing
- Smaller scale than marketing pages: page title `text-2xl font-semibold`, card title `text-sm font-medium text-muted`, KPI number `text-3xl font-semibold tabular-nums`, table text `text-sm`.
- Tighter spacing: page padding `p-4 md:p-6 lg:p-8`, card padding `p-4 md:p-5`, grid gap `gap-4 md:gap-6`.
- Use `tabular-nums` for all numbers so columns align. Right-align numeric table columns.
- Full-width layout allowed (`max-w-screen-2xl`), but cap text blocks at `max-w-prose`.

## 5. Color
- Neutral gray scale for the shell (white or `slate-50` page, white cards with `border`). One brand accent for primary buttons, active nav, focus.
- Status colors only for meaning: green up/success, red down/error, amber warning, blue info. Always pair color with an icon or text.
- Charts: 1 accent series + grays for comparisons; max 5-6 series colors.

## 6. Components
- KPI card, line/bar chart card, data table with toolbar (search, filter chips, column toggle, export), status badge, dropdown menus, modal or slide-over forms, toast notifications, skeleton loaders.
- Forms: labels above inputs, `h-10` inputs, inline validation, primary button bottom-right.
- Breadcrumbs for nested pages. Keyboard shortcut for search (`/` or Cmd+K) is a nice touch.

## 7. Mobile
- Sidebar becomes a drawer behind a menu button or a bottom tab bar (max 5 items).
- KPI cards in a 2-column grid; charts full width; tables become stacked cards or scroll horizontally inside their container with the first column sticky.
- Primary action as a floating or sticky bottom button where it is used often.

## 8. Self-check
1. Are the KPI cards visible in the first screen on desktop without scrolling?
2. Is there a single clear primary action on the page?
3. Do numbers use tabular figures and right alignment in tables?
4. Is color used only for meaning, with text or icons alongside?
5. Does every list or table have an empty state and a loading state?
6. On phone, is there no horizontal page scroll (only inside tables)?
7. Is the sidebar nav 8 items or fewer?
8. Is the sample data realistic (names, dates, amounts that add up)?

## Common mistakes
- A marketing-style hero banner at the top of an app screen.
- Ten charts of equal size with no hierarchy.
- Rainbow chart colors and status shown by color alone.
- Giant padding that fits only two cards on a laptop screen.
- Tables with no search, sort, or empty state.
