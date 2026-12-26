import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';
import { pdfText, visualRuns } from './pdf-text';

/** What is on paper from left to right, with Arabic runs marked: their letters are turned around by the font. */
const paper = (line: string, base: 0 | 1) => visualRuns(line, base).map((r) => (r.level % 2 ? `<${r.text}>` : r.text)).join('|');

describe('Arabic in PDFs', () => {
  it('keeps numbers readable inside Arabic text', () => {
    expect(paper('فيلا 12، شارع زايد', 1)).toBe('<، شارع زايد>|12|<فيلا >');
    expect(paper('هاتف +971 50 123', 1)).toContain('+971');
    expect(paper('ص.ب 1,250.75', 1)).toBe('1,250.75|<ص.ب >');
  });
  it('puts Latin and Arabic words in the right place, brackets included', () => {
    expect(paper('Khalid خالد المنصوري', 0)).toBe('Khalid |<خالد المنصوري>');
    expect(paper('خالد (VIP)', 1)).toBe('<(>|VIP|<خالد )>');
    expect(paper('Unit 12 محمد 34 أحمد', 0)).toBe('Unit 12 |< أحمد>|34|<محمد >');
    expect(paper('Plain (Latin) 12', 0)).toBe('Plain (Latin) 12');
  });
  it('wraps to the width and measures what it draws', () => {
    const words = pdfText(new PDFDocument(), 2);
    const one = words.height('خالد', { width: 400 });
    expect(words.height('شارع الشيخ زايد بن سلطان، جزيرة ياس، أبوظبي', { width: 90 })).toBeGreaterThan(one * 1.9);
    expect(words.widthOf('خالد المنصوري', { size: 18 })).toBeCloseTo(words.widthOf('خالد المنصوري', { size: 9 }) * 2, 1);
  });
});
