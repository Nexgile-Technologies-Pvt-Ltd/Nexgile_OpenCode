/**
 * The words of a heading, as a reader sees them: without emphasis, code marks, links' targets and escapes. The names
 * of code in it stay whole: `TENANT_USAGE_EXPORT`, `__init__` in code marks, `a*b`.
 *
 * Pure and browser-safe. Used where a heading's text is shown or searched (SPC-14's results, the picker of a chat's
 * mentions, a source's place).
 */

const CODE_SPAN = /(?<![`\\])(`+)(?!`)(.*?[^`])\1(?!`)/g;
const LINK = /!?\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g;
/** A backslash before a mark: the mark is a character of the text. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
/** A run of marks that opens or closes emphasis: a letter or digit on one side at most (`snake_case` has one on both). */
const UNDERSCORES = /(?<![\p{L}\p{N}_])_{1,3}(?=\S)|(?<=\S)_{1,3}(?![\p{L}\p{N}_])/gu;
const STARS = /\*{1,3}(?=\S)|(?<=\S)\*{1,3}/g;
const STRUCK = /~~(?=\S)|(?<=\S)~~/g;
/** Stands for what must stay as it is while the marks are taken away. A private character: no document has a use for it. */
const KEPT = '\uE0F0';

export function plainHeading(text: string): string {
  const kept: string[] = [];
  const keep = (what: string) => {
    kept.push(what);
    return `${KEPT}${kept.length - 1}${KEPT}`;
  };
  return text
    .replaceAll(KEPT, '')
    .replace(CODE_SPAN, (_all, _ticks: string, code: string) => keep(code))
    .replace(ESCAPED, (_all, mark: string) => keep(mark))
    .replace(LINK, '$1')
    .replace(UNDERSCORES, '')
    .replace(STARS, '')
    .replace(STRUCK, '')
    .replace(new RegExp(`${KEPT}(\\d+)${KEPT}`, 'g'), (_all, n: string) => kept[Number(n)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}
