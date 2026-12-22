/**
 * LNG-3: reads one acceptance criterion written in German or French, with the keywords of its language
 * (`ears-languages.ts`). English keeps its own parser in `ears.ts`.
 *
 * Both linters (`lintEarsRequirements` in `ears.ts`, `lintEars` in `grammar/spec/ears.ts`) word what this one reader
 * found, so they never disagree on a German or French criterion.
 *
 * What differs from English:
 * - German puts the verb before the subject after a clause: "WENN der Kunde bestellt, MUSS das System eine Bestätigung
 *   senden". The subject is then read after MUSS: an article, its adjectives and the noun, which has a capital letter.
 * - "Not" stands far from the verb in German ("DARF das System die Zahlung NICHT annehmen") and around it in French
 *   ("le système NE DOIT PAS accepter le paiement"). MUSS … NICHT says "need not", so it is refused.
 * - A comma before the main clause is enough: DANN and ALORS may be left out.
 * - In a criterion whose MUSS or DOIT is in capitals, only keywords in capitals count: "wenn" and "si" are ordinary
 *   words of a sentence too. French "le SI" (the information system) is not the keyword SI.
 */
import { EARS_LANGUAGES, plainWords, type EarsPatternId, type TranslatedLanguage } from './ears-languages.ts';
import type { EarsStatement } from './ears.ts';

type Clause = 'while' | 'when' | 'if' | 'where';
type Keyword = Clause | 'then';

/** Why a criterion is not in the form. */
export type EarsProblem =
  /** No MUSS or DOIT; `word` is what stands there instead (`sollte`). */
  | { kind: 'no_shall'; word?: string }
  /** DARF without NICHT allows something, MUSS NICHT and NE DOIT without PAS say something else than SHALL NOT. */
  | { kind: 'negation'; word: string }
  | { kind: 'two_shalls'; count: number }
  /** The clauses are not in the order the form has; `detail` completes "…, but …". */
  | { kind: 'order'; detail: string };

export interface EarsReading {
  statement: EarsStatement | null;
  problem: EarsProblem | null;
  /** Every keyword is in capitals. */
  strict: boolean;
}

const START = '(?<![\\p{L}\\p{M}\\p{N}_-])';
const END = '(?![\\p{L}\\p{M}\\p{N}_-])';
const LETTERS = "[\\p{L}\\p{M}\\p{N}][\\p{L}\\p{M}\\p{N}'’_-]*";

/** A keyword as an expression: any space between its words, either apostrophe, `ẞ` for `SS`; after an apostrophe a word follows. */
function keywordSource(keyword: string): string {
  const source = keyword.replace(/ /g, '\\s+').replace(/'/g, "['’]").replace(/MUSS/, 'MU(?:SS|ß)').replace('LÀ', 'L[ÀA]');
  return keyword.endsWith("'") ? `${START}${source}(?=[\\p{L}\\p{N}<"«])` : `${START}${source}${END}`;
}

interface Reader {
  shall: RegExp;
  weak: RegExp;
  keyword: RegExp;
  keywords: ReadonlyArray<{ clause: Keyword; read: RegExp }>;
  article: RegExp;
}

const readers = new Map<TranslatedLanguage, Reader>();

