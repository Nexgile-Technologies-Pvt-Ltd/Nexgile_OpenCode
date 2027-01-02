/**
 * EARS requirements (Easy Approach to Requirements Syntax) for `requirements.md`.
 *
 * A feature spec's requirements are user stories, each with numbered
 * acceptance criteria written in one of the EARS patterns:
 *
 *   Ubiquitous         THE <system> SHALL <response>
 *   Event-driven       WHEN <trigger> THE <system> SHALL <response>
 *   State-driven       WHILE <state> THE <system> SHALL <response>
 *   Unwanted behaviour IF <condition> THEN THE <system> SHALL <response>
 *   Optional feature   WHERE <feature is included> THE <system> SHALL <response>
 *   Complex            WHILE <state> WHEN <trigger> THE <system> SHALL <response>
 *
 * Kiro's variant "WHEN <trigger> THEN <system> SHALL <response>" is accepted
 * too. This module holds the templates (for new specs, the editor's insert menu
 * and the Spec agent's prompt), a parser for single statements and for the
 * whole `requirements.md`, and a linter that flags criteria not in EARS form.
 * Pure: no filesystem access.
 *
 * LNG-3: a document can be in German or French too (`ears-languages.ts` has each language's keywords, headings and
 * patterns). Its headings are read in every language, its criteria in the document's own (`documentLanguage`), by
 * `ears-translated.ts`; the parser below reads English.
 */

import {
  criterionLanguage,
  documentLanguage,
  EARS_LANGUAGES,
  englishRequirementHeading,
  isTranslatedHeading,
  labelled,
  languageFrontMatter,
  maskNames,
  mixedLanguageMessage,
  mixedLanguages,
  translatedUserStory,
  writtenLanguage,
  type EarsPart,
  type EarsPatternId,
  type LanguageSource,
  type SpecHeadingId,
  type SpecLanguage,
} from './ears-languages.ts';
import { readTranslatedEars, type EarsProblem } from './ears-translated.ts';
import { readQualityNote, type QualityNote } from './quality-note.ts';
import { countedCriteria } from './requirement-form.ts';
import { LINE_BREAK, readVariantMark, readVariantValue, type VariantMark, type VariantValue } from './variant-marks.ts';
import {
  criterionIdFor,
  DEFAULT_REQUIREMENTS_STANDARD,
  formatStableRequirementId,
  idPrefixFromName,
  isDefaultRequirementsStandard,
  isStableRequirementId,
  STABLE_CRITERION_ID_SOURCE,
  STABLE_REQUIREMENT_ID_SOURCE,
  type RequirementsStandard,
} from './requirement-ids.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

export type { EarsPatternId } from './ears-languages.ts';

export interface EarsPattern {
  id: EarsPatternId;
  name: string;
  /** Template with `<placeholders>`. */
  template: string;
  /** When to use it. */
  description: string;
  example: string;
}

/** The patterns in the order they are offered, with what each is for. */
const PATTERN_WORDS: ReadonlyArray<Pick<EarsPattern, 'id' | 'name' | 'description'>> = [
  { id: 'event', name: 'Event-driven', description: 'A response to an event or user action.' },
  { id: 'unwanted', name: 'Unwanted behaviour', description: 'Errors, failures and other conditions the system must handle.' },
  { id: 'state', name: 'State-driven', description: 'Behaviour that holds for as long as a state lasts.' },
  { id: 'optional', name: 'Optional feature', description: 'Behaviour that applies only when a feature or configuration is present.' },
  { id: 'ubiquitous', name: 'Ubiquitous', description: 'Behaviour that always holds, with no trigger.' },
  { id: 'complex', name: 'Complex', description: 'A trigger that only matters in a given state.' },
];

/** The six patterns with a language's templates and examples (their names and descriptions are English). */
export function earsPatterns(language: SpecLanguage = 'en'): EarsPattern[] {
  return PATTERN_WORDS.map(({ id, name, description }) => ({ id, name, description, ...EARS_LANGUAGES[language].patterns[id] }));
}

export const EARS_PATTERNS: readonly EarsPattern[] = earsPatterns('en');

export function getEarsPattern(id: EarsPatternId, language: SpecLanguage = 'en'): EarsPattern {
  return (language === 'en' ? EARS_PATTERNS : earsPatterns(language)).find((p) => p.id === id)!;
}

/**
 * A part as the pattern takes it: "When the code is typed," for the trigger and "the night shop app" for the system are
 * what people write, and the pattern already says WHEN, the comma and THE.
 */
