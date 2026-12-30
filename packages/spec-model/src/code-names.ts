/**
 * Names of code that Markdown takes for bold words: `__init__`, `__FILE__`, the folder `__markers__`. Written as they are,
 * a document shows "markers" and says something else than the code. An agent's text gets them as code, with the path they
 * stand in; words that a person typed keep their signs. Real bold is written with `**`, so nothing is lost.
 *
 * Pure and browser-safe.
 */

import { besideCode } from './text-ends.ts';

const NAME = '__[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*__';
/** The name with the path or the file name it is a part of; not one that is escaped, in code or in bold already. */
const IN_PATH = new RegExp(`(?<![\\w\\\\\`*/.-])((?:[\\w.-]+/)*${NAME}(?:[\\w./-]*[\\w/])?)(?![\\w\`*])`, 'g');
const ALONE = new RegExp(`(?<![\\w\\\\\`*])__(${NAME.slice(2, -2)})__(?![\\w\`*])`, 'g');
/** What keeps its signs beside code: links to files, the address of a link, tags and addresses. */
const KEPT = /#\[\[(?:(?!#\[\[)[^\]\n])*\]\]|\]\((?:(?!\]\()[^)\n])*\)|<[^<>\s][^<>\n]*>|\bhttps?:\/\/\S+/g;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** An agent's Markdown with such names as code (`` `__init__` ``). Fenced code, code and links stay as they are. */
export function codeNamesAsCode(markdown: string): string {
  if (!markdown.includes('__')) return markdown;
  let fence: string | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const f = FENCE.exec(line);
      if (fence !== null) {
        if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
        return line;
      }
      if (f) {
        fence = f[1]!;
        return line;
      }
      if (!line.includes('__')) return line;
      let out = '';
      let at = 0;
      for (const kept of besideCode(line, KEPT, 'first')) {
        out += line.slice(at, kept.start).replace(IN_PATH, '`$1`') + line.slice(kept.start, kept.end);
        at = kept.end;
      }
      return out + line.slice(at).replace(IN_PATH, '`$1`');
    })
    .join('\n');
}

/** Words that a person typed, as Markdown that reads as they typed them. */
export const typedCodeNames = (typed: string): string => typed.replace(ALONE, '\\_\\_$1\\_\\_');
