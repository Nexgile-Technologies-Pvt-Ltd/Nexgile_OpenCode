/**
 * Where a document says of a word of the company map something else than the map does (USE-5, docs/specs/terms.md#when-a-requirement-says-something-else): "an active customer (an order in the last
 * 12 months)" beside 90 days there, "turnover with VAT" beside turnover without it.
 *
 * - Only what a sentence says about the word is compared, never everything that stands in the same sentence: "pay back an active customer within 5 days" says nothing about who is one. What says it is a
 *   bracket behind the word, "is a", "means", "that is", a rule that counts somebody as one or calls whoever does something one, the terminology of the document, and the words beside the name of a number.
 * - Whether two of them differ is the caller's `compare` (`compareTexts` of the company map), which answers only where a program can tell: other amounts, net beside gross, with beside without. The rest
 *   is for the agent's "Analyze requirements", or for a person.
 *
 * Pure and browser-safe.
 */
import { entryOfTerm } from './map-words.ts';
import { termKey, termPlacesIn, terminologyEntries, type Term } from './terms.ts';

/** What of `second` says something else than `first`; null: a program cannot tell, or they say the same. */
export type CompareMeanings = (first: string, second: string) => string | null;

export interface MapMeaningDifference {
  /** `word/active-customer` */
  entry: string;
  /** What the map calls it. */
  term: string;
  /** What the map says of it. */
  meaning: string;
  /** The words of the document that say something else. */
  by: string;
  /** 1-based, and the 1-based column and length of those words, or of the word of the map. */
  line: number;
  column: number;
  length: number;
}

/** So many are told of one document. */
export const MAX_MAP_MEANING_DIFFERENCES = 100;