function withoutWordsOf(template: string, placeholder: string, value: string): string {
  const at = template.indexOf(placeholder);
  if (at === -1 || !value) return value;
  const before = template.slice(0, at).split('>').pop()!.replace(/^,/, '').trim().split(/\s+/);
  let out = value;
  for (const word of before) {
    if (word && out.toUpperCase().startsWith(`${word.toUpperCase()} `)) out = out.slice(word.length).trimStart();
  }
  // more of the pattern follows this part: its comma is not the person's to write
  return at + placeholder.length < template.length ? out.replace(/(?:(?<!\s)\s+)?[,;]$/, '') : out;
}

/** Fill a pattern's placeholders. Missing values keep their `<placeholder>`. */
export function renderEars(id: EarsPatternId, fields: Partial<Record<EarsPart, string>>, language: SpecLanguage = 'en'): string {
  const { template } = getEarsPattern(id, language);
  const { parts } = EARS_LANGUAGES[language];
  let out = template;
  // (a replacer function: `$&` in a person's text is text)
  for (const part of Object.keys(parts) as EarsPart[]) {
    const value = withoutWordsOf(template, parts[part], fields[part]?.trim() ?? '');
    if (value) out = out.replace(parts[part], () => value);
  }
  // a German or French criterion can start with the system's name
  return language === 'en' || out.startsWith('<') ? out : out.charAt(0).toUpperCase() + out.slice(1);
}

// ---------------------------------------------------------------------------
// Statement parsing
// ---------------------------------------------------------------------------

export interface EarsStatement {
  pattern: EarsPatternId;
  /** WHILE clause. */
  state?: string;
  /** WHEN clause. */
  trigger?: string;
  /** IF clause. */
  condition?: string;
  /** WHERE clause. */
  feature?: string;
  /** The subject before SHALL (`the system`). */
  system: string;
  /** What follows SHALL (without a leading NOT). */
  response: string;
  /** `SHALL NOT`. */
  negative: boolean;
}

const KEYWORDS = /\b(WHILE|WHEN|IF|WHERE|THEN)\b/g;

/** Capitals of A to Z only, so each letter keeps its place (`ß` would become two). */
const asciiCapitals = (text: string) => text.replace(/[a-z]+/g, (letters) => letters.toUpperCase());

/**
 * Parse one acceptance criterion. Returns null when the text is not EARS
 * (no SHALL, or clauses in an order EARS does not allow). Keywords are
 * matched case-insensitively; `isStrictEars` additionally wants them upper-case.
 * LNG-3: `language` is the one the criterion is written in.
 */
