/**
 * A Markdown text cut at its headings, with the path of headings above each part: what search chunks, sources of
 * requirements (TRC-1) and the sides of an open point (REG-1) read a file or a document by. Headings are ATX and setext,
 * outside fenced code. Pure and browser-safe.
 */
import type { QuotePassage } from './quote-find.ts';

/** A heading's text without its markers, emphasis kept as typed, at most 200 characters. */
function headingTitle(raw: string): string {
  return raw
    .replace(/(?<!\s)\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export interface MarkdownSection {
  path: string[];
  lines: string[];
}

/** The sections of `markdown`: each heading starts one; text before the first heading has an empty path. */
export function sectionsOf(markdown: string): MarkdownSection[] {
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n');
  const sections: MarkdownSection[] = [{ path: [], lines: [] }];
  const stack: Array<{ level: number; title: string }> = [];
  let fence: string | null = null;
  const open = (level: number, title: string) => {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
    stack.push({ level, title });
    sections.push({ path: stack.map((h) => h.title), lines: [] });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      sections[sections.length - 1]!.lines.push(line);
      if (fenceMatch && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1]!;
      sections[sections.length - 1]!.lines.push(line);
      continue;
    }
    const atx = /^\s{0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*))?$/.exec(line);
    if (atx) {
      const title = headingTitle(atx[2] ?? '');
      if (title) {
        open(atx[1]!.length, title);
        continue;
      }
    }
    // Setext: one line of text followed by === (level 1) or --- (level 2); a list item, quote or table row is not a heading.
    const next = lines[i + 1];
    if (next !== undefined && /^\s{0,3}(=+|-{2,})\s*$/.test(next) && line.trim() && !/^\s*([-*+>|]|\d+[.)])/.test(line)) {
      const current = sections[sections.length - 1]!;
      const previous = current.lines[current.lines.length - 1];
      if (previous === undefined || previous.trim() === '') {
        open(next.trim().startsWith('=') ? 1 : 2, headingTitle(line));
        i++;
        continue;
      }
    }
    sections[sections.length - 1]!.lines.push(line);
  }
  return sections;
}

/** The passages a quote of a document is looked for in: each heading, and the text under it. */
export function documentPassages(markdown: string): QuotePassage[] {
  return sectionsOf(markdown).flatMap((s) => {
    const heading = s.path[s.path.length - 1];
    return [...(heading ? [{ headingPath: s.path, text: heading }] : []), { headingPath: s.path, text: s.lines.join('\n') }];
  });
}