const QUOTE = '["“”„»«*_`]*';
const SOMEBODY = "(?:an?|one|those|the|someone|somebody|anyone|anybody|who|whoever|every(?:one|body)?|each|any|all|only|defined as|counted as|ein(?:e[rnms]?)?|wer|der|die|das|jede[rnms]?|jemand|alle|nur|une?|celui|celle|ceux|les?|la|tou(?:t|te|s|tes)|quiconque)";
/** What follows the word says what it means. The first group is that. */
const SAID_BEHIND: readonly RegExp[] = [
  new RegExp(`^${QUOTE}\\s*\\(([^()]{3,400})\\)`, 'iu'),
  new RegExp(`^${QUOTE}\\s+(?:is|are|ist|sind|gilt|gelten|est|sont)\\s+((?:${SOMEBODY})\\s.{3,400})`, 'iu'),
  new RegExp(`^${QUOTE}\\s+(?:means?|stands? for|refers? to|counts? as|bedeute[nt]|hei(?:ß|ss)(?:t|en)|mein(?:t|en)|bezeichne[nt]|signifie(?:nt)?|désigne(?:nt)?)\\s+(.{3,400})`, 'iu'),
  new RegExp(`^${QUOTE}\\s*[,:–—-]\\s*(?:that is|i\\.\\s?e\\.|meaning|which means|in other words|d\\.\\s?h\\.|das hei(?:ß|ss)t|sprich|c['’]est[- ]à[- ]dire|c\\.-à-d\\.)[,:]?\\s+(.{3,400})`, 'iu'),
];
/** "counts somebody as an active customer when …": the whole sentence says it. */
const AS_ONE = new RegExp(`(?<!\\p{L})(?:as|als|comme)\\s+(?:(?:an?|the|eine[nrms]?|ein|une?)\\s+)?${QUOTE}$`, 'iu');
/** "calls an active customer whoever …": what follows says it. */
const CALLED = /(?<!\p{L})(?:call|name|term|nenn|bezeichne|appel)\p{L}*\s[^.!?;]{0,40}$/iu;
const WHOEVER = /^["“”„»«*_`]*,?\s+((?:whoever|(?:any|every)(?:one|body)\s+(?:who|with)|wer|jede[rn]?,?\s+de[rn]|quiconque|celui\s+qui|ceux\s+qui)\s.{3,400})/iu;
const COUNTS = /(?<!\p{L})(?:count|treat|regard|consider|class|mark|rate|see|gilt|gelten|zähl|führ|behand|betracht|wert|stuf|compt|consid|trait|class)\p{L}*/iu;
/** A time in which the system answers says nothing about a word of the company. */
const ANSWER_TIME = /(?<![\p{L}\p{N}])(?:within|in under|in less than|in|after|innerhalb von|binnen|nach|en moins de|sous)\s+\p{N}[\p{N}.,]*\s*(?:ms|milliseconds?|s|sec(?:onds?)?|min(?:utes?)?|millisekunden?|sekunden?|minuten?|secondes?)(?!\p{L})/giu;
const SENTENCE_END = /(?<=[^\s.]{2}|\p{N})[.!?;](?=\s|$)/u;

/** The sentence around a place, cut at what ends one. */
function sentenceAround(text: string, from: number, to: number): { text: string; from: number; to: number } {
  let start = 0;
  for (const found of text.slice(0, from).matchAll(/(?<=[^\s.]{2}|\p{N})[.!?;]\s+/gu)) start = found.index + found[0].length;
  const end = SENTENCE_END.exec(text.slice(to));
  return { text: text.slice(start, end ? to + end.index : text.length), from: from - start, to: to - start };
}

/** What the sentence says that the word between `from` and `to` means. Empty: it only uses the word. */
function saidOf(whole: string, from: number, to: number, isNumber: boolean): string[] {
  const { text, ...at } = sentenceAround(whole, from, to);
  const [before, behind] = [text.slice(0, at.from), text.slice(at.to)];
  const said = SAID_BEHIND.flatMap((form) => form.exec(behind)?.[1] ?? []);
  if (said.length === 0 && AS_ONE.test(before) && COUNTS.test(before)) said.push(`${before} ${behind}`);
  const whoever = said.length === 0 && CALLED.test(before) ? WHOEVER.exec(behind)?.[1] : undefined;
  if (whoever) said.push(whoever);
  if (said.length === 0 && isNumber) {
    // what stands right beside the name of a number: "gross turnover", "turnover with VAT". An amount there is its target, or the day that it is for
    const left = /(?:[\p{L}-]+\s+){0,2}$/u.exec(before.slice(-200))?.[0] ?? '';
    const right = /^(?:(?!\s(?:and|or|und|oder|et|ou|shall|should|must|soll(?:en)?|muss|müssen|doit)\s)[^,;:.!?\p{N}]){0,60}/iu.exec(behind)?.[0] ?? '';
    said.push(`${left} ${right}`);
  }
  return said.map((one) => one.replace(ANSWER_TIME, ' '));
}

/** What the document says otherwise than the map. `terms`: `termsOfMap`, with the project's own in front of them, whose words are not the map's there. */
export function mapMeaningDifferences(markdown: string, terms: readonly Term[], compare: CompareMeanings): MapMeaningDifference[] {
  const byId = new Map<string, Term>();
  const byName = new Map<string, Term>();
  for (const term of terms) {
    if (entryOfTerm(term.id) !== null && !byId.has(term.id)) byId.set(term.id, term);
    for (const name of [term.term, ...term.allowed]) if (!byName.has(termKey(name))) byName.set(termKey(name), term);
  }
  if (byId.size === 0) return [];
  const found: MapMeaningDifference[] = [];
  const seen = new Set<string>();
  const tell = (term: Term, by: string, line: number, place: { text: string; from: number; length: number }) => {
    const key = JSON.stringify([term.id, line, by]);
    if (seen.has(key) || found.length >= MAX_MAP_MEANING_DIFFERENCES) return;
    seen.add(key);
    const at = place.text.indexOf(by);
    found.push({ entry: entryOfTerm(term.id)!, term: nameOf(term), meaning: term.meaning, by, line, column: (at < 0 ? place.from : at) + 1, length: at < 0 ? place.length : by.length });
  };
  const lines = markdown.replace(/^\ufeff/, '').split(/\r?\n/);
  const defined = new Set<number>();
  for (const entry of terminologyEntries(markdown)) {
    const term = byName.get(termKey(entry.term));
    if (!term || !byId.has(term.id) || !term.meaning) continue;
    defined.add(entry.line);
    const by = compare(term.meaning, entry.meaning);
    if (by !== null) tell(term, by, entry.line, { text: lines[entry.line - 1]!, from: entry.column - 1, length: entry.length });
  }
  for (const { line, text, places } of termPlacesIn(markdown, terms)) {
    if (defined.has(line)) continue;
    // a sentence that goes on in the next line of its paragraph
    const next = lines[line] ?? '';
    const whole = NEW_BLOCK.test(next) ? text : `${text} ${next.trim()}`;
    for (const { termId, from, to } of places) {
      const term = byId.get(termId);
      if (!term?.meaning) continue;
      for (const said of saidOf(whole, from, to, termId.startsWith('map:number/'))) {
        const by = compare(term.meaning, said);
        if (by !== null) tell(term, by, line, { text, from, length: to - from });
      }
    }
  }
  return found.sort((a, b) => a.line - b.line || a.column - b.column);
}
const nameOf = (term: Term): string => term.shown ?? term.term;
/** A line that begins something new, and does not go on with the sentence before it. */
const NEW_BLOCK = /^\s*(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|\||$)/;