export function parseEarsStatement(text: string, language: SpecLanguage = 'en'): EarsStatement | null {
  if (language !== 'en') return readTranslatedEars(text, language).statement;
  const s = text.replace(/\s+/g, ' ').trim().replace(/[.;]$/, '');
  // ("Shall I call a colleague?" in a message is not the criterion's SHALL, and a "when" in it opens no clause)
  const seen = maskNames(s);
  const shall = /\bshall\b/i.exec(seen);
  if (!shall) return null;
  const headOf = (whole: string) => whole.slice(0, shall.index).trim().replace(/,\s*$/, '');
  const head = headOf(s);
  let tail = s.slice(shall.index + shall[0].length).trim();
  let negative = false;
  if (/^not\b/i.test(tail)) {
    negative = true;
    tail = tail.replace(/^not\b\s*/i, '');
  }
  if (!tail) return null;

  // Split the head into keyword clauses; what follows the last clause (or THEN) is the subject.
  const upperHead = asciiCapitals(headOf(seen));
  const marks: Array<{ kw: string; index: number }> = [];
  for (const m of upperHead.matchAll(KEYWORDS)) {
    // Only count keywords at a clause boundary: start, or after a comma / another clause.
    const before = head.slice(0, m.index).trimEnd();
    const asWritten = head.slice(m.index!, m.index! + m[1]!.length);
    if (m.index === 0 || /,$/.test(before) || asWritten === m[1]) {
      marks.push({ kw: m[1]!, index: m.index! });
    }
  }
  const clauses: Record<string, string> = {};
  let subject = head;
  if (marks.length) {
    if (marks[0]!.index !== 0) return null; // prose before the first keyword
    for (let i = 0; i < marks.length; i++) {
      const { kw, index } = marks[i]!;
      const end = i + 1 < marks.length ? marks[i + 1]!.index : head.length;
      const body = head.slice(index + kw.length, end).trim().replace(/,$/, '').trim();
      if (kw === 'THEN') {
        subject = body;
        continue;
      }
      if (clauses[kw] !== undefined) return null; // a clause twice
      clauses[kw] = body;
    }
    // No THEN: the subject is the tail of the last clause after its comma (`WHEN x, the system`).
    if (!marks.some((m) => m.kw === 'THEN')) {
      const lastKw = marks[marks.length - 1]!.kw;
      const last = clauses[lastKw]!;
      const split = splitClauseAndSubject(last);
      if (!split) return null;
      clauses[lastKw] = split.clause;
      subject = split.subject;
    }
  }
  subject = subject.trim();
  if (!subject) return null;
  for (const v of Object.values(clauses)) if (!v) return null;

  const has = (k: string) => clauses[k] !== undefined;
  let pattern: EarsPatternId;
  if (has('IF')) {
    if (has('WHEN') || has('WHERE')) return null;
    pattern = has('WHILE') ? 'complex' : 'unwanted';
  } else if (has('WHILE') && has('WHEN')) pattern = 'complex';
  else if (has('WHERE') && (has('WHEN') || has('WHILE'))) pattern = 'complex';
  else if (has('WHEN')) pattern = 'event';
  else if (has('WHILE')) pattern = 'state';
  else if (has('WHERE')) pattern = 'optional';
  else pattern = 'ubiquitous';
  // Ubiquitous needs a "the …" style subject, not a free sentence ("Users shall …" is fine too).
  if (pattern === 'ubiquitous' && maskNames(subject).split(' ').length > 6) return null;

  return {
    pattern,
    ...(has('WHILE') ? { state: clauses.WHILE } : {}),
    ...(has('WHEN') ? { trigger: clauses.WHEN } : {}),
    ...(has('IF') ? { condition: clauses.IF } : {}),
    ...(has('WHERE') ? { feature: clauses.WHERE } : {}),
    system: subject,
    response: tail,
    negative,
  };
}

/** `the user saves, the system` → clause `the user saves`, subject `the system`. */
function splitClauseAndSubject(text: string): { clause: string; subject: string } | null {
  const seen = maskNames(text);
  // (the comma of `3,000,000` ends no clause)
  let comma = seen.lastIndexOf(',');
  while (comma > 0 && /\d/.test(seen[comma + 1] ?? '')) comma = seen.lastIndexOf(',', comma - 1);
  const from = comma > 0 ? comma + 1 : 0;
  // `has the status "New", "Open" or "Held" THE desk`: the comma stands in a list, and the THE in capitals names the system
  const named = /^\s*THE\s/.test(seen.slice(from)) ? -1 : seen.slice(from).search(/\sTHE\s+\S/);
  if (named > 0) return { clause: text.slice(0, from + named).trim(), subject: text.slice(from + named).trim() };
  if (comma > 0) return { clause: text.slice(0, comma).trim(), subject: text.slice(comma + 1).trim() };
  // No comma: take a trailing "the <word(s)>" as the subject.
  const m = /^(.*\S)\s+(the\s+\S+(?:\s+\S+)?)$/i.exec(text);
  if (m) return { clause: m[1]!.trim(), subject: m[2]!.trim() };
  return null;
}

export function isEarsStatement(text: string, language: SpecLanguage = 'en'): boolean {
  return parseEarsStatement(text, language) !== null;
}

/** EARS with upper-case keywords and SHALL, as the templates write them. */
export function isStrictEars(text: string, language: SpecLanguage = 'en'): boolean {
  if (language !== 'en') return readTranslatedEars(text, language).strict;
  const st = parseEarsStatement(text);
  const seen = maskNames(text);
  const shall = seen.search(/\bSHALL\b/);
  if (!st || shall === -1) return false;
  const head = seen.slice(0, shall);
  const need: string[] = [];
  if (st.state !== undefined) need.push('WHILE');
  if (st.trigger !== undefined) need.push('WHEN');
  if (st.condition !== undefined) need.push('IF');
  if (st.feature !== undefined) need.push('WHERE');
  if (/\bthen\b/i.test(head)) need.push('THEN');
  return need.every((kw) => new RegExp(`\\b${kw}\\b`).test(head));
}

// ---------------------------------------------------------------------------
// requirements.md
// ---------------------------------------------------------------------------

