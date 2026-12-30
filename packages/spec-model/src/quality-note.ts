/**
 * SCP-5: the note under a criterion that is a quality target: which target of the catalogue it answers, and what
 * measures it.
 *
 * ```
 * 1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms
 *
 *    _Quality target: Answer time. Measured by: nightly load test_
 * ```
 *
 * The criterion's text is the sentence alone: both parsers (`ears.ts`, `grammar/spec/requirements.ts`) read the note
 * through this module and keep it out of the text, so a test case that covers the criterion does not count as out of
 * date when somebody names the measurement later. The note is read in every language, whatever the document's is.
 * Pure and browser-safe, without the catalogue: the parsers run on every page of a spec.
 */
import type { SpecLanguage, VagueKind } from './ears-languages.ts';
import type { QualityTopic } from './quality-catalogue.ts';

export interface QualityNote {
  /** What the target is about, as the catalogue names it in the document's language (`Answer time`). */
  name: string;
  /** The measurement that shows whether it is reached; absent: nothing is named. */
  measuredBy?: string;
}

/** The words of the section and its notes, one set for each language. */
export interface QualityWords {
  /** The requirement's title. */
  title: string;
  target: string;
  measuredBy: string;
  notRelevant: string;
  system: string;
  /** The requirement's user story. */
  story: string;
}

export const QUALITY_WORDS: Readonly<Record<SpecLanguage, QualityWords>> = {
  en: {
    title: 'Quality targets',
    target: 'Quality target',
    measuredBy: 'Measured by',
    notRelevant: 'Not relevant',
    system: 'Kind of system',
    story: 'As a person responsible for the system, I want its quality written in numbers, so that a test shows whether it is reached',
  },
  de: {
    title: 'Qualitätsziele',
    target: 'Qualitätsziel',
    measuredBy: 'Gemessen mit',
    notRelevant: 'Nicht relevant',
    system: 'Art des Systems',
    story: 'Als verantwortliche Person möchte ich die Qualität in Zahlen festhalten, damit ein Test zeigt, ob sie erreicht ist',
  },
  fr: {
    title: 'Objectifs de qualité',
    target: 'Objectif de qualité',
    measuredBy: 'Mesuré par',
    notRelevant: 'Sans objet',
    system: 'Type de système',
    story: "En tant que responsable du système, je veux que sa qualité soit écrite en chiffres, afin qu'un test montre si elle est atteinte",
  },
};

const all = (field: 'target' | 'measuredBy' | 'title' | 'notRelevant' | 'system') => Object.values(QUALITY_WORDS).map((w) => w[field].replace(/ /g, '\\s+')).join('|');

const NOTE = new RegExp(`^\\s*(?:[-*+]\\s+)?([_*])(?:${all('target')})\\s*:\\s*(?!\\s)(|.*?\\S)\\s*\\1\\s*$`, 'iu');
const MEASURED = new RegExp(`(?:^|[.;,]\\s+|(?<!\\s)\\s+)(?:${all('measuredBy')})\\s*:\\s*(?!\\s)(.*)$`, 'iu');
const TITLE = new RegExp(`^(?:${all('title')})$`, 'iu');
const NOT_RELEVANT = new RegExp(`^(?:${all('notRelevant')})\\s*:?$`, 'iu');
const SYSTEM = new RegExp(`^\\s*(?:\\*\\*|__)(?:${all('system')})\\s*:?(?:\\*\\*|__)\\s*(?::\\s*)?(?!\\s(?!$))(.*\\S|.)\\s*$`, 'iu');

/** A line that is a target's note, read; undefined for every other line. */
export function readQualityNote(line: string): QualityNote | undefined {
  const text = line.length > MAX_NOTE_LINE ? '' : line.normalize('NFC');
  const note = NOTE.exec(text);
  if (!note) return undefined;
  const body = note[2]!;
  const measured = MEASURED.exec(body);
  const name = (measured ? body.slice(0, measured.index) : body).trim().replace(/[.;,]$/, '').trim();
  const measuredBy = measured?.[1]!.trim().replace(/\.$/, '').trim();
  return { name, ...(measuredBy ? { measuredBy } : {}) };
}

/** Longer lines are not notes: a target's name and a measurement have a length limit. */
const MAX_NOTE_LINE = 1000;

/** A text as one line of plain words: what would end the note or start other Markdown is left out. */
export function oneLine(text: string): string {
  return text.replace(/[\s\u0085\u2028\u2029]+/g, ' ').trim();
}

/** The marks that would close the note's emphasis, taken off the ends of what is written into it. */
const plainEnd = (text: string) => oneLine(text).replace(/^[_*\s]+|(?<![_*\s])[_*\s]+$/g, '');

/** The note's text, `_…_`, in the document's language. */
export function formatQualityNote(note: QualityNote, language: SpecLanguage): string {
  const words = QUALITY_WORDS[language];
  const colon = language === 'fr' ? ' :' : ':';
  const measured = note.measuredBy ? plainEnd(note.measuredBy).replace(/\.$/, '') : '';
  return `_${words.target}${colon} ${plainEnd(note.name)}${measured ? `. ${words.measuredBy}${colon} ${measured}` : ''}_`;
}

/** Whether a requirement's title is the one of the quality targets, in any language. */
export function isQualityTitle(title: string): boolean {
  return TITLE.test(oneLine(title.normalize('NFC')));
}

/** Whether a heading opens the list of what is not relevant, in any language. */
export function isNotRelevantHeading(text: string): boolean {
  return NOT_RELEVANT.test(oneLine(text.normalize('NFC')));
}

/** The kind of system a line names (`**Kind of system:** Web shop`), as written. */
export function qualitySystemLine(line: string): string | undefined {
  return line.length > MAX_NOTE_LINE ? undefined : SYSTEM.exec(line.normalize('NFC'))?.[1];
}

/** Whether a document can hold quality targets: a spec's requirements, and the project's constraints (`name`). */
export function holdsQualityTargets(kind: string, name: string | null | undefined): boolean {
  return kind === 'requirements' || (kind === 'product' && name === 'constraints');
}

/** Where a quality word without a number leads (`reliable` → availability). */
const QUALITY_WORD_TOPICS: ReadonlyArray<readonly [RegExp, QualityTopic]> = [
  [/^(?:robust|reliab|zuverlässig|fiable)/iu, 'availability'],
  [/^(?:scalab|skalierbar|évoluti)/iu, 'growth'],
  [/^(?:secur|sicher|sécuris)/iu, 'security'],
  [/^(?:efficien|effizient|efficac|performant|optimi)/iu, 'answer_time'],
];

const VAGUE_TOPICS: Partial<Record<VagueKind, QualityTopic>> = { speed: 'answer_time', usability: 'usability', amount: 'load' };

/** The topic of the catalogue whose questions turn a vague word into a number, or null when none does. */
export function qualityTopicOfVague(kind: VagueKind, word: string): QualityTopic | null {
  if (kind === 'quality') return QUALITY_WORD_TOPICS.find(([re]) => re.test(word.normalize('NFC')))?.[1] ?? null;
  if (kind === 'suitability') return /^(?:correct|korrekt|richtig)/iu.test(word) ? 'correctness' : null;
  return VAGUE_TOPICS[kind] ?? null;
}
