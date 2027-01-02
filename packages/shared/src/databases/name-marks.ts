/**
 * A name in a sentence, between the quotation marks that the language has for it. Without them nobody sees where the name ends: "Nobody has explained State and Cancelled on of "Invoice"".
 * Browser-safe: no Node imports.
 */
/** In French the blank inside them never ends a line: the closing mark would stand alone at the start of the next one. */
const MARKS: Readonly<Record<string, readonly [string, string]>> = { ja: ['「', '」'], de: ['„', '“'], fr: ['«\u00a0', '\u00a0»'], es: ['«', '»'], it: ['«', '»'] };
/** `pt` of `pt-BR`. Before i18next has started there is no language, and the formats of the browser take that too. */
const shortOf = (language: string | undefined): string => language?.slice(0, 2) ?? '';
const marksOf = (language: string): readonly [string, string] => MARKS[shortOf(language)] ?? ['“', '”'];

export function marked(name: string, language: string): string {
  const [open, close] = marksOf(language);
  return `${open}${name}${close}`;
}
export const markedList = (names: readonly string[], language: string, type: 'conjunction' | 'disjunction' = 'conjunction'): string =>
  new Intl.ListFormat(language, { type }).format(names.map((name) => marked(name, language)));
/** For a sentence that has the marks itself, for one name: `State” and “Cancelled on`. */
export function markedWithin(names: readonly string[], language: string): string {
  const [open, close] = marksOf(language);
  return markedList(names, language).slice(open.length, -close.length);
}

/** A sentence in which a line ends only where it may. French writes a blank before `: ; ? !` and inside of « », and the sign never stands alone at the start of a line. */
export const unbroken = (sentence: string, language: string): string =>
  (shortOf(language) === 'fr' ? sentence.replace(/« /g, '«\u00a0').replace(/ (?=[»:;?!](?:[\s\u00a0.,)]|$))/g, '\u00a0') : sentence);