export interface AcceptanceCriterion {
  /** `<requirement>.<n>`, e.g. `2.3`, or (GRN-9) `AC-CHK-002.3` under `REQ-CHK-002`. */
  id: string;
  text: string;
  /** 0-based line in the file. */
  line: number;
  ears: EarsStatement | null;
  /** LNG-3: the language it is written in, when that is not the document's. */
  language?: SpecLanguage;
  /** SCP-5: set on a quality target: what it is about and what measures it (the note under it, not part of `text`). */
  quality?: QualityNote;
  /** SCP-10: the variants it holds for (a line under it, not part of `text`); absent: all. */
  variants?: VariantMark;
  /** SCP-10: what differs between the variants; `{Days to return}` in `text` stands for one. */
  values?: VariantValue[];
}

export interface Requirement {
  /** `1`, `2`, … or (GRN-9) `REQ-CHK-001` (from the heading, else its position). */
  id: string;
  title: string;
  line: number;
  userStory?: string;
  criteria: AcceptanceCriterion[];
  /** Prose under the requirement that is neither the story nor a criterion. */
  notes: string[];
  /** SCP-10: the variants all of it holds for; absent: all. */
  variants?: VariantMark;
  values?: VariantValue[];
}

export interface ParsedRequirementsMd {
  title?: string;
  introduction: string;
  /** `**Term**: definition` entries under a Glossary heading. */
  glossary: Record<string, string>;
  requirements: Requirement[];
  /** LNG-3: the language the document is read in, and where that comes from; absent: English, as nothing says otherwise. */
  language?: SpecLanguage;
  languageSource?: LanguageSource;
}

export interface ParseRequirementsOptions {
  /** LNG-3: the project's language, for a document that does not show its own. */
  language?: SpecLanguage;
}

const REQ_HEADING_RE = new RegExp(
  `^#{2,4}\\s+(?:Requirement\\s+(\\d+(?:\\.\\d+)?)\\s*(?:[:.\\-–—]\\s*)?(?!\\s)(.*)|(\\d+(?:\\.\\d+)?)[.)]?\\s+(?!\\s(?!$))(.+)|(?:Requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-])\\s*(?:[:.\\-–—]\\s*)?(?!\\s)(.*))$`,
  'i',
);
const STORY_RE = /^\s*(?:[-*]\s*)?\*{0,2}User Story\*{0,2}\s*(?::\s*)?(?:\*{1,2}\s*)?(?!\s(?!$))(.+)$/i;
const CRITERION_RE = /^\s*(?:(\d+)[.)]|[-*+])\s+(?!\s(?!$))(.+)$/;
/** GRN-9: a criterion that starts with its stable ID (`AC-CHK-003.1: WHEN …`, `**AC-CHK-003.1:** WHEN …`). */
const LEADING_STABLE_ID_RE = new RegExp(`^(?:\\*\\*|__)?(${STABLE_CRITERION_ID_SOURCE})(?:\\*\\*|__)?[.):]?(?:\\*\\*|__)?\\s+(?!\\s(?!$))(.+)$`, 'i');
/** GRN-9: the sections a writing standard adds around the requirements. */
const TERMINOLOGY_HEADING_RE = /^(terminology|glossary)\b/;
const BEHAVIOUR_HEADING_RE = /^(?:feature\s+)?behaviou?rs?\s+(?:and|&)\s+rules\b/;

