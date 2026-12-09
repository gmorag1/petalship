// The "other people's data" test. Generated apps most often go wrong here: a rule like "anyone
// signed in can read bookings" keeps strangers out, so it looks safe, but any customer who signs
// up can then read or change every other customer's rows.
//
// Petalship asks the app's real database, as two made-up people who own nothing:
//   - a visitor who isn't signed in, and
//   - a person who has just signed up (a fresh, random user id that no row belongs to).
// For each table it tries to read rows, change them and delete them. Since that person owns
// nothing, every row they reach belongs to someone else.
//
// Nothing is kept. Each change is tried inside its own undo point (a plpgsql block that always
// ends in an error), so Postgres undoes it straight away, triggers and all. Only the counts leave
// the block, in a setting the last line reads and clears. If the database has an add-on that can reach
// the internet straight from the database (http or dblink), the change and delete tries are
// skipped, because a trigger could send something out before the undo.
import crypto from 'node:crypto';

export const MARK = 'petalship_people_check:';
const OWNER = /^(user_?id|owner(_?id)?|profile_?id|created_?by|author(_?id)?|customer_?id|member_?id|account_?id|uid)$/i;
const PERSONAL = /\b(e?mail|phone|mobile|address|street|postcode|zip|birth|dob|password|ssn|passport|card|iban|salary|note|notes|message|ip_address|full name|first name|last name)\b/i;
const EMAILISH = '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}';
// Only column names that can say whose a row is or hold personal details are sent back.
const COLS = '(mail|phone|mobile|address|street|postcode|zip|birth|dob|password|ssn|passport|card|iban|salary|note|message|ip_address|name|user_?id|owner|profile_?id|created_?by|author|customer_?id|member_?id|account_?id|^uid$)';
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

// One DO block that does the whole test, then a line that reads its result. id is the made-up user.
export function peopleCheckSql(id = crypto.randomUUID()) {
  const claims = JSON.stringify({ sub: id, role: 'authenticated', aud: 'authenticated' });
  return `do $people$
declare
  t record;
  who text;
  out jsonb := '[]'::jsonb;
  tables jsonb := '[]'::jsonb;
  total int; readable int; emails boolean; changed int; deleted int; col text; why text;
  writes boolean := not exists (select 1 from pg_extension where extname in ('http', 'dblink'));
begin
  for t in
    select c.oid, n.nspname as schema, c.relname as name, c.relrowsecurity as rls,
      array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         and a.attname ~* ${lit(COLS)} order by a.attnum limit 20) as cols,
      (select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and a.attidentity <> 'a' order by a.attnum limit 1) as setcol
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname not like 'petalship\\_%'
    order by c.relname limit 40
  loop
    execute format('select count(*) from (select 1 from %I.%I limit 1000) x', t.schema, t.name) into total;
    tables := tables || jsonb_build_object('table', t.name, 'rows', total, 'rls', t.rls, 'columns', to_jsonb(t.cols), 'setcol', t.setcol);
  end loop;
  foreach who in array array['anon', 'authenticated'] loop
    perform set_config('role', who, true);
    perform set_config('request.jwt.claims', case when who = 'anon' then '{"role":"anon"}' else ${lit(claims)} end, true);
    perform set_config('request.jwt.claim.sub', case when who = 'anon' then '' else ${lit(id)} end, true);
    perform set_config('request.jwt.claim.role', who, true);
    for t in select * from jsonb_to_recordset(tables) as x("table" text, "rows" int, setcol text) loop
      readable := 0; emails := false; changed := 0; deleted := 0; why := null;
      if t.rows = 0 then continue; end if;
      begin
        execute format('select count(*) from (select 1 from public.%I limit 1000) x', t.table) into readable;
        execute format('select coalesce(bool_or(row_to_json(x)::text ~ %L), false) from (select * from public.%I limit 50) x', ${lit(EMAILISH)}, t.table) into emails;
      exception when others then readable := 0;
      end;
      if writes and t.setcol is not null then
        begin
          execute format('update public.%I set %I = %I', t.table, t.setcol, t.setcol);
          get diagnostics changed = row_count;
          raise exception using errcode = 'P5001', message = 'undo';
        exception when sqlstate 'P5001' then null;
          when insufficient_privilege then changed := 0;
          when others then changed := 0; why := sqlerrm;
        end;
        begin
          execute format('delete from public.%I', t.table);
          get diagnostics deleted = row_count;
          raise exception using errcode = 'P5001', message = 'undo';
        exception when sqlstate 'P5001' then null;
          when foreign_key_violation then deleted := -1;
          when insufficient_privilege then deleted := 0;
          when others then deleted := 0;
        end;
      end if;
      if readable > 0 or changed > 0 or deleted <> 0 then
        out := out || jsonb_build_object('who', who, 'table', t.table, 'read', readable, 'emails', emails, 'changed', changed, 'deleted', deleted);
      end if;
    end loop;
  end loop;
  perform set_config('role', 'none', true);
  perform set_config('petalship.people', ${lit(MARK)} || jsonb_build_object('tables', tables, 'reached', out, 'writes', writes)::text, false);
end
$people$;
select current_setting('petalship.people', true) as result, set_config('petalship.people', '', false) as cleared;`;
}

