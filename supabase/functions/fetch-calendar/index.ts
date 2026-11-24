import { createClient } from '@supabase/supabase-js';
import { handleFetch } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!;

Deno.serve((req) => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return handleFetch(req, {
    async getUserId() {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!token) return null;
      const { data, error } = await supabase.auth.getUser(token);
      return error ? null : (data.user?.id ?? null);
    },
    fetch: (url, init) => fetch(url, init),
  });
});
