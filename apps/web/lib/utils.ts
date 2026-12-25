import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const typeScale = [
  'display-xl', 'display', 'display-num', 'h1', 'h2', 'h3', 'body', 'body-strong',
  'small', 'caption', 'overline',
];

// Teach tailwind-merge our custom type scale so `text-small` is a size, not a color.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: typeScale }] } },
});

/** Merge class names, letting later Tailwind utilities win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
