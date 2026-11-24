import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Extracts every migration from src/lib/db/schema.ts so tests use the real local schema. */
export function migrateSql(): string {
  const src = readFileSync(fileURLToPath(new URL('../src/lib/db/schema.ts', import.meta.url)), 'utf8');
  const body = /const MIGRATIONS: string\[\] = \[([\s\S]*?)\n\];/.exec(src);
  if (!body) throw new Error('schema not found');
  const parts = [...body[1]!.matchAll(/`([\s\S]*?)`/g)].map((m) => m[1]!);
  if (parts.length === 0) throw new Error('no migrations');
  return parts.join('\n');
}
