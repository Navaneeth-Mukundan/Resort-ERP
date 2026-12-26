import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FONTS = {
  body: require.resolve('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'),
  strong: require.resolve('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf'),
  arabic: require.resolve('@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf'),
  arabicStrong: require.resolve('@expo-google-fonts/noto-sans-arabic/600SemiBold/NotoSansArabic_600SemiBold.ttf'),
};
export const INK = '#141414';
export const MUTED = '#6b6b6b';
export const LINE = '#d9d9d9';
export const ACCENT = '#ffd84d';

const isArabic = (s: string): boolean => /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/.test(s);

/** A stretch of a line that is written in one direction. Even levels run left to right, odd ones right to left. */
export interface Run {
  text: string;
  level: number;
}
type Kind = 'L' | 'R' | 'N' | 'space';
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '<': '>', '>': '<', '«': '»', '»': '«' };

/**
 * The parts of a line from left to right on paper. Arabic runs right to left, but Latin words and numbers inside it do
 * not: PDFKit does not know this and would print "villa 12" as "villa 21".
 * This is the Unicode bidi algorithm (UAX #9) for plain text: no embedding marks, which names and addresses do not have.
 */
export function visualRuns(line: string, base: 0 | 1): Run[] {
  // Digits, and the signs that belong to a number: 1,200.50  12/3  +971
  const tokens = line.match(/[+-]?[\d\u0660-\u0669]+(?:[.,:/-][\d\u0660-\u0669]+)*%?|[\p{L}\p{M}]+|[^\p{L}\p{M}\d\u0660-\u0669]/gu) ?? [];
  let strong: 'L' | 'R' = base ? 'R' : 'L';
  const parts = tokens.map((text) => {
    let kind: Kind;
    if (/[\d\u0660-\u0669]/.test(text)) kind = strong === 'L' ? 'L' : 'N';
    else if (/^[\p{L}\p{M}]/u.test(text)) kind = strong = isArabic(text) ? 'R' : 'L';
    else kind = 'space';
    return { text, kind, level: kind === 'R' ? 1 : kind === 'N' ? 2 : kind === 'L' ? base * 2 : -1 };
  });
  // Spaces and signs go with their neighbours when both agree, and with the line when they do not. Numbers count as Arabic here.
  const side = (i: number, step: 1 | -1): 'L' | 'R' => {
    for (let j = i; j >= 0 && j < parts.length; j += step) if (parts[j]!.kind !== 'space') return parts[j]!.kind === 'L' ? 'L' : 'R';
    return base ? 'R' : 'L';
  };
  parts.forEach((p, i) => {
    if (p.kind !== 'space') return;
    const [before, after] = [side(i, -1), side(i, 1)];
    p.level = before !== after ? base : before === 'R' ? 1 : base * 2;
  });
  const runs: Run[] = [];
  for (const p of parts) {
    const text = p.level % 2 === 1 ? (MIRROR[p.text] ?? p.text) : p.text;
    const last = runs.at(-1);
    if (last && last.level === p.level) last.text += text;
    else runs.push({ text, level: p.level });
  }
  for (let level = 2; level >= 1; level -= 1) {
    for (let i = 0; i < runs.length; i += 1) {
      let end = i;
      while (end < runs.length && runs[end]!.level >= level) end += 1;
      if (end > i) runs.splice(i, end - i, ...runs.slice(i, end).reverse());
      i = end;
    }
  }
  return runs;
}

export interface TextStyle {
  strong?: boolean;
  size?: number;
  color?: string;
  align?: 'left' | 'right';
  width: number;
}

/** Text for a PDF in Latin, Arabic or both. Everything that prints a name or an address goes through this. */
export function pdfText(pdf: PDFKit.PDFDocument, lineGap: number) {
  for (const [name, file] of Object.entries(FONTS)) pdf.registerFont(name, file);
  type Look = Omit<TextStyle, 'width' | 'align'>;
  const latin = ({ strong, size = 9, color = INK }: Look) => pdf.font(strong ? 'strong' : 'body').fontSize(size).fillColor(color);
  /** Pieces that need one font each. In Arabic words the letters are shaped by the font (`features: []` keeps a run whole),
   * which also turns Arabic digits around, so those are handed over turned around already. */
  const pieces = (run: Run) => run.level % 2 === 0
    ? (run.text.match(/[\u0660-\u0669]+|[^\u0660-\u0669]+/g) ?? []).map((text) => (isArabic(text) ? { text: [...text].reverse().join(''), arabic: true } : { text, arabic: false }))
    : [{ text: run.text, arabic: isArabic(run.text) }];
  const pick = (arabic: boolean, look: Look) => (arabic ? latin(look).font(look.strong ? 'arabicStrong' : 'arabic') : latin(look));
  const widthOfPiece = (p: { text: string; arabic: boolean }, look: Look) => pick(p.arabic, look).widthOfString(p.text, p.arabic ? { features: [] } : {});
  const baseOf = (s: string): 0 | 1 => { const first = /\p{L}/u.exec(s); return first && isArabic(first[0]) ? 1 : 0; };
  const widthOfLine = (line: string, base: 0 | 1, look: Look) => visualRuns(line, base).flatMap(pieces).reduce((sum, p) => sum + widthOfPiece(p, look), 0);
  const wrap = (s: string, base: 0 | 1, style: TextStyle): string[] =>
    s.split('\n').flatMap((paragraph) => {
      const lines: string[] = [];
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        const longer = line ? `${line} ${word}` : word;
        if (line && widthOfLine(longer, base, style) > style.width) {
          lines.push(line);
          line = word;
        } else line = longer;
      }
      return [...lines, line];
    });

  const widthOf = (s: string, look: Look): number => (isArabic(s) ? widthOfLine(s, baseOf(s), look) : latin(look).widthOfString(s));
  const height = (s: string, style: TextStyle): number => {
    if (!s) return 0;
    if (!isArabic(s)) return latin(style).heightOfString(s, { width: style.width, lineGap });
    const lines = wrap(s, baseOf(s), style);
    return lines.length * (latin(style).currentLineHeight(true) + lineGap);
  };
  /** Draws text at a place and returns how tall it was. */
  const put = (s: string, x: number, y: number, style: TextStyle): number => {
    if (!s) return 0;
    if (!isArabic(s)) {
      latin(style).text(s, x, y, { width: style.width, align: style.align ?? 'left', lineGap });
      return height(s, style);
    }
    const base = baseOf(s);
    const tall = latin(style).currentLineHeight(true);
    wrap(s, base, style).forEach((line, i) => {
      let at = x + (style.align === 'right' ? style.width - widthOfLine(line, base, style) : 0);
      for (const p of visualRuns(line, base).flatMap(pieces)) {
        const w = widthOfPiece(p, style);
        // One baseline for both fonts, a fifth of the line from its bottom.
        pick(p.arabic, style).text(p.text, at, y + i * (tall + lineGap) + tall * 0.8, { lineBreak: false, baseline: 'alphabetic', ...(p.arabic ? { features: [] } : {}) });
        at += w;
      }
    });
    return height(s, style);
  };
  return { put, height, widthOf };
}