// Pulls the result out of what the database sent back. Returns null if it isn't there.
export function readResult(answer) {
  const row = Array.isArray(answer) ? answer[0] : null;
  const text = String((row && row.result) || (answer && (answer.detail || answer.message)) || '');
  const at = text.indexOf(MARK);
  if (at < 0) return null;
  const rest = text.slice(at + MARK.length);
  const end = rest.lastIndexOf('}');
  try { return JSON.parse(rest.slice(0, end + 1)); } catch { return null; }
}

const many = (n) => (n >= 1000 ? '1,000 or more' : n.toLocaleString('en-US'));
const rowsWord = (n) => `${many(n)} row${n === 1 ? '' : 's'}`;

// Turns the result into findings for the security check, one per table: what a person who owns
// nothing could do there. skipRead: tables the stranger test already reported as readable.
const joinWords = (w) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`);
export function peopleFindings(result, { skipRead = new Set() } = {}) {
  const findings = [];
  if (!result) return { findings, empty: [] };
  const info = new Map((result.tables || []).map((t) => [t.table, t]));
  const done = new Set();
  const reached = result.reached || [];
  // The stranger first; a table already reported for strangers isn't repeated for signed-in people.
  for (const who of ['anon', 'authenticated']) {
    for (const r of reached.filter((x) => x.who === who)) {
      if (done.has(r.table)) continue;
      const t = info.get(r.table) || { columns: [], rows: 0, rls: true };
      const personal = (t.columns || []).filter((c) => PERSONAL.test(c.replace(/_/g, ' ')));
      const owned = (t.columns || []).some((c) => OWNER.test(c));
      const readBad = r.read > 0 && (personal.length || r.emails || owned) && !(who === 'anon' && skipRead.has(r.table));
      const verbs = [readBad && 'read', r.changed > 0 && 'change', r.deleted !== 0 && 'delete'].filter(Boolean);
      if (!verbs.length) continue;
      done.add(r.table);
      const n = Math.max(r.read || 0, r.changed || 0, r.deleted || 0);
      const details = readBad ? (personal.length ? `, including ${personal.slice(0, 3).join(', ')}` : r.emails ? ', including email addresses' : '') : '';
      const person = who === 'anon' ? 'Anyone, even without signing in,' : 'Any signed-in person';
      const tester = who === 'anon' ? 'a visitor who isn\'t signed in' : 'a new user who owns nothing';
      const noRls = t.rls === false;
      findings.push({
        level: 'fix', area: 'people', file: `database: ${r.table}`, table: r.table, who, verbs,
        title: `${person} can ${joinWords(verbs)} other people's rows in "${r.table}"${details}`,
        why: `Petalship tried it as ${tester}, and the database let them ${joinWords(verbs)} ${n < 0 || n === 0 ? 'rows' : rowsWord(n)} that belong${n === 1 ? "s" : ""} to other people.${verbs.some((v) => v !== 'read') ? ' Nothing was kept: each try was undone straight away.' : ''}`,
        fix: noRls
          ? `Turn on row level security for "${r.table}" and add rules so each signed-in person can read, add, change and delete only their own rows (auth.uid() = the table's owner column, adding a user_id column with default auth.uid() if it has none). Keep anything meant to be public readable by everyone.`
          : `Change the rules on "${r.table}" so each signed-in person can ${joinWords(verbs)} only their own rows (auth.uid() = the table's owner column, adding a user_id column with default auth.uid() if it has none). Keep anything meant to be public readable by everyone, and let the app's owner see the rest if the app has an owner view.`,
      });
    }
  }
  const empty = (result.tables || []).filter((t) => !t.rows).map((t) => t.table);
  return { findings, empty };
}

// Runs the test with query(sql), which sends SQL to the app's database. Returns
// { findings, skipped } and never throws: if the test can't run, skipped says why.
export async function peopleCheck(query, { skipRead } = {}) {
  let result = null;
  try {
    result = readResult(await query(peopleCheckSql()));
  } catch {
    return { findings: [], skipped: 'Petalship couldn\'t reach the app\'s database just now, so this part waits for next time.' };
  }
  if (!result) return { findings: [], skipped: 'The database didn\'t answer the test the expected way, so this part waits for next time.' };
  const { findings, empty } = peopleFindings(result, { skipRead });
  const notes = [];
  if (!(result.tables || []).length) notes.push('The database has no tables yet.');
  else if (empty.length === result.tables.length) notes.push('Every table is still empty, so there was nothing to try. The rules were read instead.');
  else if (empty.length) notes.push(`${empty.length === 1 ? 'One table is' : `${empty.length} tables are`} still empty (${empty.slice(0, 4).join(', ')}), so ${empty.length === 1 ? 'its rules were' : 'their rules were'} read instead.`);
  if (!result.writes) notes.push('Changing and deleting weren\'t tried, because the database has an add-on that can reach the internet.');
  return { findings, skipped: notes.length && !result.reached?.length && empty.length === result.tables.length ? notes.join(' ') : '', notes };
}
