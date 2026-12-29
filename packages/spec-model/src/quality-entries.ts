/**
 * SCP-5: what is done with the catalogue's entries (`quality-catalogue.ts`): the sentence of an entry with its blanks
 * filled in, an organisation's own entries joined with the product's, and what is wrong with an entry somebody wrote.
 * The app, platform-api and the agent's tools all use these, so a sentence is the same wherever it is made. Pure.
 */
import { analyzeRequirements } from './analyze.ts';
import { EARS_LANGUAGES, SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { parseRequirementsMd } from './ears.ts';
import {
  QUALITY_CATALOGUE,
  QUALITY_SYSTEM_NAMES,
  QUALITY_SYSTEMS,
  QUALITY_TOPICS,
  type QualityBlank,
  type QualityEntry,
  type QualitySystem,
  type QualityUsual,
} from './quality-catalogue.ts';
import { oneLine } from './quality-note.ts';

/** The most characters of a text somebody writes into a blank. */
export const QUALITY_ANSWER_MAX_CHARS = 200;
/** Of the measurement's name and of the reason why something is not relevant. */
export const QUALITY_PROOF_MAX_CHARS = 200;
export const QUALITY_REASON_MAX_CHARS = 500;

// ---------------------------------------------------------------------------
// Filling a sentence
// ---------------------------------------------------------------------------

export type QualityAnswerProblem =
  | 'empty'
  | 'too_long'
  | 'not_a_number'
  | 'too_small'
  | 'too_large'
  | 'not_a_time'
  /** `{`, `}`, `<` or `>`: they are the marks of blanks and placeholders. */
  | 'marks';

const GROUPED: Readonly<Record<SpecLanguage, RegExp>> = {
  en: /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/,
  de: /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/,
  fr: /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:,\d+)?$/,
};

/**
 * A number as somebody of this language types it (`1,200.5`, `1.200,5`, `1 200,5`), or null. In German `1.200` is one
 * thousand two hundred, as it is written there; `99.9` is read as a decimal in every language.
 */
export function readQualityNumber(text: string, language: SpecLanguage): number | null {
  const t = text.trim();
  if (GROUPED[language].test(t)) {
    const plain = language === 'en' ? t.replace(/,/g, '') : t.replace(language === 'de' ? /\./g : /[ \u00a0\u202f]/g, '').replace(',', '.');
    return Number(plain);
  }
  if (!/^\d+(?:[.,]\d+)?$/.test(t)) return null;
  // "1,2" is no English number: whether 12, 1.2 or 1,200 is meant is not ours to guess
  if (language === 'en' && t.includes(',')) return null;
  return Number(t.replace(',', '.'));
}

/** A number as a sentence of this language writes it: thousands apart from 10,000 on. */
export function writeQualityNumber(value: number, language: SpecLanguage): string {
  const [whole, part] = plainNumber(value).split('.') as [string, string | undefined];
  const mark = language === 'en' ? ',' : language === 'de' ? '.' : '\u00a0';
  const grouped = whole.length < 5 ? whole : whole.replace(/\B(?=(?:\d{3})+$)/g, mark);
  return part === undefined ? grouped : `${grouped}${language === 'en' ? '.' : ','}${part}`;
}

