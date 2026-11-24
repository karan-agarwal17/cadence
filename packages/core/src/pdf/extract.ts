import { getDocumentProxy } from 'unpdf';
import { OPS } from 'unpdf/pdfjs';
import type { ColoredBar, DocumentData, PageData, TextRun } from './primitives.ts';

const NEUTRAL_COLORS = new Set(['#ffffff', '#000000', '#161616', '#f9f9f9']);

type Matrix = [number, number, number, number, number, number];

function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyToPoint(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Extracts text runs and coloured accent bars from every page.
 *
 * Bars: Runna fills each card's left accent with a gradient pattern
 * (`setFillColorN`). The card's solid type colour is set just before it. The
 * bar's position is the bounding box of the clip path in effect when the
 * pattern is applied.
 */
export async function extractDocument(bytes: Uint8Array): Promise<DocumentData> {
  // pdf.js detaches the buffer it is given; pass a copy so callers keep theirs.
  const pdf = await getDocumentProxy(bytes.slice());
  const pages: PageData[] = [];
  let title: string | null = null;
  try {
    const meta = await pdf.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    title = typeof info?.Title === 'string' ? info.Title : null;
  } catch {
    title = null;
  }

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const [vx0, vy0, vx1, vy1] = page.view as [number, number, number, number];
    const width = vx1 - vx0;
    const height = vy1 - vy0;

    const content = await page.getTextContent();
    const texts: TextRun[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      if (item.str.length === 0) continue;
      const t = item.transform as number[];
      texts.push({
        text: item.str,
        x: t[4]!,
        y: height - t[5]!,
        width: item.width,
        size: item.height,
        font: item.fontName,
      });
    }

    const ops = await page.getOperatorList();
    const bars: ColoredBar[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    const stack: Matrix[] = [];
    let pendingColor: string | null = null;
    let lastPathBox: [number, number, number, number] | null = null;
    let clipBox = null as [number, number, number, number] | null;
    const clipStack: Array<[number, number, number, number] | null> = [];

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      switch (fn) {
        case OPS.save:
          stack.push(ctm);
          clipStack.push(clipBox);
          break;
        case OPS.restore:
          ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
          clipBox = clipStack.pop() ?? null;
          break;
        case OPS.transform:
          ctm = multiply(ctm, args as Matrix);
          break;
        case OPS.constructPath: {
          // pdf.js >= 5: [op, [pathData], minMax]
          const minMax = args[2] as ArrayLike<number> | null | undefined;
          if (minMax && minMax.length === 4) {
            const [a, b] = [applyToPoint(ctm, minMax[0]!, minMax[1]!), applyToPoint(ctm, minMax[2]!, minMax[3]!)];
            // Device space (bottom-left origin) -> top-left origin.
            lastPathBox = [
              Math.min(a[0], b[0]),
              height - Math.max(a[1], b[1]),
              Math.max(a[0], b[0]),
              height - Math.min(a[1], b[1]),
            ];
          }
          break;
        }
        case OPS.clip:
        case OPS.eoClip:
          clipBox = lastPathBox;
          break;
        case OPS.setFillRGBColor: {
          const color = String(args[0]).toLowerCase();
          if (!NEUTRAL_COLORS.has(color)) pendingColor = color;
          break;
        }
        case OPS.setFillColorN: {
          const box = clipBox ?? lastPathBox;
          if (box) {
            bars.push({ color: pendingColor, x0: box[0], y0: box[1], x1: box[2], y1: box[3] });
          }
          pendingColor = null;
          break;
        }
        default:
          break;
      }
    }

    pages.push({ pageNumber: p, width, height, texts, bars });
  }

  await pdf.cleanup?.();
  return { pageCount: pages.length, title, pages };
}
