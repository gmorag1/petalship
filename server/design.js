// Design playbooks: for each common kind of app (an online store, a booking site, a restaurant...),
// the layout, first screen, pictures, type and mobile rules that the best-designed sites of that
// kind share, written in our own words (design/playbooks). A new app gets the one that fits its
// idea as DESIGN.md, and Claude checks its first draft against it.
import fs from 'node:fs';
import path from 'node:path';

// The words that point to each kind of app, strongest first. The first kind with a match wins.
export const KINDS = [
  ['online-store', /\b(shop|store|e-?commerce|sell|selling|merch|products?|cart|checkout|boutique|etsy|catalog(ue)?)\b/i],
  ['restaurant', /\b(restaurant|caf[eé]|coffee|bakery|bar|pub|bistro|pizzeria|menu|food truck|diner|brunch)\b/i],
  ['local-services', /\b(book(ing)?s?|appointments?|plumb(er|ing)|salon|barber|clean(er|ing)|repair|electrician|handyman|tutor(ing)?|clinic|dentist|spa|massage|trainer|studio|lessons?|services?)\b/i],
  ['event', /\b(event|conference|festival|meetup|wedding|summit|concert|tickets?|rsvp)\b/i],
  ['listings', /\b(real estate|rentals?|listings?|apartments?|propert(y|ies)|homes? for sale|marketplace|directory)\b/i],
  ['dashboard', /\b(dashboard|tracker|tracking|admin|internal tool|crm|inventory|analytics|budget|habit|to-?do|tasks?|planner|kanban)\b/i],
  ['saas-landing', /\b(saas|startup|app landing|landing page|waitlist|product launch|software|platform|api)\b/i],
  ['nonprofit', /\b(nonprofit|non-profit|charity|donat(e|ion)s?|cause|volunteer|fundrais(e|ing)|community group)\b/i],
  ['community-blog', /\b(blog|newsletter|magazine|articles?|recipes?|community|forum|club|podcast|journal)\b/i],
  ['portfolio', /\b(portfolio|personal site|resume|cv|photograph(er|y)|artist|designer|freelanc(e|er)|my work)\b/i],
];

export function pickPlaybook(text) {
  const t = String(text || '');
  for (const [kind, words] of KINDS) if (words.test(t)) return kind;
  return null;
}

export const playbookDir = (root) => path.join(root, 'design', 'playbooks');

// DESIGN.md for an app: the rules every app follows, then the playbook for its kind (if any).
export function designDoc(root, kind) {
  const dir = playbookDir(root);
  const read = (name) => { try { return fs.readFileSync(path.join(dir, `${name}.md`), 'utf8').trim(); } catch { return ''; } };
  const shared = read('_shared');
  const own = kind ? read(kind) : '';
  if (!shared && !own) return '';
  return [
    '# How this app should look',
    '',
    'Petalship picked these design rules for this app. Follow them for every page, then check your work:',
    'run `look-at-page /the-page` and read the pictures (computer and phone), and fix anything that fails the self-check.',
    'The owner can always ask for something different; their words win over these rules.',
    '',
    shared,
    own ? `\n${own}` : '',
  ].join('\n').trim() + '\n';
}

export function writeDesign(root, dest, kind) {
  const doc = designDoc(root, kind);
  if (doc) fs.writeFileSync(path.join(dest, 'DESIGN.md'), doc);
  return Boolean(doc);
}
