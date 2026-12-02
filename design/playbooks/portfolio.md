# Portfolio and personal site playbook

Goal: a busy reviewer (client, recruiter, hiring manager) sees who you are, what you do, and your best work within one screen, and can open a project in one click.

## 1. First screen
- Desktop 1440x900: name, a one-sentence positioning line ("Product designer focused on fintech onboarding"), a short availability or location line, primary button ("Get in touch" or "View work"), and the top row of project thumbnails visible by y=800.
- The intro is text, not a giant photo. Keep it to `py-16 md:py-24` and about 3 lines. A small portrait (80-120px) beside or above the name is fine.
- Phone 390x844: name, positioning line, contact button, and the top of the first project card visible without scrolling.
- Work is the content. Do not put an About essay before the projects.
- Logo: a mark from the craft (a pen nib, a camera aperture, a pair of brackets) beside the person's name; a monogram is fine only when it is properly drawn, never a letter in a circle. Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Header: name/logo left, Work, About, Contact (or resume link) right.
2. Intro: name, one-line positioning, 1-2 sentence summary, contact button, social links.
3. Selected work: 4-6 project cards, newest and most relevant first.
4. Short about: 3-4 sentences, portrait, skills or tools list.
5. Experience or clients: logo row or a compact timeline (role, company, years).
6. Testimonials (optional, 2-3).
7. Contact: email link, short form, or booking link; footer with socials.

## 3. Images
- Project thumbnails: one ratio for all, `aspect-[4/3]` or `aspect-[16/10]`, `object-cover`, `rounded-xl`, same background treatment (e.g. device mockups on matching neutral backgrounds).
- Case study pages: full-width images inside `max-w-5xl`, each capped at about 720px tall; text blocks in `max-w-prose` between them.
- Portrait: `aspect-square rounded-full` or `rounded-2xl`, 80-160px. Never a full-screen selfie hero.

## 4. Type and spacing
- Type can carry the brand here: a strong h1 `text-4xl md:text-6xl font-semibold tracking-tight`, or a tasteful serif display.
- Project card title `text-lg font-semibold`, meta line (client, role, year) `text-sm text-muted`.
- Grid: `grid-cols-1 md:grid-cols-2 gap-6 md:gap-8` in `max-w-6xl`. Two big columns beat four tiny ones.

## 5. Color
- Mostly neutral (white/near-black or a single soft tint), letting the work supply color. One accent for links and the contact button.
- Dark mode is a valid default for creative portfolios; keep `muted` text at 4.5:1.

## 6. Components
- Project card: thumbnail, title, one-line outcome, tags for role and medium (chips), whole card clickable.
- Case study template: summary block (problem, role, timeline, team, outcome) at the top, then problem, process, solution, results, lessons.
- Contact: `mailto:` button with copy-to-clipboard, or a 3-field form.
- Resume/CV link as a secondary button.

## 7. Mobile
- Single column project list, thumbnails full container width at the same ratio.
- Menu collapses to a button; keep "Contact" visible in the header.
- No hover-only information: titles and tags always visible, not revealed on hover.

## 8. Self-check
1. On desktop, is at least one project thumbnail visible in the first screen?
2. On phone, is the name, positioning line, and contact button visible without scrolling?
3. Does each project card say the role and the medium or outcome?
4. Do all thumbnails share one ratio and style?
5. Is any project reachable in one click from the home page?
6. Is the about text 4 sentences or fewer on the home page?
7. Is contact reachable from every page?

## Common mistakes
- A full-viewport name or animated intro the visitor must scroll past before any work.
- Auto-scrolling carousels or cursor effects that make browsing harder.
- Project titles that only show on hover (invisible on phones).
- Ten mediocre projects instead of four strong ones.
- Typos; reviewers read them as carelessness.
