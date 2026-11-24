/**
 * Library-independent view of a PDF page: positioned text runs and the
 * coloured accent bars Runna draws on each workout card. Parsers work on
 * these primitives, so they can be unit-tested without a PDF engine.
 *
 * Coordinates use a top-left origin (y grows downwards), in PDF points.
 */

export interface TextRun {
  text: string;
  /** Left edge. */
  x: number;
  /** Baseline, measured from the top of the page. */
  y: number;
  width: number;
  /** Font size in points (0 for whitespace runs). */
  size: number;
  font: string;
}

export interface ColoredBar {
  /** Solid colour that preceded the bar's pattern fill (the card's accent/border colour). */
  color: string | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PageData {
  pageNumber: number;
  width: number;
  height: number;
  texts: TextRun[];
  bars: ColoredBar[];
}

export interface DocumentData {
  pageCount: number;
  title: string | null;
  pages: PageData[];
}
