/** Front matter of other tools' files (CLI-9): read when it is no clean YAML either, and changed without touching the rest of the file. */
import matter from 'gray-matter';

export interface FrontMatter {
  data: Record<string, unknown>;
  body: string;
  /** It is no YAML, and was read line by line, as the tools do it: `description: Use this: now` */
  isLoose: boolean;
}

const BLOCK = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function readFrontMatter(text: string): FrontMatter {
  const block = BLOCK.exec(text);
  if (!block) return { data: {}, body: text.replace(/^\uFEFF/, ''), isLoose: false };
  const body = text.slice(block[0].length);
  try {
    const { data } = matter(text.replace(/^\uFEFF/, ''), {});
    if (data && typeof data === 'object' && !Array.isArray(data)) return { data: data as Record<string, unknown>, body, isLoose: false };
  } catch { /* read line by line below */ }
  const data: Record<string, unknown> = {};
  let last: string | undefined;
  for (const line of block[1]!.split(/\r?\n/)) {
    const entry = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    const item = /^[ \t]+-[ \t]+(.*)$/.exec(line);
    if (entry) {
      last = entry[1]!;
      data[last] = plain(entry[2] ?? '');
    } else if (item && last && (data[last] === '' || Array.isArray(data[last]))) {
      data[last] = [...(Array.isArray(data[last]) ? data[last] as unknown[] : []), plain(item[1]!)];
    } else if (last && typeof data[last] === 'string' && line.trim()) {
      data[last] = `${data[last] as string} ${line.trim()}`.trim();
    }
  }
  return { data, body, isLoose: true };
}

function plain(value: string): string | boolean {
  const text = value.trim();
  if (text === 'true' || text === 'false') return text === 'true';
  return /^(["']).*\1$/.test(text) && text.length > 1 ? text.slice(1, -1) : text;
}

export const writeFrontMatter = (data: Record<string, unknown>, body: string): string => matter.stringify(`\n${body.replace(/^\s*\n/, '')}`, data);

/** The file with fields taken out and a line put in, everything else as it was written */
export function editFrontMatter(text: string, change: { remove?: readonly string[]; add?: Record<string, string | boolean> }): string {
  const front = readFrontMatter(text);
  const remove = (change.remove ?? []).filter(key => key in front.data);
  const add = Object.entries(change.add ?? {});
  if (!remove.length && !add.length && !front.isLoose) return text;
  const block = BLOCK.exec(text);
  if (front.isLoose) {
    const data = { ...front.data };
    for (const key of remove) delete data[key];
    return writeFrontMatter({ ...data, ...Object.fromEntries(add) }, front.body);
  }
  const lines = add.map(([key, value]) => `${key}: ${String(value)}`);
  if (!block) return `---\n${lines.join('\n')}\n---\n\n${text.replace(/^\uFEFF/, '')}`;
  let isGone = false;
  const gone = new Set([...remove, ...add.map(([key]) => key)]);
  const kept = block[1]!.split(/\r?\n/).filter(line => {
    const key = /^(["']?)([\w-]+)\1[ \t]*:/.exec(line)?.[2];
    if (key) isGone = gone.has(key);
    // Lines that go on with a field: further in, or a list at its height
    else if (!/^([ \t]|-|#|$)/.test(line)) isGone = false;
    return !isGone;
  });
  if (![...kept, ...lines].some(line => line.trim())) return front.body.replace(/^\r?\n/, '');
  return `---\n${[...kept, ...lines].join('\n').replace(/^\n+/, '')}\n---\n${front.body}`;
}

export function textField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A list, or names with commas between them (a comma inside brackets belongs to the name: `Bash(a, b)`) */
export function listField(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map(entry => entry.trim());
  if (typeof value !== 'string') return [];
  return (value.replace(/^\[|\]$/g, '').match(/(?:[^,(]|\([^)]*\)?)+/g) ?? []).map(entry => entry.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
}
