import { importDraftSchema, type ImportDraft } from '@cadence/core';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../supabase';

export interface PickedPdf {
  uri: string;
  name: string;
  size: number | null;
}

export async function pickPdf(): Promise<PickedPdf | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  return { uri: asset.uri, name: asset.name, size: asset.size ?? null };
}

export class ImportError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

export interface ParsedImport {
  importId: string;
  draft: ImportDraft;
  previousImport: { id: string; created_at: string } | null;
}

/**
 * Uploads the PDF to the user's private folder and asks the parse-plan
 * function to read it. Requires a connection; everything after this works
 * offline.
 */
export async function uploadAndParse(file: PickedPdf, userId: string, onStage: (stage: 'uploading' | 'parsing') => void): Promise<ParsedImport> {
  const bytes = new Uint8Array(await new File(file.uri).arrayBuffer());
  if (bytes.byteLength > 10 * 1024 * 1024) throw new ImportError('The PDF must be smaller than 10 MB.', 'file_size');

  onStage('uploading');
  const path = `${userId}/${Crypto.randomUUID()}.pdf`;
  const { error: uploadError } = await supabase.storage.from('plan-pdfs').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (uploadError) throw new ImportError('Upload failed. Check your connection and try again.', 'upload', uploadError.message);

  onStage('parsing');
  const { data, error } = await supabase.functions.invoke('parse-plan', { body: { storagePath: path, fileName: file.name } });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = (await error.context.json().catch(() => null)) as { message?: string; error?: string; detail?: string } | null;
      throw new ImportError(body?.message ?? 'The PDF could not be imported.', body?.error ?? 'function', body?.detail);
    }
    throw new ImportError('Could not reach the import service. Check your connection and try again.', 'network', error.message);
  }
  const body = data as { importId: string; draft: unknown; previousImport: ParsedImport['previousImport'] };
  const draft = importDraftSchema.safeParse(body.draft);
  if (!draft.success) throw new ImportError('The import service returned data this app version cannot read. Update the app.', 'schema');
  return { importId: body.importId, draft: draft.data, previousImport: body.previousImport };
}
