# Event and conference playbook

Goal: in one glance the visitor knows what the event is, when, where, and how to get a ticket. Date, place, and "Register" beat everything else.

## 1. First screen
- Desktop 1440x900: event name, one-line pitch (who it is for, what they get), date and city/venue (or "Online") as live text, primary button "Get tickets" / "Register", secondary "See the agenda", and any deadline ("Early bird ends March 1").
- Hero max 640px. Bold typographic heroes work well here; a venue or crowd photo with a dark overlay is fine.
- Phone 390x844: name, date, location, and the register button visible without scrolling.
- Date, location, and register button stay in the header on every page.
- Logo: the event's theme (a ticket, a microphone, a running shoe). Never a lone initial letter (see the shared Logo rules).

## 2. Home page section order
1. Sticky header: logo, Agenda, Speakers, Venue, Sponsors, FAQ, "Get tickets" (primary).
2. Hero: name, pitch, date + location, buttons, deadline note. Optional countdown.
3. Why attend: 3-4 reasons or key numbers (attendees, sessions, speakers).
4. Featured speakers: 4-8 headshots with name, title, company.
5. Agenda preview: day tabs, time, session title, speaker, room/track; link to full agenda.
6. Tickets: 2-4 ticket types with price, what is included, deadline, button.
7. Venue and travel: address, map, hotels, getting there.
8. Sponsors (logo tiers), FAQ, final register CTA, footer with contact.

## 3. Images
- Speaker headshots: all `aspect-square`, same crop at the face, `rounded-full` or `rounded-xl`, greyscale or consistent color treatment.
- Hero: `aspect-[16/9]` max 640px desktop, `aspect-[4/3]` max 280px phone, or no photo at all.
- Sponsor logos: same height per tier (`h-10` top tier, `h-6` others), greyscale.
- Venue photo `aspect-[3/2]`.

## 4. Type and spacing
- Big, confident h1 `text-5xl md:text-7xl font-bold tracking-tight` is fine for event names up to 3 words; otherwise `text-4xl md:text-6xl`.
- Date/location line `text-lg md:text-xl font-medium`.
- Agenda rows: time `text-sm font-medium tabular-nums w-24`, title `text-base font-semibold`, speaker `text-sm text-muted`.
- Container `max-w-6xl`, sections `py-16 md:py-24`.

## 5. Color
- Events can be bolder: a strong brand color or dark background is fine, but keep one accent for the register button so it stands out everywhere. Check contrast on colored backgrounds.

## 6. Components
- Date/location badge, countdown (optional, never the only date display), speaker card (opens a bio modal), agenda with day tabs and track filter chips, ticket cards with included items, sponsor tiers, FAQ accordion, "Add to calendar" button.

## 7. Mobile
- Sticky bottom "Get tickets" bar with price "from $X".
- Speakers in a 2-column grid; agenda as stacked rows with time on top.
- Day tabs scroll horizontally if more than 3 days.

## 8. Self-check
1. Are the date and location visible in the first screen on both sizes?
2. On phone, is the register button visible without scrolling?
3. Do all speaker photos share one ratio and crop?
4. Does the agenda show times, titles, and speakers?
5. Are ticket prices and what each includes visible on the home page?
6. Is the date written as text (not only inside an image or countdown)?
7. Is the register button the same accent style everywhere?

## Common mistakes
- Date and location only inside a hero image.
- A countdown timer with no plain date.
- Speaker photos with mixed crops and backgrounds.
- Ticket prices hidden until checkout.
- Agenda as a PDF.
