type Tree = { [key: string]: string | Tree };

/** Overlay `override` on `base`: missing Arabic keys fall back to English. */
export function deepMerge(base: Tree, override: Tree): Tree {
  const out: Tree = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = out[key];
    out[key] =
      typeof value === 'object' && typeof current === 'object'
        ? deepMerge(current, value)
        : value;
  }
  return out;
}
