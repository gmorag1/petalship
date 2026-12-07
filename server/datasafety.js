// Keeps the data in an app's database safe when Claude changes how the database is laid out.
//
// Spots database changes that can lose or reshape data the app already holds, so Petalship can
// stop and ask first. It reads the SQL the way a careful person would: comments, quoted text and
// function bodies are ignored, and a table made in the same file is new, so nothing in it is at risk.
const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;
const unquote = (s) => (s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s.toLowerCase());
const splitName = (q) => {
  const parts = q.match(new RegExp(IDENT, 'g')).map(unquote);
  return parts.length > 1 ? { schema: parts[0], table: parts[1] } : { schema: 'public', table: parts[0] };
};
// Splits on commas that are not inside brackets.
const splitTop = (s) => {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
// Takes out comments, quoted text and function bodies. A do $$ ... $$ block runs right away, so
// its body is kept and read like the rest.
function plainSql(sql) {
  let out = '';
  let i = 0;
  const s = String(sql);
  while (i < s.length) {
    if (s.startsWith('--', i)) { const n = s.indexOf('\n', i); i = n < 0 ? s.length : n; continue; }
    if (s.startsWith('/*', i)) { const n = s.indexOf('*/', i + 2); i = n < 0 ? s.length : n + 2; out += ' '; continue; }
    if (s[i] === "'") {
      let j = i + 1;
      while (j < s.length && !(s[j] === "'" && s[j + 1] !== "'")) j += s[j] === "'" ? 2 : 1;
      out += "''";
      i = j + 1;
      continue;
    }
    const dollar = s.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
    if (dollar) {
      const tag = dollar[0];
      const end = s.indexOf(tag, i + tag.length);
      const body = s.slice(i + tag.length, end < 0 ? s.length : end);
      const runsNow = /\bdo\s*$/i.test(out);
      out += runsNow ? `; ${plainSql(body)} ;` : "''";
      i = end < 0 ? s.length : end + tag.length;
      continue;
    }
    out += s[i];
    i += 1;
  }
  return out;
}

export function riskyChanges(sql) {
  const statements = plainSql(sql).split(';').map((x) => x.replace(/\s+/g, ' ').trim().replace(/^(?:begin|else|then|loop)\s+/i, '')).filter(Boolean);
  const made = new Set();
  const added = new Map(); // table -> columns this file adds
  const key = (n) => `${n.schema}.${n.table}`;
  const re = (s) => new RegExp(s, 'i');
  for (const st of statements) {
    const c = st.match(re(String.raw`^create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QNAME})`));
    if (c) made.add(key(splitName(c[1])));
    const a = st.match(re(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QNAME})\s+(.*)$`));
    if (a) {
      const k = key(splitName(a[1]));
      for (const action of splitTop(a[2])) {
        const col = action.match(re(String.raw`^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(${IDENT})`));
        if (col && !/^(constraint|primary|unique|foreign|check|exclude)$/i.test(col[1])) {
          if (!added.has(k)) added.set(k, new Set());
          added.get(k).add(unquote(col[1]));
        }
      }
    }
  }
  const changes = [];
  const push = (kind, name, extra = {}) => {
    if (made.has(key(name)) || /^petalship_/.test(name.table) || name.schema === 'petalship_backup') return;
    changes.push({ kind, schema: name.schema, table: name.table, ...extra });
  };
  for (const st of statements) {
    let m = st.match(re(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?(.+?)(?:\s+(?:cascade|restrict))?$`));
    if (m) { for (const n of m[1].match(new RegExp(QNAME, 'g')) || []) push('drop_table', splitName(n)); continue; }
    m = st.match(re(String.raw`^drop\s+schema\s+(?:if\s+exists\s+)?(.+?)(?:\s+(?:cascade|restrict))?$`));
    if (m) {
      for (const n of m[1].match(new RegExp(IDENT, 'g')) || []) {
        const schema = unquote(n);
        if (schema !== 'petalship_backup') changes.push({ kind: 'drop_schema', schema, table: null });
      }
      continue;
    }
    m = st.match(re(String.raw`^truncate\s+(?:table\s+)?(?:only\s+)?(.+?)(?:\s+(?:restart|continue)\s+identity)?(?:\s+(cascade|restrict))?$`));
    if (m) { for (const n of m[1].match(new RegExp(QNAME, 'g')) || []) push('truncate', splitName(n), { cascade: /cascade/i.test(m[2] || '') }); continue; }
    m = st.match(re(String.raw`^delete\s+from\s+(?:only\s+)?(${QNAME})(.*)$`));
    if (m) { push('delete', splitName(m[1]), { where: /\bwhere\b/i.test(m[2]) }); continue; }
    m = st.match(re(String.raw`^update\s+(?:only\s+)?(${QNAME})(?:\s+(?:as\s+)?(?!set\b)${IDENT})?\s+set\s+(.*)$`));
    if (m) {
      const name = splitName(m[1]);
      const setPart = m[2].split(/\s+(?:where|from|returning)\s+/i)[0];
      const cols = splitTop(setPart).map((x) => (x.match(re(String.raw`^\(?\s*(${IDENT})`)) || [])[1]).filter(Boolean).map(unquote);
      const fresh = added.get(key(name)) || new Set();
      const old = cols.filter((x) => !fresh.has(x));
      if (old.length) push('update', name, { columns: old, where: /\swhere\s/i.test(` ${m[2]} `) });
      continue;
    }
    m = st.match(re(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QNAME})\s+(.*)$`));
    if (m) {
      const name = splitName(m[1]);
      for (const action of splitTop(m[2])) {
        let x = action.match(re(String.raw`^rename\s+to\s+(${IDENT})`));
        if (x) { push('rename_table', name, { to: unquote(x[1]) }); continue; }
        x = action.match(re(String.raw`^set\s+schema\s+(${IDENT})`));
        if (x) { push('rename_table', name, { to: `${unquote(x[1])}.${name.table}` }); continue; }
        x = action.match(re(String.raw`^rename\s+(?!constraint\b)(?:column\s+)?(${IDENT})\s+to\s+(${IDENT})`));
        if (x) { push('rename_column', name, { column: unquote(x[1]), to: unquote(x[2]) }); continue; }
        x = action.match(re(String.raw`^drop\s+(?!constraint\b)(?:column\s+)?(?:if\s+exists\s+)?(${IDENT})`));
        if (x) {
          const col = unquote(x[1]);
          if (!(added.get(key(name)) || new Set()).has(col)) push('drop_column', name, { column: col });
          continue;
        }
        x = action.match(re(String.raw`^alter\s+(?:column\s+)?(${IDENT})\s+(?:set\s+data\s+)?type\b`));
        if (x) {
          const col = unquote(x[1]);
          if (!(added.get(key(name)) || new Set()).has(col)) push('change_type', name, { column: col });
        }
      }
    }
  }
  return changes;
}

const rowsWord = (n) => `${Number(n).toLocaleString('en-US')} ${n === 1 ? 'row' : 'rows'}`;
const tableName = (c) => (c.schema === 'public' ? c.table : `${c.schema}.${c.table}`);
// One change in plain words, with how many rows it reaches, e.g. 'deletes the "phone" field
// from all 50 rows in bookings'.
export function describeChange(c, rows) {
  const t = tableName(c);
  const all = rows === 1 ? 'the 1 row' : `all ${rowsWord(rows)}`;
  switch (c.kind) {
    case 'drop_table': return `deletes the ${t} table and the ${rowsWord(rows)} in it`;
    case 'drop_schema': return `deletes the ${c.schema} schema and the ${rowsWord(rows)} in its tables`;
    case 'drop_column': return `deletes the "${c.column}" field from ${all} in ${t}`;
    case 'rename_column': return `renames the "${c.column}" field in ${t} to "${c.to}" (${rowsWord(rows)})`;
    case 'rename_table': return `renames the ${t} table to ${c.to} (${rowsWord(rows)})`;
    case 'change_type': return `switches the "${c.column}" field in ${t} to a different kind of value (${rowsWord(rows)})`;
    case 'truncate': return `empties ${t} (${all})${c.cascade ? ', and the tables that point to it' : ''}`;
    case 'delete': return c.where ? `deletes some rows from ${t}, which has ${rowsWord(rows)}` : `deletes ${all} in ${t}`;
    case 'update': {
      const fields = `${c.columns.map((x) => `"${x}"`).join(', ')} ${c.columns.length === 1 ? 'field' : 'fields'}`;
      return c.where ? `changes the ${fields} on some rows in ${t}, which has ${rowsWord(rows)}` : `changes the ${fields} on ${all} in ${t}`;
    }
    default: return `changes ${t} (${rowsWord(rows)})`;
  }
}

// Copies of tables, kept in the app's own database before a change that could lose data. They
// live in their own schema (petalship_backup), which the app's web address does not show, with
// row level security on, so only you (through Petalship or Supabase) can see them.
export const KEEP_COPIES = 3;
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const text = (s) => `'${String(s).replace(/'/g, "''")}'`;
const qualified = (t) => `${ident(t.schema)}.${ident(t.table)}`;

