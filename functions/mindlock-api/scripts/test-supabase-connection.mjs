import { getSupabaseAdminClient } from '../src/lib/supabase.js';

try {
  const supabase = getSupabaseAdminClient();
  const { count, error } = await supabase
    .from('teams')
    .select('*', { count: 'exact', head: true });

  if (error) {
    console.error(
      JSON.stringify({
        ok: false,
        table: 'teams',
        errorCode: error.code || null,
        errorMessage: error.message || 'Query failed',
      })
    );
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      ok: true,
      table: 'teams',
      rowCount: count ?? 0,
    })
  );
} catch (err) {
  console.error(
    JSON.stringify({
      ok: false,
      table: 'teams',
      errorMessage: err instanceof Error ? err.message : 'Unexpected error',
    })
  );
  process.exit(1);
}