export function parseRequirementsMd(markdown: string, options: ParseRequirementsOptions = {}): ParsedRequirementsMd {
  const lines = countedCriteria(markdown).split(/\r?\n/);
  // LNG-3: front matter that says the document's language is not part of its introduction
  const body = writtenLanguage(markdown)?.endLine ?? 0;
  const out: ParsedRequirementsMd = { introduction: '', glossary: {}, requirements: [] };
  let section: 'none' | 'intro' | 'glossary' | 'requirement' | 'criteria' | 'other' = 'none';
  let req: Requirement | undefined;
  const intro: string[] = [];
  /** How far the open list among a requirement's notes is indented; null: none is open. */
  let list: number | null = null;

  for (let i = body; i < lines.length; i++) {
    const line = lines[i]!;
    const h1 = /^#\s+(?!\s(?!$))(.+)$/.exec(line);
    if (h1) {
      out.title ??= h1[1]!.trim();
      continue;
    }
    const reqHead = REQ_HEADING_RE.exec(line) ?? translatedRequirementHeading(line);
    if (reqHead && !/^#{2,4}\s+(acceptance criteria|introduction|glossary|requirements)\s*$/i.test(line)) {
      const id = reqHead[1] ?? reqHead[3] ?? reqHead[5]?.toUpperCase() ?? String(out.requirements.length + 1);
      req = { id, title: (reqHead[2] ?? reqHead[4] ?? reqHead[6] ?? '').trim(), line: i, criteria: [], notes: [] };
      out.requirements.push(req);
      section = 'requirement';
      list = null;
      continue;
    }
    const heading = /^#{2,6}\s+(?!\s(?!$))(.*\S|.)\s*$/.exec(line);
    if (heading) {
      const name = heading[1]!.toLowerCase();
      if (name.startsWith('introduction') || name.startsWith('overview') || isTranslatedHeading('introduction', name)) section = 'intro';
      else if (TERMINOLOGY_HEADING_RE.test(name) || isTranslatedHeading('terminology', name)) section = 'glossary';
      else if (BEHAVIOUR_HEADING_RE.test(name) || isTranslatedHeading('behaviourRules', name)) {
        // a section of its own after the requirements, not notes of the last one
        req = undefined;
        section = 'other';
      }
      else if ((name.startsWith('acceptance criteria') || isTranslatedHeading('criteria', name)) && req) section = 'criteria';
      else if (name === 'requirements' || isTranslatedHeading('requirements', name)) section = 'other';
      else section = req ? 'requirement' : 'other';
      list = null;
      continue;
    }
    if (!line.trim()) continue;
    if (section === 'intro') {
      intro.push(line.trim());
      continue;
    }
    if (section === 'glossary') {
      const g = /^ ?[-*]? ?\*{0,2}([^*:]+?)\*{0,2} ?[:—–-] ?(.+)$/.exec(line.replace(/\s+/g, ' '));
      if (g) out.glossary[g[1]!.trim()] = g[2]!.trim();
      continue;
    }
    if (!req) {
      if (section === 'none') intro.push(line.trim());
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (list !== null && indent <= list && lines[i - 1]!.trim() === '') list = null;
    if (/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line)) list = Math.min(list ?? indent, indent);
    const mark = readVariantMark(line);
    const value = mark ? undefined : readVariantValue(line);
    if (mark || value) {
      // of the criterion above it, or of the requirement before its criteria, unless a list item there has it
      const owner = section === 'criteria' ? (req.criteria.at(-1) ?? req) : req.criteria.length === 0 && list === null ? req : undefined;
      if (owner && mark) owner.variants ??= mark;
      if (owner && value) (owner.values ??= []).push(value);
      // written after a line break: the break in front of it is no part of the criterion either
      if (owner && 'text' in owner && lines[i - 1]!.trim()) owner.text = owner.text.replace(LINE_BREAK, '$1').trimEnd();
      continue;
    }
    const story = STORY_RE.exec(line)?.[1]?.replace(/(?<!\*)\*+$/, '').trim() ?? translatedUserStory(line);
    if (story) {
      req.userStory = story;
      continue;
    }
    if (section === 'criteria') {
      const quality = readQualityNote(line);
      if (quality) {
        const last = req.criteria[req.criteria.length - 1];
        if (last) last.quality ??= quality;
        continue;
      }
      const c = CRITERION_RE.exec(line);
      if (c) {
        let text = c[2]!.trim();
        let id = criterionIdFor(req.id, c[1] ?? req.criteria.length + 1);
        // GRN-9: an ID written out is the criterion's ID
        const written = LEADING_STABLE_ID_RE.exec(text);
        if (written) {
          id = written[1]!.toUpperCase();
          text = written[2]!.trim();
        }
        req.criteria.push({ id, text, line: i, ears: null });
      } else if (req.criteria.length && /^\s{2,}\S/.test(line)) {
        // Continuation of the previous criterion.
        const last = req.criteria[req.criteria.length - 1]!;
        last.text = `${last.text.replace(LINE_BREAK, '$1').trimEnd()} ${line.trim()}`;
      } else {
        req.notes.push(line.trim());
      }
      continue;
    }
    req.notes.push(line.trim());
  }
  out.introduction = intro.join('\n');
  readCriteria(out, markdown, options.language);
  return out;
}

