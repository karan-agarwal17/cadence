import { importDraftSchema, type ImportDraft } from '../schema/import.ts';
import { parseRunnaOverview, UnsupportedLayoutError } from '../runna/overview-parser.ts';
import { extractDocument } from './extract.ts';

export { UnsupportedLayoutError };

export interface ImportPdfOptions {
  fileName: string;
  sha256: string | null;
  referenceDate?: Date;
}

/**
 * Turns PDF bytes into a validated import draft with the deterministic Runna
 * parser. Throws UnsupportedLayoutError if the PDF is not a Runna Plan
 * Overview, so the caller can choose a fallback.
 */
export async function importPdf(bytes: Uint8Array, options: ImportPdfOptions): Promise<ImportDraft> {
  const doc = await extractDocument(bytes);
  const draft = parseRunnaOverview(doc, options);
  // Validate the parser's own output against the schema; a failure here is a bug.
  return importDraftSchema.parse(draft);
}
