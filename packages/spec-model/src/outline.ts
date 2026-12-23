/**
 * TRC-8: the outline of a text that was read part by part: its headings with what is under each, and its chapters.
 *
 * - A place is `from` to `to` (left out), counted in parts. It names the same words for whoever reads the text, so an
 *   outline can be cut short, shown or compared with what was read without being made again.
 * - A long text under one heading, or without any heading, is split into pieces of about 5,000 characters. The caller names
 *   each by its first line (`firstLineOf`), which it reads for the ones it shows only.
 * - The chapters are the headings of the highest level that has more than one. A title above everything is not a chapter.
 */
/** Characters of a piece of a text that no heading divides; a longer text has longer pieces, at most `OUTLINE_PIECES_MAX`. */
export const OUTLINE_PIECE_CHARS = 5_000;
export const OUTLINE_PIECES_MAX = 200;
export interface OutlinePart {
  /** The headings above it, outermost first. */
  headingPath: readonly string[];
  /** Its own characters (without what it repeats of the part before). */
  chars: number;
  /** The page of the file that it starts on. */
  page: number | null;
}

export interface OutlineEntry {
  /** The first part, and the one after the last. */
  from: number;
  to: number;
  /** 1 for the outermost headings. */
  depth: number;
  /** The heading; empty for a piece of a text. */
  title: string;
  kind: 'heading' | 'piece';
  chars: number;
  page: number | null;
}

interface Open extends OutlineEntry {
  /** Where the first heading below it begins; `to` when it has none. */
  below: number;
}

const total = (parts: readonly OutlinePart[], from: number, to: number) => parts.slice(from, to).reduce((sum, p) => sum + p.chars, 0);

/** The pieces of the parts `from` to `to`, which no heading divides; none when they are short enough to be read as they are. */
function piecesOf(parts: readonly OutlinePart[], from: number, to: number, depth: number): OutlineEntry[] {
  const chars = total(parts, from, to);
  if (chars <= 2 * OUTLINE_PIECE_CHARS) return [];
  const size = Math.max(OUTLINE_PIECE_CHARS, Math.ceil(chars / OUTLINE_PIECES_MAX));
  const out: OutlineEntry[] = [];
  let rest = chars;
  for (let i = from; i < to; rest -= parts[i++]!.chars) {
    const last = out.at(-1);
    // the end of a text stays with its last piece when it is short
    if (last && (last.chars + parts[i]!.chars <= size || rest < size / 4)) {
      last.to = i + 1;
      last.chars += parts[i]!.chars;
    } else out.push({ from: i, to: i + 1, depth, title: '', kind: 'piece', chars: parts[i]!.chars, page: parts[i]!.page });
  }
  return out;
}

/** The headings of a text in its order, each with what is under it, and the pieces of what is long. */
export function outlineOf(parts: readonly OutlinePart[]): OutlineEntry[] {
  const headings: Open[] = [];
  const open: Open[] = [];
  let path: readonly string[] = [];
  const close = (depth: number, at: number) => {
    while (open.length > 0 && open.at(-1)!.depth >= depth) open.pop()!.to = at;
  };
  parts.forEach((part, i) => {
    const here = part.headingPath;
    let common = 0;
    while (common < here.length && common < path.length && here[common] === path[common]) common++;
    if (common < path.length) close(common + 1, i);
    here.slice(common).forEach((title, k) => {
      const above = open.at(-1);
      if (above && above.below === -1) above.below = i;
      const entry: Open = { from: i, to: parts.length, depth: common + k + 1, title, kind: 'heading', chars: 0, page: part.page, below: -1 };
      headings.push(entry);
      open.push(entry);
    });
    path = here;
  });
  const start = headings[0]?.from ?? parts.length;
  const before = start > 0 ? piecesOf(parts, 0, start, 1) : [];
  // a short text before the first heading, or a short file without any
  if (start > 0 && before.length === 0) before.push({ from: 0, to: start, depth: 1, title: '', kind: 'piece', chars: total(parts, 0, start), page: parts[0]!.page });
  return [
    ...before,
    ...headings.flatMap(({ below, ...h }) => [{ ...h, chars: total(parts, h.from, h.to) }, ...piecesOf(parts, h.from, below === -1 ? h.to : below, h.depth + 1)]),
  ];
}

/** The entries right under `entry`: the headings, or the pieces when it has no headings. */
function under(entries: readonly OutlineEntry[], entry: OutlineEntry): OutlineEntry[] {
  const at = entries.indexOf(entry);
  const inside: OutlineEntry[] = [];
  for (let i = at + 1; i < entries.length && entries[i]!.depth > entry.depth; i++) if (entries[i]!.depth === entry.depth + 1) inside.push(entries[i]!);
  const headings = inside.filter((e) => e.kind === 'heading');
  return headings.length > 0 ? headings : inside;
}

/**
 * The chapters of a text: the headings of the highest level that has more than one, or the pieces of a text without any.
 * What stands before the first of them (a title page, a preface without a heading) is in none.
 */
export function chaptersOf(entries: readonly OutlineEntry[]): OutlineEntry[] {
  const top = entries.filter((e) => e.depth === 1);
  let level = top.some((e) => e.kind === 'heading') ? top.filter((e) => e.kind === 'heading') : top;
  while (level.length === 1) {
    const next = under(entries, level[0]!);
    if (next.length === 0) break;
    level = next;
  }
  return level;
}

/**
 * The entries that fit: all of them, or without the deepest levels. `leftOut` counts the others. One level alone is never cut
 * here: a text with 2,000 headings of one level is read page by page.
 */
export function upperOutline(entries: readonly OutlineEntry[], max: number): { entries: OutlineEntry[]; leftOut: number } {
  let depth = entries.reduce((deepest, e) => Math.max(deepest, e.depth), 0);
  const least = entries.reduce((least, e) => Math.min(least, e.depth), depth);
  let kept = [...entries];
  while (kept.length > max && depth > least) {
    depth--;
    kept = kept.filter((e) => e.depth <= depth);
  }
  return { entries: kept, leftOut: entries.length - kept.length };
}

/** The first line of a text with words in it, without the marks of Markdown and at most `max` characters. */
export function firstLineOf(text: string, max = 80): string {
  const line =
    text
      .split('\n')
      .map((l) => l.replace(/^[\s>#*+|-]+|[\s|]+$/g, '').replace(/\s*\|\s*/g, ' · ').replace(/\s+/g, ' ').trim())
      .find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  const chars = Array.from(line);
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

export interface ChaptersRead {
  /** Of all of them. */
  read: OutlineEntry[];
  /** Read in part only. */
  partly: OutlineEntry[];
  unread: OutlineEntry[];
}

/** What of `chapters` was read, by the parts that were (`from` to `to`, left out). */
export function chaptersRead(chapters: readonly OutlineEntry[], ranges: ReadonlyArray<{ from: number; to: number }>): ChaptersRead {
  const out: ChaptersRead = { read: [], partly: [], unread: [] };
  const merged = mergeRanges(ranges);
  for (const chapter of chapters) {
    const got = merged.reduce((sum, r) => sum + Math.max(0, Math.min(r.to, chapter.to) - Math.max(r.from, chapter.from)), 0);
    out[got === 0 ? 'unread' : got >= chapter.to - chapter.from ? 'read' : 'partly'].push(chapter);
  }
  return out;
}

/** Ranges in order, those that touch or overlap joined. */
export function mergeRanges(ranges: ReadonlyArray<{ from: number; to: number }>): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (const r of [...ranges].filter((r) => r.to > r.from).sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out.at(-1);
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else out.push({ from: r.from, to: r.to });
  }
  return out;
}
