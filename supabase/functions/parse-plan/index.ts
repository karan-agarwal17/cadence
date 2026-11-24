import { createClient } from '@supabase/supabase-js';
import { handleParse } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!;

Deno.serve((req) => {
  // Every query runs as the calling user, so row-level security applies.
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return handleParse(req, {
    async getUserId() {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!token) return null;
      const { data, error } = await supabase.auth.getUser(token);
      return error ? null : (data.user?.id ?? null);
    },
    async download(path) {
      const { data, error } = await supabase.storage.from('plan-pdfs').download(path);
      if (error || !data) throw error ?? new Error('missing');
      return new Uint8Array(await data.arrayBuffer());
    },
    async findPreviousImport(sha256) {
      const { data } = await supabase
        .from('plan_imports')
        .select('id, created_at')
        .eq('file_sha256', sha256)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
    async recordImport(row) {
      const { data, error } = await supabase.from('plan_imports').insert(row).select('id').single();
      if (error) throw error;
      return data.id as string;
    },
    now: () => new Date(),
  });
});