/** Never `1e-7`: the digits of the number. */
function plainNumber(value: number): string {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

/** What is wrong with an answer, or null. */
export function qualityAnswerProblem(blank: QualityBlank, answer: string | undefined, language: SpecLanguage): QualityAnswerProblem | null {
  const text = oneLine(answer ?? '');
  if (!text) return 'empty';
  if (text.length > QUALITY_ANSWER_MAX_CHARS) return 'too_long';
  if (blank.kind === 'time') return /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(text) ? null : 'not_a_time';
  if (blank.kind === 'number') {
    const value = readQualityNumber(text, language);
    if (value === null || !Number.isFinite(value)) return 'not_a_number';
    if (value < (blank.min ?? 0)) return 'too_small';
    if (blank.max !== undefined && value > blank.max) return 'too_large';
    return null;
  }
  return /[{}<>]/.test(text) ? 'marks' : null;
}

export interface FilledSentence {
  /** The criterion; a blank without a good answer stays `<What it asks for>`. */
  text: string;
  /** What is wrong, by blank. */
  problems: Partial<Record<string, QualityAnswerProblem>>;
}

export interface QualityFill {
  language: SpecLanguage;
  /** The answers by blank. */
  answers: Readonly<Record<string, string | undefined>>;
  /** What the system is called; in German and French with its article (`der Shop`). */
  called: string;
}

/** The name of the system without an English article, which the sentence has already. */
export function calledInSentence(called: string, language: SpecLanguage): string {
  const name = oneLine(called).replace(/[{}<>]/g, '');
  return language === 'en' ? name.replace(/^the\s+(?=\S)/i, '') : name;
}

/** An entry's sentence in a language with its blanks filled, or null when the entry has none in that language. */
export function fillQualitySentence(entry: Pick<QualityEntry, 'sentence' | 'blanks'>, fill: QualityFill): FilledSentence | null {
  const sentence = entry.sentence[fill.language];
  if (!sentence) return null;
  const problems: FilledSentence['problems'] = {};
  const values = new Map<string, string>([['system', calledInSentence(fill.called, fill.language) || `<${EARS_LANGUAGES[fill.language].parts.system.replace(/[<>]/g, '')}>`]]);
  for (const blank of entry.blanks) {
    const answer = fill.answers[blank.id];
    const problem = qualityAnswerProblem(blank, answer, fill.language);
    if (problem) problems[blank.id] = problem;
    const text = oneLine(answer ?? '');
    values.set(blank.id, problem ? `<${blank.label.replace(/[<>]/g, '')}>` : blank.kind === 'number' ? writeQualityNumber(readQualityNumber(text, fill.language)!, fill.language) : text.replace(/[.;,]$/, ''));
  }
  // (a replacer function: `$&` in a person's text is text)
  const out = sentence.replace(/\{([a-z][a-z0-9_]*)\}/g, (whole, id: string) => values.get(id) ?? whole);
  return { text: out.charAt(0).toUpperCase() + out.slice(1), problems };
}

/** The example of a blank in a language, else in the first one it has. */
export function exampleOfBlank(blank: QualityBlank, language: SpecLanguage): string {
  if (typeof blank.example === 'string') {
    if (blank.kind !== 'number') return blank.example;
    const value = readQualityNumber(blank.example, 'en');
    return value === null ? blank.example : writeQualityNumber(value, language);
  }
  return blank.example[language] ?? Object.values(blank.example)[0] ?? '';
}

/** An entry's sentence with the example of each blank. */
export function exampleSentence(entry: QualityEntry, language: SpecLanguage, system: QualitySystem = entry.systems[0] ?? 'web_shop'): string | null {
  const answers = Object.fromEntries(entry.blanks.map((b) => [b.id, exampleOfBlank(b, language)]));
  return fillQualitySentence(entry, { language, answers, called: QUALITY_SYSTEM_NAMES[system].called[language] })?.text ?? null;
}

/** What the usual values of an entry are for a kind of system. */
export function usualFor(entry: Pick<QualityEntry, 'usual'>, system: QualitySystem | null): QualityUsual[] {
  return entry.usual.filter((u) => !u.systems || system === null || u.systems.includes(system));
}

/** The kind of system a document names (`Web shop`, `Webshop`, `Boutique en ligne`), or null. */
export function qualitySystemNamed(name: string): QualitySystem | null {
  const wanted = oneLine(name).replace(/[.]$/, '').toLowerCase();
  return QUALITY_SYSTEMS.find((id) => Object.values(QUALITY_SYSTEM_NAMES[id].name).some((n) => n.toLowerCase() === wanted)) ?? null;
}

/** The entry a target's or a "Not relevant" name means, whatever language it is written in. */
export function qualityEntryNamed<T extends Pick<QualityEntry, 'name'>>(entries: readonly T[], name: string): T | null {
  const wanted = oneLine(name).toLowerCase();
  return entries.find((e) => Object.values(e.name).some((n) => n.toLowerCase() === wanted)) ?? null;
}

// ---------------------------------------------------------------------------
// An organisation's entries
// ---------------------------------------------------------------------------

/** What an organisation changed about one entry: hidden, or its own words instead of the product's (or an entry of its own). */
export interface QualityEntryChange {
  entryId: string;
  hidden: boolean;
  /** Null: only hidden or shown, the product's words stay. */
  entry: Omit<QualityEntry, 'id'> | null;
}

export interface OrgQualityEntry extends QualityEntry {
  /** `product`: as it comes; `changed`: the organisation's words for a product entry; `own`: its own entry. */
  origin: 'product' | 'changed' | 'own';
  hidden: boolean;
}

const topicOrder = new Map(QUALITY_TOPICS.map((topic, i) => [topic, i]));

/** The catalogue as an organisation sees it, in the order of the topics; its own entries come last in theirs. */
export function organisationCatalogue(changes: readonly QualityEntryChange[], catalogue: readonly QualityEntry[] = QUALITY_CATALOGUE): OrgQualityEntry[] {
  const byId = new Map(changes.map((c) => [c.entryId, c]));
  const out: OrgQualityEntry[] = catalogue.map((entry) => {
    const change = byId.get(entry.id);
    byId.delete(entry.id);
    return { ...entry, ...(change?.entry ?? {}), id: entry.id, origin: change?.entry ? 'changed' : 'product', hidden: change?.hidden ?? false };
  });
  for (const change of byId.values()) if (change.entry) out.push({ ...change.entry, id: change.entryId, origin: 'own', hidden: change.hidden });
  return out.map((entry, i) => ({ entry, i })).sort((a, b) => topicOrder.get(a.entry.topic)! - topicOrder.get(b.entry.topic)! || a.i - b.i).map(({ entry }) => entry);
}

/** The entries to answer for a kind of system in a language; `leftOut`: how many have no sentence in it. */
export function questionsFor(entries: readonly OrgQualityEntry[], system: QualitySystem, language: SpecLanguage): { entries: OrgQualityEntry[]; leftOut: number } {
  const relevant = entries.filter((e) => !e.hidden && e.systems.includes(system));
  const written = relevant.filter((e) => e.sentence[language] && e.name[language]);
  return { entries: written, leftOut: relevant.length - written.length };
}

// ---------------------------------------------------------------------------
// Answers to the questions
// ---------------------------------------------------------------------------

/** An entry answered: its blanks, and what measures it when somebody named it. */
export interface QualityAnswer {
  entry: string;
  answers: Readonly<Record<string, string | undefined>>;
  measuredBy?: string | null;
}

/** An entry that does not matter for this system, and why. */
export interface QualityExcluded {
  entry: string;
  reason: string;
}

export interface QualityAnswerIssue {
  entry: string;
  /** The blank it is about. */
  blank?: string;
  problem: QualityAnswerProblem | 'unknown_entry' | 'unknown_blank' | 'no_sentence' | 'no_reason' | 'twice' | 'vague' | 'not_ears' | 'finding';
  /** The vague word, or what the check says in English. */
  detail?: string;
}

export interface AnsweredQuestions {
  targets: Array<{ entry: string; name: string; text: string; measuredBy: string | null }>;
  notRelevant: Array<{ entry: string; name: string; reason: string }>;
  issues: QualityAnswerIssue[];
}

/**
 * Answers made into criteria and reasons in the document's language, with what is wrong with them. A text somebody put
 * into a blank can make a sentence vague again ("fast searches"), so each filled sentence is checked like the catalogue's.
 */
export function answerQuestions(
  entries: readonly OrgQualityEntry[],
  given: { language: SpecLanguage; called: string; targets: readonly QualityAnswer[]; notRelevant: readonly QualityExcluded[] },
): AnsweredQuestions {
  const { language } = given;
  const out: AnsweredQuestions = { targets: [], notRelevant: [], issues: [] };
  const known = new Map(entries.filter((e) => !e.hidden).map((e) => [e.id, e]));
  for (const answer of given.targets) {
    const entry = known.get(answer.entry);
    const filled = entry && fillQualitySentence(entry, { language, answers: answer.answers, called: given.called });
    const name = entry?.name[language];
    if (!entry || !filled || !name) {
      out.issues.push({ entry: answer.entry, problem: entry ? 'no_sentence' : 'unknown_entry' });
      continue;
    }
    const before = out.issues.length;
    for (const blank of Object.keys(answer.answers)) if (!entry.blanks.some((b) => b.id === blank)) out.issues.push({ entry: entry.id, blank, problem: 'unknown_blank' });
    for (const blank of entry.blanks) {
      const problem = filled.problems[blank.id];
      if (problem) out.issues.push({ entry: entry.id, blank: blank.id, problem });
    }
    if (out.issues.length === before) {
      for (const p of sentenceProblems(filled.text, language)) {
        out.issues.push({ entry: entry.id, problem: p.code as 'vague' | 'not_ears' | 'finding', ...('word' in p ? { detail: p.word } : 'message' in p ? { detail: p.message } : {}) });
      }
    }
    out.targets.push({ entry: entry.id, name, text: filled.text, measuredBy: oneLine(answer.measuredBy ?? '') || null });
  }
  const excluded = new Set<string>();
  for (const { entry: id, reason } of given.notRelevant) {
    const entry = known.get(id);
    const name = entry?.name[language];
    if (!entry || !name) out.issues.push({ entry: id, problem: entry ? 'no_sentence' : 'unknown_entry' });
    // an entry is either answered or left out, once
    else if (excluded.has(id) || given.targets.some((t) => t.entry === id)) out.issues.push({ entry: id, problem: 'twice' });
    else if (!oneLine(reason)) out.issues.push({ entry: id, problem: 'no_reason' });
    else out.notRelevant.push({ entry: id, name, reason: oneLine(reason) });
    excluded.add(id);
  }
  return out;
}

// ---------------------------------------------------------------------------
// What is wrong with an entry
// ---------------------------------------------------------------------------

export const QUALITY_ENTRY_LIMITS = { name: 80, question: 300, sentence: 500, proof: 500, usual: 5, usualText: 300, sourceTitle: 200, sourceUrl: 500, blanks: 8, blankLabel: 80, blankExample: 120 } as const;

/** Why an entry somebody wrote cannot be used; `language` for what is about its words in one. */
export type QualityEntryProblem =
  | { code: 'no_sentence' }
  | { code: 'no_systems' }
  | { code: 'name_missing'; language: SpecLanguage }
  | { code: 'name_marks'; language: SpecLanguage }
  | { code: 'example_missing'; language: SpecLanguage; blank: string }
  | { code: 'example_wrong'; language: SpecLanguage; blank: string }
  | { code: 'blank_unknown'; language: SpecLanguage; blank: string }
  | { code: 'blank_unused'; language: SpecLanguage; blank: string }
  | { code: 'blank_twice'; blank: string }
  /** A brace that belongs to no blank, such as `{share of 100`. */
  | { code: 'brace_open'; language: SpecLanguage }
  | { code: 'not_ears'; language: SpecLanguage }
  | { code: 'vague'; language: SpecLanguage; word: string }
  /** What another check of the criteria says about it, in English. */
  | { code: 'finding'; language: SpecLanguage; message: string }
  | { code: 'usual_without_source' }
  | { code: 'source_not_https' };

/** What is wrong with an entry; empty: it can be used. Its sentences are filled with the examples and sent through the same checks as a requirements document. */
export function qualityEntryProblems(entry: Omit<QualityEntry, 'id'>): QualityEntryProblem[] {
  const out: QualityEntryProblem[] = [];
  const written = SPEC_LANGUAGES.filter((language) => entry.sentence[language]?.trim());
  if (written.length === 0) out.push({ code: 'no_sentence' });
  if (entry.systems.length === 0) out.push({ code: 'no_systems' });
  const ids = new Set<string>();
  for (const blank of entry.blanks) {
    if (ids.has(blank.id) || blank.id === 'system') out.push({ code: 'blank_twice', blank: blank.id });
    ids.add(blank.id);
  }
  for (const language of written) {
    const sentence = entry.sentence[language]!;
    const name = entry.name[language]?.trim();
    if (!name) out.push({ code: 'name_missing', language });
    else if (/[_*<>{}:]/.test(name)) out.push({ code: 'name_marks', language });
    const used = new Set([...sentence.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!));
    let whole = true;
    if (/[{}]/.test(sentence.replace(/\{[^{}]*\}/g, ''))) {
      out.push({ code: 'brace_open', language });
      whole = false;
    }
    for (const id of used) {
      if (id === 'system' || ids.has(id)) continue;
      out.push({ code: 'blank_unknown', language, blank: id });
      whole = false;
    }
    for (const blank of entry.blanks) {
      if (!used.has(blank.id)) out.push({ code: 'blank_unused', language, blank: blank.id });
      const example = typeof blank.example === 'string' ? blank.example : blank.example[language];
      if (!example?.trim()) {
        out.push({ code: 'example_missing', language, blank: blank.id });
        whole = false;
      } else if (qualityAnswerProblem(blank, exampleOfBlank(blank, language), language)) {
        out.push({ code: 'example_wrong', language, blank: blank.id });
        whole = false;
      }
    }
    if (!whole) continue;
    out.push(...sentenceProblems(exampleSentence({ ...entry, id: '' }, language)!, language));
  }
  for (const usual of entry.usual) {
    if (!usual.source.title.trim() || !usual.source.url.trim()) out.push({ code: 'usual_without_source' });
    else if (!/^(?=\S+$)https:\/\/[^\s/]+\.\S/i.test(usual.source.url)) out.push({ code: 'source_not_https' });
  }
  return out;
}

/** What the grammar and the check for vague words say about one criterion. */
export function sentenceProblems(text: string, language: SpecLanguage): Array<Extract<QualityEntryProblem, { language: SpecLanguage }>> {
  const words = EARS_LANGUAGES[language];
  const parsed = parseRequirementsMd(`## ${words.headings.requirement.text} 1: X\n\n**${words.headings.userStory.text}** ${words.userStory.replace(/[<>]/g, '')}\n\n### ${words.headings.criteria.text}\n\n1. ${text}\n\n   _Quality target: X_\n`, { language });
  const criterion = parsed.requirements[0]?.criteria[0];
  if (!criterion?.ears || criterion.language) return [{ code: 'not_ears', language }];
  const out: Array<Extract<QualityEntryProblem, { language: SpecLanguage }>> = [];
  for (const f of analyzeRequirements(parsed).findings) {
    if (f.criterionId === undefined) continue;
    const vague = /uses the vague term "([^"]*)"/.exec(f.message)?.[1];
    out.push(f.category === 'ears' ? { code: 'not_ears', language } : vague !== undefined ? { code: 'vague', language, word: vague } : { code: 'finding', language, message: f.message.replace(/^Criterion \S+ /, 'The sentence ') });
  }
  return out;
}
