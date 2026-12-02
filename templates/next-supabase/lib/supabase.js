// The app's database (Supabase). Petalship fills in these three settings when you add a
// database, both for the preview on your computer and for the live site.
// Until then "supabase" is null and the app works without a database.
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
// Each app keeps its tables in its own section ("schema") of the database.
const schema = process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || 'public';

export const supabase = url && key ? createClient(url, key, { db: { schema } }) : null;
export const hasDatabase = Boolean(supabase);
