/**
 * Enforces BUILD_SPEC 3.1: components use semantic design tokens only.
 * Fails on, inside string literals / template strings:
 *   1. hex colors                       (#0F6B65)
 *   2. arbitrary Tailwind values        (text-[13px], p-[18px], w-[calc(...)])
 *   3. default Tailwind palette colors  (bg-teal-700, text-gray-500, bg-white)
 * Tailwind state selectors such as data-[state=open]: and aria-[...] are allowed.
 */

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/;

// utility-name-[value]  but not data-[..] / aria-[..] / supports-[..] state variants
const ARBITRARY_VALUE =
  /(?<![\w[-])(?!(?:group-|peer-|in-)?(?:data|aria|supports|has|not)-\[)[a-z][a-z0-9-]*-\[[^\]\s]+\]/;
// arbitrary property or variant:  [mask-type:luminance]  [&>svg]:size-4
const ARBITRARY_PROPERTY = /(?<![\w[-])\[(?:[a-z-]+:[^\]\s]+|&[^\]\s]*)\]/;

const PALETTE = [
  'slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime',
  'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia',
  'pink', 'rose',
].join('|');
const COLOR_UTILS =
  'bg|text|border|ring|ring-offset|fill|stroke|from|via|to|outline|divide|shadow|accent|caret|decoration|placeholder';
const PALETTE_COLOR = new RegExp(
  `(?<![\\w-])(?:${COLOR_UTILS})-(?:(?:${PALETTE})-(?:50|[1-9]00|950)|white|black)(?![\\w-])`,
);

function findProblem(text) {
  if (HEX.test(text)) return { messageId: 'hex' };
  const arbitrary = ARBITRARY_VALUE.exec(text) ?? ARBITRARY_PROPERTY.exec(text);
  if (arbitrary) return { messageId: 'arbitrary', data: { value: arbitrary[0] } };
  const palette = PALETTE_COLOR.exec(text);
  if (palette) return { messageId: 'palette', data: { value: palette[0] } };
  return null;
}

export const noRawStyleValues = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      hex: 'Raw hex color. Use a semantic token (bg-surface, text-muted, border-default…). Colors live only in lib/theme/tokens.css.',
      arbitrary:
        'Arbitrary Tailwind value "{{value}}". Use a token-backed utility; add the token to lib/theme/tokens.css if one is missing.',
      palette:
        'Default Tailwind palette color "{{value}}". Use a semantic token (bg-primary, text-danger, bg-surface-2…).',
    },
  },
  create(context) {
    const check = (node, text) => {
      const problem = findProblem(text);
      if (problem) context.report({ node, ...problem });
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

export default {
  meta: { name: 'resort-design-tokens' },
  rules: { 'no-raw-style-values': noRawStyleValues },
};