// How many rows each table holds now. Tables that do not exist are left out.
export function rowCountSql(changes) {
  const pairs = changes.filter((c) => c.table).map((c) => `(${text(c.schema)}, ${text(c.table)})`);
  const schemas = changes.filter((c) => !c.table).map((c) => text(c.schema));
  const where = [
    pairs.length ? `(table_schema, table_name) in (values ${[...new Set(pairs)].join(', ')})` : null,
    schemas.length ? `table_schema in (${[...new Set(schemas)].join(', ')})` : null,
  ].filter(Boolean).join(' or ');
  return `select table_schema as schema, table_name as "table", (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint as rows from information_schema.tables where table_type = 'BASE TABLE' and (${where || 'false'})`;
}

// The table's own make-up (fields, defaults, keys, security rules), so a deleted table can be
// made again exactly as it was.
const DEFINITION_FN = `create or replace function petalship_backup.table_definition(rel regclass) returns text language sql stable as $fn$
select format('create table %s (%s);', rel::text, (
  select string_agg(format('%I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
    case when a.attidentity = 'a' then ' generated always as identity'
         when a.attidentity = 'd' then ' generated by default as identity'
         when a.attgenerated = 's' then ' generated always as (' || pg_get_expr(d.adbin, d.adrelid) || ') stored'
         when d.adbin is not null and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval[(]' then ' generated by default as identity'
         when d.adbin is not null then ' default ' || pg_get_expr(d.adbin, d.adrelid)
         else '' end,
    case when a.attnotnull then ' not null' else '' end), ', ' order by a.attnum)
  from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = rel and a.attnum > 0 and not a.attisdropped))
|| coalesce((select string_agg(format(' alter table %s add %s;', rel::text, pg_get_constraintdef(oid)), '' order by contype = 'f', conname)
   from pg_constraint where conrelid = rel and contype in ('p', 'u', 'c', 'f', 'x')), '')
|| case when (select relrowsecurity from pg_class where oid = rel) then format(' alter table %s enable row level security;', rel::text) else '' end
|| coalesce((select string_agg(format(' create policy %I on %s as %s for %s to %s%s%s;', p.polname, rel::text,
     case when p.polpermissive then 'permissive' else 'restrictive' end,
     case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end,
     coalesce((select string_agg(quote_ident(r.rolname), ', ') from pg_roles r where r.oid = any (p.polroles)), 'public'),
     coalesce(' using (' || pg_get_expr(p.polqual, p.polrelid) || ')', ''),
     coalesce(' with check (' || pg_get_expr(p.polwithcheck, p.polrelid) || ')', '')), '')
   from pg_policy p where p.polrelid = rel), '')
$fn$;`;

