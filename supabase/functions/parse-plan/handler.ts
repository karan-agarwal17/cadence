import { importPdf, UnsupportedLayoutError } from '../_shared/core/pdf/import-pdf.ts';
import type { ImportDraft } from '../_shared/core/schema/import.ts';

/**
 * POST /parse-plan  { storagePath: "<uid>/<uuid>.pdf", fileName: "Plan.pdf" }
 *
 * Downloads the user's uploaded PDF, parses it deterministically, records the
 * draft in plan_imports, and returns it for review. Nothing is saved to the
 * user's plans here; that happens only after review, on the device.
 */

export interface ParseDeps {
  /** Returns the authenticated user's id, or null. */
  getUserId(): Promise<string | null>;
  download(path: string): Promise<Uint8Array>;
  /** Persists the draft; returns the import id. */
  recordImport(row: {
    storage_path: string;
    file_name: string;
    file_sha256: string;
    parser: string;
    parser_version: number;
    draft: ImportDraft;
  }): Promise<string>;
  /** An earlier parse of the same file, if any. */
  findPreviousImport(sha256: string): Promise<{ id: string; created_at: string } | null>;
  now(): Date;
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

const MAX_BYTES = 10 * 1024 * 1024;
const PATH_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleParse(req: Request, deps: ParseDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const userId = await deps.getUserId();
  if (!userId) return json(401, { error: 'unauthorized', message: 'Sign in again to import a plan.' });

  let body: { storagePath?: unknown; fileName?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid_body', message: 'Expected a JSON body.' });
  }
  const storagePath = typeof body.storagePath === 'string' ? body.storagePath : '';
  const fileName = typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 200) : 'plan.pdf';
  if (!PATH_RE.test(storagePath) || !storagePath.startsWith(`${userId}/`)) {
    return json(400, { error: 'invalid_path', message: 'Upload path is not valid for this account.' });
  }

  let bytes: Uint8Array;
  try {
    bytes = await deps.download(storagePath);
  } catch {
    return json(404, { error: 'not_found', message: 'The uploaded PDF could not be found. Try uploading it again.' });
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    return json(413, { error: 'file_size', message: 'The PDF must be smaller than 10 MB.' });
  }
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    return json(415, { error: 'not_pdf', message: 'That file is not a PDF.' });
  }

  const sha256 = await sha256Hex(bytes);
  let draft: ImportDraft;
  try {
    draft = await importPdf(bytes, { fileName, sha256, referenceDate: deps.now() });
  } catch (err) {
    if (err instanceof UnsupportedLayoutError) {
      return json(422, {
        error: 'unsupported_layout',
        message:
          'This PDF is not a Runna "Plan Overview" export, or its layout has changed. Nothing was imported.',
        detail: err.message,
      });
    }
    console.error('parse failed', err);
    return json(500, { error: 'parse_failed', message: 'The PDF could not be read.' });
  }

  const previous = await deps.findPreviousImport(sha256);
  const importId = await deps.recordImport({
    storage_path: storagePath,
    file_name: fileName,
    file_sha256: sha256,
    parser: draft.parser.id,
    parser_version: draft.parser.version,
    draft,
  });

  return json(200, { importId, draft, previousImport: previous });
}
