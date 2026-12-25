export type CommandGroup = 'actions' | 'pages' | 'properties' | 'preferences';

export interface Command {
  id: string;
  group: CommandGroup;
  label: string;
  /** Extra search words (slugs, synonyms). */
  keywords?: string;
  run: () => void;
}

export const COMMAND_GROUP_ORDER: CommandGroup[] = ['actions', 'pages', 'properties', 'preferences'];

const normalize = (s: string) => s.toLocaleLowerCase();

/** Every whitespace-separated term must appear in the label or keywords. */
export function filterCommands(commands: Command[], query: string): Command[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return commands;
  return commands.filter((c) => {
    const haystack = normalize(`${c.label} ${c.keywords ?? ''}`);
    return terms.every((t) => haystack.includes(t));
  });
}

/** Keep the palette grouped in a fixed order, preserving order inside a group. */
export function groupCommands(commands: Command[]): { group: CommandGroup; items: Command[] }[] {
  return COMMAND_GROUP_ORDER.map((group) => ({
    group,
    items: commands.filter((c) => c.group === group),
  })).filter((g) => g.items.length > 0);
}