export function backupSql({ tables, file, stamp }) {
  const lines = [
    'create schema if not exists petalship_backup;',
    'revoke all on schema petalship_backup from public;',
    'create table if not exists petalship_backup.saved (id bigint generated always as identity primary key, source_schema text not null, source_table text not null, backup_table text not null, file text, row_count bigint, definition text, made_at timestamptz not null default now());',
    'alter table petalship_backup.saved enable row level security;',
    DEFINITION_FN,
  ];
  const names = [];
  for (const [i, t] of tables.entries()) {
    const name = `${t.table.slice(0, 30)}__${stamp}${tables.length > 1 ? `_${i + 1}` : ''}`;
    names.push(name);
    lines.push(
      `create table petalship_backup.${ident(name)} as table ${qualified(t)};`,
      `alter table petalship_backup.${ident(name)} enable row level security;`,
      `insert into petalship_backup.saved (source_schema, source_table, backup_table, file, row_count, definition) select ${text(t.schema)}, ${text(t.table)}, ${text(name)}, ${text(file)}, (select count(*) from petalship_backup.${ident(name)}), petalship_backup.table_definition(${text(qualified(t))}::regclass);`,
    );
  }
  // Keeps the newest few copies of each table and clears out older ones.
  lines.push(`do $prune$ declare b record; begin for b in select id, backup_table from (select id, backup_table, row_number() over (partition by source_schema, source_table order by id desc) as n from petalship_backup.saved) x where n > ${KEEP_COPIES} loop execute format('drop table if exists petalship_backup.%I', b.backup_table); delete from petalship_backup.saved where id = b.id; end loop; end $prune$;`);
  lines.push(`select id, source_schema as schema, source_table as "table", row_count as rows, made_at as at from petalship_backup.saved where backup_table in (${names.map(text).join(', ')}) order by id;`);
  return lines.join('\n');
}

