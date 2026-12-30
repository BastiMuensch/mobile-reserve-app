import type { jsPDF } from 'jspdf';

export type SidebarLine = { text: string; size: number };

const BREAK_AFTER = /[@.\-_/]/;

function textWidth(doc: jsPDF, value: string, size: number): number {
  return doc.getStringUnitWidth(value) * size / doc.internal.scaleFactor;
}

/** Breaks an unbreakable token at e-mail/URL separators, falling back to characters. */
function breakToken(doc: jsPDF, token: string, width: number, size: number): string[] {
  const lines: string[] = [];
  let rest = token;
  while (rest && textWidth(doc, rest, size) > width) {
    let cut = 0;
    let lastSeparator = 0;
    for (let i = 1; i <= rest.length; i++) {
      if (textWidth(doc, rest.slice(0, i), size) > width) break;
      cut = i;
      if (BREAK_AFTER.test(rest[i - 1])) lastSeparator = i;
    }
    const at = lastSeparator || Math.max(1, cut);
    lines.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) lines.push(rest);
  return lines;
}

/**
 * Lays out text for the narrow right letter column. Words are wrapped at
 * spaces only; a single token wider than the column (typically an e-mail
 * address) is set slightly smaller instead of being split mid-word. Only if
 * it still does not fit at `minSize` it is broken after "@", ".", "-" or "/".
 * Uses the font currently set on `doc`.
 */
export function layoutSidebarText(doc: jsPDF, value: string, width: number, size: number, minSize = size - 1.5): SidebarLine[] {
  const result: SidebarLine[] = [];
  for (const paragraph of value.replace(/\r\n?/g, '\n').split('\n')) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { result.push({ text: '', size }); continue; }
    let current = '';
    const wrapped: string[] = [];
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || textWidth(doc, candidate, size) <= width) current = candidate;
      else { wrapped.push(current); current = word; }
    }
    wrapped.push(current);
    for (const line of wrapped) {
      const lineWidth = textWidth(doc, line, size);
      if (lineWidth <= width) { result.push({ text: line, size }); continue; }
      const fitted = Math.floor(size * width / lineWidth * 10) / 10;
      if (fitted >= minSize) { result.push({ text: line, size: fitted }); continue; }
      for (const part of breakToken(doc, line, width, minSize)) result.push({ text: part, size: minSize });
    }
  }
  return result;
}

/**
 * Draws sidebar text line by line and returns the number of lines drawn.
 * The default line pitch matches jsPDF's own multi-line `doc.text` output.
 */
export function drawSidebarText(doc: jsPDF, value: string, x: number, y: number, options: { width: number; size: number; lineHeight?: number; minSize?: number }): number {
  const lines = layoutSidebarText(doc, value, options.width, options.size, options.minSize);
  const lineHeight = options.lineHeight ?? doc.getLineHeightFactor() * options.size / doc.internal.scaleFactor;
  lines.forEach((line, index) => {
    doc.setFontSize(line.size);
    doc.text(line.text, x, y + index * lineHeight);
  });
  doc.setFontSize(options.size);
  return lines.length;
}
