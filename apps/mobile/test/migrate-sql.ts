import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Extracts the CREATE statements from src/lib/db/schema.ts so the test uses the real local schema. */
export function migrateSql(): string {
  const src = readFileSync(fileURLToPath(new URL('../src/lib/db/schema.ts', import.meta.url)), 'utf8');
  const m = /const MIGRATIONS: string\[\] = \[\s*`([\s\S]*?)`,\s*\];/.exec(src);
  if (!m) throw new Error('schema not found');
  return m[1]!;
}