export const listBackupsSql = "select id, source_schema as schema, source_table as \"table\", row_count as rows, made_at as at, file from petalship_backup.saved order by id desc limit 20";

// Puts a saved copy back. If the table is gone it is made again as it was. If it is there, any
// fields that were deleted come back, and each saved row is put back as it was, matched by its
// key. Rows added since the copy was made stay. All of it happens together or not at all.
export function restoreSql(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) throw new Error('That copy is not one Petalship knows.');
  return `do $restore$
declare
  r record; target text; src text; col record; cols text; sel text; keycols text; sets text; missing bigint; colnames name[]; keyarr name[];
begin
  select * into r from petalship_backup.saved where id = ${n};
  if not found then raise exception 'That saved copy is no longer there.'; end if;
  target := format('%I.%I', r.source_schema, r.source_table);
  src := format('petalship_backup.%I', r.backup_table);
  if to_regclass(src) is null then raise exception 'That saved copy is no longer there.'; end if;
  if to_regclass(target) is null then
    execute r.definition;
  end if;
  for col in select a.attname, format_type(a.atttypid, a.atttypmod) as typ from pg_attribute a
      where a.attrelid = src::regclass and a.attnum > 0 and not a.attisdropped
        and not exists (select 1 from pg_attribute b where b.attrelid = target::regclass and b.attname = a.attname and not b.attisdropped) loop
    execute format('alter table %s add column %I %s', target, col.attname, col.typ);
  end loop;
  select array_agg(a.attname order by a.attnum),
         string_agg(format('%I', a.attname), ', ' order by a.attnum),
         string_agg(format('%I::%s', a.attname, format_type(t.atttypid, t.atttypmod)), ', ' order by a.attnum)
    into colnames, cols, sel
    from pg_attribute a join pg_attribute t on t.attrelid = target::regclass and t.attname = a.attname and not t.attisdropped and t.attgenerated = ''
    where a.attrelid = src::regclass and a.attnum > 0 and not a.attisdropped;
  select array_agg(a.attname order by array_position(c.conkey, a.attnum)) into keyarr
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = target::regclass and c.contype = 'p';
  if keyarr is not null and keyarr <@ colnames then
    keycols := array_to_string(array(select quote_ident(k) from unnest(keyarr) k), ', ');
    select string_agg(format('%I = excluded.%I', x, x), ', ') into sets from unnest(colnames) x where not x = any (keyarr);
    execute format('insert into %s (%s) overriding system value select %s from %s on conflict (%s) do %s', target, cols, sel, src, keycols,
      case when sets is null then 'nothing' else 'update set ' || sets end);
  else
    execute format('select count(*) from %s', target) into missing;
    if missing > 0 then raise exception 'The table has no key to match rows by, and it is not empty, so its rows were not put back.'; end if;
    execute format('insert into %s (%s) overriding system value select %s from %s', target, cols, sel, src);
  end if;
  -- New rows get numbers after the ones put back.
  for col in select a.attname from pg_attribute a where a.attrelid = target::regclass and a.attidentity <> '' loop
    execute format('select setval(pg_get_serial_sequence(%L, %L), greatest(coalesce((select max(%I) from %s), 0), 1))', target, col.attname, col.attname, target);
  end loop;
end $restore$;
notify pgrst, 'reload schema';`;
}