/** `### Anforderung 3: …` and `### Exigence REQ-CHK-003 : …`, as the English heading reads. */
function translatedRequirementHeading(line: string): RegExpExecArray | null {
  const m = /^(#{2,4}\s+)(?!\s)(.*)$/.exec(line);
  if (!m) return null;
  const english = englishRequirementHeading(m[2]!);
  return english === m[2] ? null : REQ_HEADING_RE.exec(m[1] + english);
}

/** LNG-3: the document's language, and each criterion read in it (or in its own, when it is written in another one). */
function readCriteria(out: ParsedRequirementsMd, markdown: string, project?: SpecLanguage): void {
  const criteria = out.requirements.flatMap((r) => r.criteria);
  const { language, source } = documentLanguage(markdown, criteria.map((c) => c.text), project);
  if (source !== 'default') {
    out.language = language;
    out.languageSource = source;
  }
  for (const c of criteria) {
    const own = criterionLanguage(c.text) ?? language;
    if (own !== language) c.language = own;
    c.ears = parseEarsStatement(c.text, own);
  }
}

export interface EarsLintIssue {
  criterionId: string;
  line: number;
  message: string;
  severity: 'error' | 'warning';
  /** LNG-3: set on the one warning a requirement gets for its criteria in another language than the document. */
  language?: SpecLanguage;
}

/** LNG-3: "WENN <Auslöser>, MUSS <das System> <Reaktion>", the form a message names in the document's language. */
function formOf(language: SpecLanguage): string {
  return language === 'en' ? 'WHEN <trigger> THEN THE system SHALL <response>' : EARS_LANGUAGES[language].patterns.event.template;
}

/** Without the name of the form: whoever writes for the first time does not know "EARS", and the example says how it goes (QAL-1). */
const NOT_A_RULE = 'is not written as a rule that can be tested; use';

/** What is wrong with a German or French criterion, as the end of a sentence about it. */
function translatedProblem(problem: EarsProblem | null, language: SpecLanguage): string {
  const { shall, shallNot } = EARS_LANGUAGES[language].keywords;
  switch (problem?.kind) {
    case 'no_shall':
      return problem.word ? `uses "${problem.word}" instead of ${shall[0]}; rewrite it` : NOT_A_RULE;
    case 'negation':
      return `says "${problem.word}", which does not say what the system has to do; write ${shall[0]} or ${shallNot}`;
    case 'two_shalls':
      return `states ${problem.count} responses; split it so each criterion states one`;
    case 'order':
      return `is not written as a rule that can be tested: ${problem.detail}; use`;
    default:
      return NOT_A_RULE;
  }
}

/** The keywords a message lists, in the document's language. */
function keywordsOf(language: SpecLanguage): string {
  const { keywords } = EARS_LANGUAGES[language];
  return [keywords.when, keywords.while, keywords.if, keywords.then, keywords.where, keywords.shall].map((k) => k[0]).join(', ');
}

/**
 * Criteria that are not EARS, use lower-case keywords, or say should/must/will instead of SHALL. A criterion in
 * another language than its document is not judged by its form: each requirement gets one warning (`language`) that
 * names those lines.
 */
export function lintEarsRequirements(parsed: ParsedRequirementsMd): EarsLintIssue[] {
  const issues: EarsLintIssue[] = [];
  const language = parsed.language ?? 'en';
  for (const r of parsed.requirements) {
    for (const { written, criteria } of mixedLanguages(r.criteria, language)) {
      issues.push({
        criterionId: criteria[0]!.id,
        line: criteria[0]!.line,
        severity: 'warning',
        language: written,
        message: mixedLanguageMessage(isStableRequirementId(r.id) ? r.id : `Requirement ${r.id}`, written, criteria.map((c) => c.line + 1), language),
      });
    }
    for (const c of r.criteria) {
      if (c.language) continue;
      if (!c.ears) {
        const modal = language === 'en' ? /\b(should|must|will|can|may)\b/i.exec(c.text) : null;
        const problem =
          language === 'en'
            ? modal
              ? `uses "${modal[1]}" instead of SHALL; rewrite it`
              : NOT_A_RULE
            : translatedProblem(readTranslatedEars(c.text, language).problem, language);
        issues.push({
          criterionId: c.id,
          line: c.line,
          severity: 'error',
          message: `Criterion ${c.id} ${problem}${problem.endsWith('; use') ? ' ' : ', '}e.g. "${formOf(language)}".`,
        });
      } else if (!isStrictEars(c.text, language)) {
        issues.push({
          criterionId: c.id,
          line: c.line,
          severity: 'warning',
          message: `Criterion ${c.id}: write the EARS keywords (${language === 'en' ? 'WHEN, WHILE, IF, THEN, WHERE, SHALL' : keywordsOf(language)}) in capitals.`,
        });
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export interface RequirementsTemplateInput {
  /** Human feature name, e.g. "User sign-in". */
  featureName: string;
  /** Optional opening paragraph. */
  introduction?: string;
  /**
   * GRN-9: the project's writing standard: stable IDs (`REQ-<idPrefix>-001`) instead of `Requirement 1`, a
   * Terminology section before the requirements and a Behaviour and rules section after them. Absent: as before.
   */
  standard?: RequirementsStandard;
  /** The prefix of stable IDs; absent: one made from `featureName` (`idPrefixFromName`). */
  idPrefix?: string;
  /** DSI-7: Markdown between the introduction (or the terms) and the requirements; absent: nothing. */
  before?: string;
  /** Pre-filled requirements; omitted = one placeholder requirement with one criterion per main pattern. */
  requirements?: Array<{
    title: string;
    userStory?: { role: string; want: string; benefit: string };
    criteria: string[];
  }>;
}

/** A `requirements.md` in the EARS layout, ready for the Spec agent or the user to fill in, in the standard's language. */
export function buildRequirementsTemplate(input: RequirementsTemplateInput): string {
  const standard = input.standard ?? DEFAULT_REQUIREMENTS_STANDARD;
  const language = standard.language ?? 'en';
  const { headings, userStory, requirementTitle } = EARS_LANGUAGES[language];
  const texts = STARTER_TEXTS[language].requirements;
  const reqs = input.requirements?.length
    ? input.requirements
    : [{ title: requirementTitle, userStory: null, criteria: (['event', 'unwanted', 'state'] as const).map((id) => getEarsPattern(id, language).template) }];
  const prefix = input.idPrefix ?? idPrefixFromName(input.featureName, language);
  const parts: string[] = [
    `${languageFrontMatter(language)}# ${labelled(language, headings.document.text, input.featureName)}`,
    '',
    `## ${headings.introduction.text}`,
    '',
    input.introduction?.trim() || texts.introduction(input.featureName),
    '',
  ];
  if (standard.terminology) parts.push(`## ${headings.terminology.text}`, '', texts.terminology, '');
  if (input.before) parts.push(input.before);
  parts.push(`## ${headings.requirements.text}`, '');
  reqs.forEach((r, i) => {
    // a template's `{{prefix}}` is not a prefix yet, so the heading is made by the style, not read back from the ID
    const id = standard.requirementIds === 'stable' ? formatStableRequirementId(prefix, i + 1) : `${headings.requirement.text} ${i + 1}`;
    parts.push(`### ${labelled(language, id, r.title)}`, '');
    if (r.userStory !== undefined) {
      const words = r.userStory && [r.userStory.role, r.userStory.want, r.userStory.benefit];
      parts.push(`**${headings.userStory.text}** ${words ? userStory.replace(/<[^<>]+>/g, () => words.shift()!) : userStory}`, '');
    }
    parts.push(`#### ${headings.criteria.text}`, '');
    r.criteria.forEach((c, j) => parts.push(`${j + 1}. ${c}`));
    parts.push('');
  });
  if (standard.behaviourRules) parts.push(`## ${headings.behaviourRules.text}`, '', texts.behaviourRules, '');
  return parts.join('\n');
}

/** SHALL for one and for several, as a guide names it (the words that only allow something are read, not taught). */
const obligation = (shall: readonly string[]) => shall.slice(0, 2).join(' or ');

/** Vague words, as the guide names some (the check finds more: `EARS_LANGUAGES`). */
const VAGUE_EXAMPLES: Readonly<Record<SpecLanguage, string>> = {
  en: 'fast, easy, user-friendly or appropriate',
  de: 'schnell, einfach, benutzerfreundlich or angemessen',
  fr: 'rapide, simple, convivial or approprié',
};

/** The lines of the guide for a writing standard, with the headings, keywords and examples of its language. */
function promptGuide(standard: RequirementsStandard): string[] {
  const language = standard.language ?? 'en';
  const { headings, keywords, patterns, userStory, weakModals } = EARS_LANGUAGES[language];
  const stable = standard.requirementIds === 'stable';
  const sections = [headings.introduction, ...(standard.terminology ? [headings.terminology] : []), headings.requirements, ...(standard.behaviourRules ? [headings.behaviourRules] : [])];
  const story = `"**${headings.userStory.text}** ${userStory}"`;
  return [
    'Write requirements.md in EARS form (Easy Approach to Requirements Syntax):',
    `- Start with "# ${labelled(language, headings.document.text, '<feature>')}", then ${sections.map((h) => `"## ${h.text}"`).join(', then ')}.`,
    ...(standard.terminology ? [`- Under "## ${headings.terminology.text}", one "- **<term>**: <definition>" per term of this feature a reader could take another way; leave out terms everyone in the field knows.`] : []),
    ...(standard.behaviourRules
      ? [`- Under "## ${headings.behaviourRules.text}", paragraphs on how the requirements behave together: defaults, limits, order and edge cases that apply across them. No screens or flows.`]
      : []),
    ...(stable
      ? [
          `- One "### ${labelled(language, 'REQ-<PREFIX>-NNN', '<title>')}" per user story (e.g. "### ${labelled(language, 'REQ-CHK-003', STABLE_EXAMPLE_TITLES[language])}"), with ${story}. <PREFIX> is the short feature prefix the document already uses.`,
          '- IDs never change: keep every requirement\'s ID exactly as written, also when you move it. A new requirement takes the next free number: the highest number written plus one, three digits (after REQ-CHK-001 to REQ-CHK-003 comes REQ-CHK-004, even when one of them was deleted or moved). Never renumber.',
          '- A criterion\'s ID is its requirement\'s with its item number: item 2 of REQ-CHK-003 is AC-CHK-003.2. Designs, tasks and tests cite criteria by these IDs.',
        ]
      : [`- One "### ${labelled(language, `${headings.requirement.text} N`, '<title>')}" per user story, with ${story}.`]),
    `- Under "#### ${headings.criteria.text}", a numbered list where every item is one EARS statement with the keywords in capitals:`,
    ...earsPatterns(language).map((p) => `  - ${p.name}: ${p.template}  (e.g. "${p.example}")`),
    `- Use ${language === 'en' ? 'SHALL (never should, must or will)' : `${obligation(keywords.shall)}, and ${keywords.shallNot} for what must not happen (never ${weakModals.slice(0, 4).join(', ')})`}. One behaviour per criterion. Make every criterion testable: no vague words such as ${VAGUE_EXAMPLES[language]}; give numbers and limits.`,
    `- Cover the unwanted paths too: invalid input, failures, empty states, limits, permissions and concurrency (${language === 'en' ? 'IF … THEN … SHALL …' : patterns.unwanted.template.replace(/<[^<>]+>/g, '…')}).`,
  ];
}

/**
 * LNG-3: the headings and the EARS forms of a language on a few lines, for a turn that works with skills and rules
 * written with the English ones (Ask the agent). English to the left, so the agent can find what a skill names.
 */
export function translatedFormsGuide(language: SpecLanguage): string[] {
  const { headings, keywords, userStory } = EARS_LANGUAGES[language];
  const ids: SpecHeadingId[] = ['introduction', 'terminology', 'requirements', 'criteria', 'behaviourRules', 'current', 'expected', 'unchanged', 'rootCause'];
  return [
    `- Headings: ${ids.map((id) => `"${EARS_LANGUAGES.en.headings[id].text}" is "${headings[id].text}"`).join(', ')}. A requirement is "### ${labelled(language, `${headings.requirement.text} N`, '<title>')}" (a stable ID stays as it is), its story "**${headings.userStory.text}** ${userStory}".`,
    `- Criteria: ${obligation(keywords.shall)} for SHALL and ${keywords.shallNot} for SHALL NOT, in one of these forms:`,
    ...earsPatterns(language).map((p) => `  - ${p.template} (for ${getEarsPattern(p.id)!.template})`),
  ];
}

/** The title of the guide's example of a stable ID. */
const STABLE_EXAMPLE_TITLES: Readonly<Record<SpecLanguage, string>> = { en: 'Payment confirmation', de: 'Zahlungsbestätigung', fr: 'Confirmation du paiement' };

/** Guidance for the Spec agent when it writes or edits requirements (a project with the default writing standard). */
export const EARS_PROMPT_GUIDE = promptGuide(DEFAULT_REQUIREMENTS_STANDARD).join('\n');

/**
 * GRN-9: the guidance for a project's writing standard: {@link EARS_PROMPT_GUIDE} as it is for the default one, else
 * with the stable IDs and the extra sections the project chose, and in LNG-3's languages with their headings, keywords
 * and examples. Either way the IDs already written are kept.
 */
export function requirementsPromptGuide(standard?: RequirementsStandard | null): string {
  return isDefaultRequirementsStandard(standard) ? EARS_PROMPT_GUIDE : promptGuide(standard!).join('\n');
}