function readerOf(language: TranslatedLanguage): Reader {
  let reader = readers.get(language);
  if (reader) return reader;
  const { keywords, weakModals, articles } = EARS_LANGUAGES[language];
  const clauses: Keyword[] = ['while', 'when', 'if', 'where', 'then'];
  // the longest first, so `LORSQU'` is not read as another keyword's start
  const all = clauses.flatMap((clause) => keywords[clause].map((text) => ({ clause, text }))).sort((a, b) => b.text.length - a.text.length);
  reader = {
    shall: new RegExp(keywords.shall.map(keywordSource).join('|'), 'giu'),
    weak: new RegExp(weakModals.map(keywordSource).join('|'), 'iu'),
    keyword: new RegExp(all.map(({ text }) => `(?:${keywordSource(text)})`).join('|'), 'giu'),
    keywords: all.map(({ clause, text }) => ({ clause, read: new RegExp(`^(?:${text.replace(/ /g, '\\s+').replace(/'/g, "['’]").replace('LÀ', 'L[ÀA]')})$`, 'iu') })),
    article: new RegExp(`^(?:${articles.map((a) => (a.endsWith("'") ? `${a.slice(0, -1)}['’]` : `${a}(?=\\s)`)).join('|')})`, 'iu'),
  };
  readers.set(language, reader);
  return reader;
}

/** In capitals; `ß` has none that people type, so `MUß` counts. */
const inCapitals = (text: string) => text.replace(/ß/g, '') === text.replace(/ß/g, '').toUpperCase() && /\p{Lu}/u.test(text);

/** French: "le SI", "du SI": the information system, not the keyword. */
const NOUN_BEFORE_SI = /(?:^|\s)(?:le|du|au|un|ce|son|leur|notre|votre|des|les|aux)\s+$/iu;

interface Mark {
  clause: Keyword;
  text: string;
  index: number;
}

function marksIn(text: string, language: TranslatedLanguage, capitalsOnly: boolean, atStart: boolean): Mark[] {
  const reader = readerOf(language);
  const marks: Mark[] = [];
  for (const m of text.matchAll(reader.keyword)) {
    const written = m[0];
    const before = text.slice(0, m.index);
    if (language === 'fr' && /^s['’]?i?$/iu.test(written) && NOUN_BEFORE_SI.test(before)) continue;
    const opens = (atStart && before.trim() === '') || (!capitalsOnly && /,\s*$/.test(before));
    if (!opens && !inCapitals(written)) continue;
    marks.push({ clause: reader.keywords.find((k) => k.read.test(written))!.clause, text: written, index: m.index });
  }
  return marks;
}

/** `s'` before `il` is `si`; alone (`s'inscrit`) it is a verb's. */
const FRENCH_SI_ELIDED = /^['’]?ils?(?![\p{L}])/iu;

interface Subject {
  subject: string;
  rest: string;
}

const PLACEHOLDER = /^<[^<>]+>/;
const GERMAN_PRONOUN = new RegExp(`^(?:er|sie|es|man|dies|jener|jene)${END}`, 'iu');
const GERMAN_NOUN = new RegExp(`^(?:\\p{Ll}[\\p{L}\\p{M}-]*\\s+){0,4}?["„«]?[\\p{Lu}\\p{N}][\\p{L}\\p{M}\\p{N}_.-]*["“»]?`, 'u');
const FIRST_WORD = new RegExp(`^${LETTERS}`, 'u');

/** The subject that opens a German main clause after its verb: a placeholder, a pronoun, an article with its noun, or a name. */
function germanSubject(text: string): Subject | null {
  const cut = (length: number): Subject => ({ subject: text.slice(0, length).trim(), rest: text.slice(length).trim() });
  const placeholder = PLACEHOLDER.exec(text);
  if (placeholder) return cut(placeholder[0].length);
  const article = readerOf('de').article.exec(text);
  if (article) {
    const after = article[0].length + /^\s*/.exec(text.slice(article[0].length))![0].length;
    const inner = PLACEHOLDER.exec(text.slice(after)) ?? GERMAN_NOUN.exec(text.slice(after)) ?? FIRST_WORD.exec(text.slice(after));
    return inner ? cut(after + inner[0].length) : null;
  }
  const pronoun = GERMAN_PRONOUN.exec(text);
  if (pronoun) return cut(pronoun[0].length);
  // a name or a plural without an article: "MÜSSEN andere Benutzer …", "MUSS PayNow …"
  const name = /^(?:\p{Ll}+e\s+)?["„«]?[\p{Lu}\p{N}][\p{L}\p{M}\p{N}_.-]*["“»]?/u.exec(text);
  return name ? cut(name[0].length) : null;
}

/** Whether a text looks like the subject of a sentence: a placeholder, an article, a pronoun or a name, in few words. */
function isSubject(text: string, language: TranslatedLanguage): boolean {
  if (!text || text.split(' ').length > 6) return false;
  if (PLACEHOLDER.test(text) || readerOf(language).article.test(text)) return true;
  if (language === 'de') return GERMAN_PRONOUN.test(text) || /^\p{Lu}/u.test(text);
  return /^(?:il|elle|ils|elles|on|cela|ceci|ça)(?![\p{L}])/iu.test(text) || /^\p{Lu}/u.test(text);
}

const FRENCH_TRAILING_SUBJECT = /^(.*\S)\s+((?:(?:les?|la|une?|chaque|cett?e?|ces)\s+|l['’])[^\s,]+(?:\s+[^\s,]+)?)$/iu;

const NOT_DE = new RegExp(`${START}(?:nicht|niemals|nie)${END}`, 'giu');
const NO_DE = new RegExp(`${START}kein(?:e[rsnm]?)?${END}`, 'iu');
const NOT_FR = /^(?:pas|jamais|plus)(?![\p{L}])\s*/iu;
const NONE_FR = new RegExp(`${START}(?:aucune?|jamais|rien|personne)${END}`, 'iu');

const refused = (problem: EarsProblem): EarsReading => ({ statement: null, problem, strict: false });

/** A list of the clauses' keywords in their order, for the messages. */
function orderOf(language: TranslatedLanguage): string {
  const { keywords } = EARS_LANGUAGES[language];
  return `${keywords.while[0]}, then ${keywords.when[0]} or ${keywords.if[0]}`;
}

function readAt(text: string, shall: { index: number; text: string }, language: TranslatedLanguage, capitalsOnly: boolean): EarsReading {
  const { keywords } = EARS_LANGUAGES[language];
  const head = text.slice(0, shall.index).trim();
  let tail = text.slice(shall.index + shall.text.length).trim();
  const order = (detail: string) => refused({ kind: 'order', detail });

  let marks = marksIn(head, language, capitalsOnly, true);
  if (language === 'fr') marks = marks.filter((m) => !/^s['’]$/iu.test(m.text) || FRENCH_SI_ELIDED.test(head.slice(m.index + 1)));
  const late = marksIn(tail, language, true, false).filter((m) => !/^s['’]$/iu.test(m.text) || FRENCH_SI_ELIDED.test(tail.slice(m.index + 1)));
  if (late.length > 0) return order(`${late[0]!.text} comes after ${shall.text}`);
  if (marks.length > 0 && marks[0]!.index !== 0) return order(`there is text before ${marks[0]!.text}`);

  const clauses: Partial<Record<Clause, string>> = {};
  const seen: Clause[] = [];
  let before = marks.length === 0 ? head : '';
  let hasThen = false;
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]!;
    const body = head
      .slice(mark.index + mark.text.length, marks[i + 1]?.index ?? head.length)
      .trim()
      .replace(/,$/, '')
      .trim();
    if (mark.clause === 'then') {
      if (hasThen || i === 0) return order(i === 0 ? `it starts with ${mark.text}` : `${mark.text} is there twice`);
      hasThen = true;
      before = body;
      continue;
    }
    if (hasThen) return order(`${mark.text} comes after ${keywords.then[0]}`);
    if (clauses[mark.clause] !== undefined) return order(`${mark.text} is there twice`);
    clauses[mark.clause] = body;
    seen.push(mark.clause);
  }

  // the "NE" of a French negation stands before the verb
  let negative = false;
  const ne = language === 'fr' ? /(?:^|\s)(?:ne|n['’])$/iu.exec(marks.length > 0 && !hasThen ? clauses[seen[seen.length - 1]!]! : before) : null;
  if (ne) {
    if (marks.length > 0 && !hasThen) clauses[seen[seen.length - 1]!] = clauses[seen[seen.length - 1]!]!.slice(0, ne.index).trim();
    else before = before.slice(0, ne.index).trim();
  }

  // the subject: before the verb (after THEN, or after the last clause's comma), or in German after it
  let subject = before;
  if (marks.length > 0 && !hasThen) {
    const last = seen[seen.length - 1]!;
    const clause = clauses[last]!;
    const comma = clause.lastIndexOf(',');
    const after = comma === -1 ? '' : clause.slice(comma + 1).trim();
    if (language === 'de') {
      // "WENN x, das System MUSS" has its subject before the verb; else it follows
      if (after && isSubject(after, language) && !germanSubject(tail)) {
        clauses[last] = clause.slice(0, comma).trim();
        subject = after;
      }
    } else if (after && isSubject(after, language)) {
      clauses[last] = clause.slice(0, comma).trim();
      subject = after;
    } else {
      const trailing = FRENCH_TRAILING_SUBJECT.exec(clause);
      if (trailing) {
        clauses[last] = trailing[1]!.replace(/,$/, '').trim();
        subject = trailing[2]!;
      } else if (after && after.split(' ').length <= 6) {
        clauses[last] = clause.slice(0, comma).trim();
        subject = after;
      }
    }
  }
  if (!subject && language === 'de' && marks.length > 0) {
    const found = germanSubject(tail);
    if (found) {
      subject = found.subject;
      tail = found.rest;
    }
  }
  if (!subject) return order(`nothing names the system ${language === 'de' && marks.length > 0 ? 'after' : 'before'} ${shall.text}`);
  if (marks.length === 0 && !PLACEHOLDER.test(subject) && subject.split(' ').length > 6) return order(`the text before ${shall.text} is not the name of a system`);
  const empty = seen.find((clause) => !clauses[clause]);
  if (empty) return order(`nothing follows ${marks.find((m) => m.clause === empty)!.text}`);

  // SHALL NOT
  if (language === 'de') {
    const may = /^d/iu.test(shall.text);
    const nots = [...tail.matchAll(NOT_DE)];
    const not = nots.filter((m) => inCapitals(m[0])).at(-1) ?? nots.at(-1);
    if (may) {
      negative = Boolean(not) || NO_DE.test(tail) || NO_DE.test(subject.split(' ')[0]!);
      if (!negative) return refused({ kind: 'negation', word: shall.text });
      if (not) tail = `${tail.slice(0, not.index)} ${tail.slice(not.index + not[0].length)}`.replace(/\s+/g, ' ').trim();
    } else if (not && (not.index === 0 || inCapitals(not[0]))) {
      return refused({ kind: 'negation', word: `${shall.text} … ${not[0]}` });
    }
  } else {
    const not = NOT_FR.exec(tail);
    if (not) {
      negative = true;
      tail = tail.slice(not[0].length);
    } else if (ne) {
      if (!NONE_FR.test(tail)) return refused({ kind: 'negation', word: `${ne[0].trim()} ${shall.text}` });
      negative = true;
    }
  }
  if (!tail) return order(`no response follows ${shall.text}`);

  // the order of the clauses
  const at = (clause: Clause) => seen.indexOf(clause);
  if (at('if') !== -1 && (at('when') !== -1 || at('where') !== -1)) {
    return order(`${keywords.if[0]} stands beside ${keywords[at('when') !== -1 ? 'when' : 'where'][0]}`);
  }
  const trigger = at('when') !== -1 ? at('when') : at('if');
  if (at('while') !== -1 && trigger !== -1 && trigger < at('while')) return order(`the order is ${orderOf(language)}`);

  let pattern: EarsPatternId = 'ubiquitous';
  if (seen.length > 1) pattern = 'complex';
  else if (seen[0] === 'if') pattern = 'unwanted';
  else if (seen[0] === 'when') pattern = 'event';
  else if (seen[0] === 'while') pattern = 'state';
  else if (seen[0] === 'where') pattern = 'optional';

  return {
    statement: {
      pattern,
      ...(clauses.while !== undefined ? { state: clauses.while } : {}),
      ...(clauses.when !== undefined ? { trigger: clauses.when } : {}),
      ...(clauses.if !== undefined ? { condition: clauses.if } : {}),
      ...(clauses.where !== undefined ? { feature: clauses.where } : {}),
      system: subject,
      response: tail,
      negative,
    },
    problem: null,
    strict: inCapitals(shall.text) && marks.every((m) => inCapitals(m.text)) && (!ne || inCapitals(ne[0].trim())),
  };
}

/** Emphasis and code marks are not part of a criterion's words. */
const withoutMarks = (text: string) => text.replace(/`([^`]*)`/g, '$1').replace(/\*\*|__/g, '');

/** Reads one German or French criterion. */
export function readTranslatedEars(raw: string, language: TranslatedLanguage): EarsReading {
  const text = plainWords(withoutMarks(raw)).replace(/[.;]$/, '').trim();
  const { shall, weak } = readerOf(language);
  const found = [...text.matchAll(shall)].map((m) => ({ index: m.index, text: m[0] }));
  const capitals = found.filter((m) => inCapitals(m.text));
  if (found.length === 0) {
    const word = weak.exec(text)?.[0];
    return refused({ kind: 'no_shall', ...(word ? { word } : {}) });
  }
  if (capitals.length > 1) return refused({ kind: 'two_shalls', count: capitals.length });
  if (capitals.length === 1) return readAt(text, capitals[0]!, language, true);
  // all in small letters: the main verb is the last one that gives a sentence ("wenn der Kunde zahlen muss, muss das System …")
  let first: EarsReading | null = null;
  for (const candidate of [...found].reverse()) {
    const reading = readAt(text, candidate, language, false);
    if (reading.statement) return reading;
    first ??= reading;
  }
  return first!;
}
