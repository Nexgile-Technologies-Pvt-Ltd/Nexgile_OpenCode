/**
 * The checks of a spec and of product and steering documents (SPC-08 step 5): one pure function the browser's
 * checks worker and platform-api's checks route both call, on the same Markdown the export writes, so people and
 * agents see the same findings.
 *
 * - `lintSpec` (the grammar: `EARS001` to `EARS007`, `SPEC101` to `SPEC113`, `PBT1xx`) over the spec's documents
 *   together, so a criterion no task covers (`SPEC104`) is found, and `traceSpec` on the same parse (each criterion
 *   with the tasks that name it: the Checks tab's traceability and the traceability route);
 * - `lintEarsRequirements` and `analyzeRequirements` on the requirements document. Where the two EARS linters
 *   disagree on a criterion both findings are kept, each with its code (FND-06's open question; the table over the
 *   corpus is `packages/spec-editor/src/__tests__/checks-corpus.test.ts`). The analysis's own `ears` findings are `lintEarsRequirements` again, so
 *   only the latter is listed among the findings;
 * - `validateBugfixMd` on the bugfix document, each issue placed on its section's heading;
 * - `findTemplatePlaceholders` and `findStarterHints` (`SPEC_PLACEHOLDER`) on every document;
 * - for product and steering documents, the front matter rule of `steering/front-matter-rules.ts`
 *   (`SPEC_FRONT_MATTER_*`) and the 16,000 characters a chat keeps (`SPEC_STEERING_CUT`);
 * - RPL-2: the tables of a spec that moves data (`data-migration.ts`): the mapping of its design document and the
 *   checks that must hold of its requirements, as `MIGRATION_…`. A document without such a table has no such finding;
 * - SCP-5: the quality targets of a requirements or product document without a proof (`SPEC_QUALITY_NO_PROOF`, a hint):
 *   neither a named measurement nor, in a spec, an active test case (`tested`, when the caller knows them);
 * - DSI-7: what a requirements document leaves open about a feature that uses AI (`SPEC_AI_…`, `ai-behavior.ts`), when the caller
 *   passes what the project's AI test sets are (`aiTestSets`);
 * - SCP-10: the marks that say for which variants of the project a rule holds, and the values that differ (`SPEC_VARIANT_…`,
 *   `variant-checks.ts`), when the caller passes the project's `variants`; two criteria are then compared only where both hold;
 * - TRC-7: the requirements without a source (`SPEC_NO_SOURCE`, `source-coverage.ts`), when the caller passes the places
 *   that have one (`sourced`), which it does where the project wants a source for every requirement;
 * - `terms`, when the caller passes the project's list (DSI-4): the words it says not to use (`SPEC_TERM`) and the ones
 *   the document defines otherwise (`SPEC_TERM_MEANING`), both hints, in every document but a skill;
 * - `mapWords`, when the caller passes what the company map says (USE-5): its words not to use (`SPEC_MAP_TERM`, a hint), and where the
 *   document says something else of a word than the map does (`SPEC_MAP_MEANING`, a warning), as far as a program can tell;
 * - `twoWays`, when the caller turns it on (#2547): a day or an amount that can be two and that nothing in the document settles
 *   (`SPEC_TWO_WAYS`, `two-ways.ts`), with both readings in `readings`, in every document but a skill;
 * - `sourceValues`, when the caller passes the sources whose passages have such values: a place that says one of the two while nobody has said
 *   which is meant, or the one that is not (`SPEC_SOURCE_TWO_WAYS`, `source-readings.ts`);
 * - `secrets`, when the caller passes one: ART-23's credential check (it lives in `@nexgile/shared`, which this
 *   package may not import), as `SPEC_SECRET` with the rule's name, never the value.
 *
 * LNG-3: a requirements document and a bug report are read in their own language (`documentLanguage`: front matter,
 * else what they are written in, else `language`, the project's). `EARS007` names the criteria in another language once
 * for each requirement, and `languages` says what each document was read in and which checks that language lacks.
 * An API contract (DSI-1) is not Markdown and is checked by `contracts/check.ts`; its problems join these findings
 * through `contracts/findings.ts`, with source `contract` and the contract's file name. `runSpecChecks` leaves out a file
 * of that kind.
 *
 * Every line is 1-based. The desktop's `lintEarsRequirements` and `analyzeRequirements` count lines from 0; their
 * lines are moved by one here.
 */
import { aiFindings, isAiTargetName, type AiTestSetFacts } from './ai-behavior.ts';
import { analyzeRequirements, type RequirementsAnalysis, type RequirementsFinding } from './analyze.ts';
import { bugfixSectionOfHeading, validateBugfixMd, type BugfixIssue, type BugfixSectionId } from './bugfix.ts';
import { checkMapping, checkMigrationChecks } from './data-migration.ts';
import { DEFAULT_SPEC_LANGUAGE, EARS_LANGUAGES, SPEC_LANGUAGES, specLanguageOf, unavailableChecks, writtenLanguage, type LanguageCheck, type SpecLanguage } from './ears-languages.ts';
import { lintEarsRequirements, parseRequirementsMd, type EarsLintIssue, type ParsedRequirementsMd } from './ears.ts';
import { traceSpec, type SpecTraceability } from './traceability.ts';
import { lintSpec } from './grammar/spec/lint.ts';
import { parseSpec } from './grammar/spec/document.ts';
import type { SpecDiagnostic, SpecFiles, SpecType, SpecWorkflow } from './grammar/spec/schema.ts';
import { findTemplatePlaceholders, type PlaceholderFinding } from './placeholders.ts';
import { findStarterHints } from './starter-hints.ts';
import { reachesChatsUnnamed, STEERING_FILE_MAX_CHARS, steeringPromptChars } from './project-docs.ts';
import { qualityTargetsOf } from './quality-targets.ts';
import type { QualityTopic } from './quality-catalogue.ts';
import { MAX_SKILL_DESCRIPTION_CHARS, readSkillFrontMatter, SKILL_CATEGORIES, SKILL_RULE_ACTIONS, skillIssues, type SkillIssue } from './skills.ts';
import { noSourceMessage, requirementPlacesOf, SPEC_NO_SOURCE, withoutSource } from './source-coverage.ts';
import { writtenAnchorId } from './source-anchors.ts';
import { mapMeaningDifferences, type CompareMeanings } from './map-meaning.ts';
import { termsOfMap, type MapWord } from './map-words.ts';
import { findTermUses, TERM_LANGUAGES, termLanguageOf, termMeaningDifferences, type Term } from './terms.ts';
import { copiedFrom, SPEC_SOURCE_TWO_WAYS, sourceValueKey, valuesTaken, type SourceWithValues } from './source-readings.ts';
import { SPEC_TWO_WAYS, twoWaysIn } from './two-ways.ts';
import { variantFindings } from './variant-checks.ts';
import type { ProjectVariants } from './variant-marks.ts';
import { bodyOfMarkdown, frontMatterFieldIssues, frontMatterOfMarkdown, readFrontMatter, type FrontMatterFieldIssue, type FrontMatterProblem } from './steering/front-matter-rules.ts';

/** The documents the Specs product edits (`SpecDocumentKind` of `@nexgile/spec-editor`). */
export type SpecCheckDocumentKind = 'requirements' | 'bugfix' | 'design' | 'tasks' | 'steering' | 'product' | 'system_design' | 'skill' | 'feature' | 'contract';

export const SPEC_CHECK_DOCUMENT_KINDS: readonly SpecCheckDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'feature', 'contract'];

export interface SpecCheckFile {
  kind: SpecCheckDocumentKind;
  markdown: string;
}

export type SpecCheckSeverity = 'error' | 'warning' | 'info';

/** Which check found it; the Checks tab groups findings by it. */
export type SpecCheckSource = 'grammar' | 'ears' | 'analysis' | 'values' | 'variants' | 'bugfix' | 'migration' | 'placeholder' | 'quality' | 'ai' | 'terms' | 'sources' | 'frontMatter' | 'secret' | 'contract';

export const SPEC_CHECK_SOURCES: readonly SpecCheckSource[] = ['grammar', 'ears', 'analysis', 'values', 'variants', 'bugfix', 'migration', 'placeholder', 'quality', 'ai', 'terms', 'sources', 'frontMatter', 'secret', 'contract'];

export interface SpecCheckFinding {
  /** `EARS005`, `SPEC104`, `EARS_FORM`, `ANALYZE_AMBIGUITY`, `BUGFIX_MISSING`, `SPEC_PLACEHOLDER`, `SPEC_SECRET`, … */
  code: string;
  source: SpecCheckSource;
  severity: SpecCheckSeverity;
  /** The document it is in. */
  file: SpecCheckDocumentKind;
  /** The file name of an API contract (DSI-1: a spec may have several); absent for every other document. */
  document?: string;
  /** 1-based line in that document's Markdown. */
  line: number;
  /** In English, as the desktop words it. */
  message: string;
  /** For findings this package words itself: the i18n key the web app shows instead, and its values. */
  messageKey?: string;
  values?: Record<string, string | number>;
  criterionId?: string;
  /** 1-based column and length of the text it is about, when it is a part of the line (a placeholder). */
  column?: number;
  length?: number;
  suggestion?: string;
  /** What the text of `column` and `length` can be replaced by, as it stands (`SPEC_TERM`: the agreed word). */
  replacement?: string;
  /** What the text of `column` and `length` can mean, each as it can be written instead (`SPEC_TWO_WAYS`: "3 April 2027" and "4 March 2027"). */
  readings?: readonly [string, string];
  /** SCP-5: the topic of the catalogue of quality targets that puts a number to the vague word it is about. */
  qualityTopic?: QualityTopic;
  /** TRC-7: the place a source is missing at (`3`, `REQ-CHK-003`, `3~2`), where **Add source** puts one. */
  anchor?: string;
  /** #2547: the source whose passage can be read in two ways (`SPEC_SOURCE_TWO_WAYS`); `readings` are what a person can say that it means. */
  sourceId?: string;
  /** #2547: the sources of this place that say the same value in the same way (`SPEC_TWO_WAYS`), while nobody has said of them which is meant. */
  copiedFrom?: string[];
}

/** A credential the caller's check found: its line and the rule's name. */
export interface SpecCheckSecretHit {
  line: number;
  rule: string;
  label: string;
}

export interface SpecChecksOptions {
  /** The spec's name, for messages that name it (`lintSpec`). */
  name?: string;
  type?: SpecType;
  workflow?: SpecWorkflow;
  /** ART-23's credential check, given by the caller. */
  secrets?: (markdown: string) => readonly SpecCheckSecretHit[];
  /** The terms agreed for the project (`effectiveTerms`, DSI-4). */
  terms?: readonly Term[];
  /** USE-5: the words of the company map that whoever asks may see (`docs/specs/terms.md`). The project's own terms go before them. */
  mapWords?: readonly MapWord[];
  /** USE-5: what of a second sentence says something else than the first (`compareTexts` of the company map), given by the caller. Without it nothing is said of meanings. */
  compareMeanings?: CompareMeanings;
  /** LNG-3: the project's language, for a document that does not show its own. */
  language?: SpecLanguage;
  /**
   * SCP-5: the criteria an active test case covers, by ID; an empty list says that none has one (a product document's
   * never do). Without it (nobody knows yet, or quality targets are turned off) no target is said to have no proof.
   */
  tested?: readonly string[];
  /**
   * DSI-7: the AI test sets of the project; an empty list says that it has none. Without it (they are turned off, or nobody knows
   * yet) nothing is said about a feature that uses AI.
   */
  aiTestSets?: readonly AiTestSetFacts[];
  /**
   * TRC-7: the places of the requirements document that have a source, where the project wants one for every requirement;
   * an empty list says that none has. Without it (the project does not ask, or nobody knows yet) nothing is said.
   */
  sourced?: readonly string[];
  /** SCP-11: the requirements that are "not now", by ID: no task has to cover their criteria. */
  notNow?: readonly string[];
  /** SCP-10: the variants of the project. Without any, nothing is said about marks and criteria are compared as they stand. */
  variants?: ProjectVariants;
  /**
   * DPH-1: the page of a feature has the requirements of the product in the form of a spec's, so they are checked as there: the EARS form,
   * words without a measure, what is written twice. Without it (`specs.full_depth` is off) nothing is said about them.
   */
  featureRequirements?: boolean;
  /** #2547: days and amounts that can be two are found. Without it (`specs.two_ways` is off) nothing is said about them. */
  twoWays?: boolean;
  /** #2547: the sources of these documents whose passages have a day or an amount that can be two, by the kind of the document. */
  sourceValues?: ReadonlyArray<SourceWithValues & { file: SpecCheckDocumentKind }>;
}

export interface SpecFrontMatterCheck {
  file: 'steering' | 'product';
  problem: FrontMatterProblem | null;
  issues: FrontMatterFieldIssue[];
  /** The YAML did not parse and was read leniently. */
  readLeniently: boolean;
  /** Characters of the body a chat would get, and whether it is cut there. */
  promptChars: number;
  cut: boolean;
}

/** LNG-3: the language a document was read in. */
export interface SpecCheckLanguage {
  file: 'requirements' | 'bugfix';
  language: SpecLanguage;
  /** The checks this language has no words for yet, left out of the run. */
  unavailable: LanguageCheck[];
}

export interface SpecChecksResult {
  /** `lintSpec` over the spec's documents, each with its `file`. */
  diagnostics: SpecDiagnostic[];
  /** `lintEarsRequirements` of the requirements document, lines 1-based. */
  earsIssues: EarsLintIssue[];
  /** `analyzeRequirements` of the requirements document, lines 1-based; null without one. */
  analysis: RequirementsAnalysis | null;
  /** `validateBugfixMd` of the bugfix document; null without one. */
  bugfix: BugfixIssue[] | null;
  placeholders: Array<PlaceholderFinding & { file: SpecCheckDocumentKind }>;
  frontMatter: SpecFrontMatterCheck[];
  /** `traceSpec` of the spec: each criterion with the tasks that name it; null without requirements.md or bugfix.md. */
  traceability: SpecTraceability | null;
  /** LNG-3: the language each of the spec's documents with criteria was read in. */
  languages: SpecCheckLanguage[];
  /** Everything above in one shape, by document, line and severity; at most {@link MAX_SPEC_CHECK_FINDINGS}. */
  findings: SpecCheckFinding[];
  /** Findings left out past {@link MAX_SPEC_CHECK_FINDINGS}. */
  omitted: number;
}

/** The credentials the caller's check found, as findings: one a line, however many rules match it (an API token and a Stripe key, say). */
export function secretFindings(file: SpecCheckDocumentKind, hits: readonly SpecCheckSecretHit[], document?: string): SpecCheckFinding[] {
  const lines = new Set<number>();
  const findings: SpecCheckFinding[] = [];
  for (const hit of hits) {
    if (lines.has(hit.line)) continue;
    lines.add(hit.line);
    findings.push({
      code: 'SPEC_SECRET',
      source: 'secret',
      severity: 'warning',
      file,
      ...(document === undefined ? {} : { document }),
      line: Math.max(1, hit.line),
      message: `This line looks like a credential (${hit.label}). Remove it: the document is exported to a repository.`,
      messageKey: 'specs.productDocs.checks.secret',
      values: { rule: hit.label },
    });
  }
  return findings;
}

/**
 * A task that names a criterion or a task that is not there (SPEC102, SPEC103), in the words of the app: the grammar's message names the
 * files of a repository, and whoever reads the page sees none.
 */
function namesNothing({ code, message }: Pick<SpecDiagnostic, 'code' | 'message'>): { messageKey?: string; values?: Record<string, string> } {
  const [, task, id] = /^Task (\S+) (?:names criterion|depends on task) (\S+), which \S+ does not define\.$/.exec(message) ?? [];
  if (!task || !id) return {};
  return { messageKey: code === 'SPEC102' ? 'specs.productDocs.checks.noSuchCriterion' : 'specs.productDocs.checks.noSuchTask', values: { task, id } };
}

/** The most findings one result lists (a document full of placeholders would otherwise list thousands). */
export const MAX_SPEC_CHECK_FINDINGS = 1000;

const SPEC_FILE_KINDS = ['requirements', 'bugfix', 'design', 'tasks'] as const;
const SEVERITY_ORDER: Record<SpecCheckSeverity, number> = { error: 0, warning: 1, info: 2 };

/** The 1-based line of a bugfix section's `## ` heading, or 1 when the section is missing. */
function bugfixSectionLine(markdown: string, section: BugfixSectionId): number {
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const heading = /^#{2}\s+(.+?)\s*$/.exec(lines[i]!);
    if (heading && bugfixSectionOfHeading(heading[1]!.trim()) === section) return i + 1;
  }
  return 1;
}

/** The line the body starts on, after the front matter (1 without front matter). */
function bodyStartLine(markdown: string): number {
  const body = bodyOfMarkdown(markdown);
  const head = markdown.replace(/^﻿/, '').slice(0, markdown.replace(/^﻿/, '').length - body.length);
  return head.split(/\r?\n/).length;
}

/** The 1-based line of the front matter's top-level `inclusion` key in `markdown`, or 1 when it is not found. */
function inclusionLine(markdown: string): number {
  const lines = markdown.replace(/^\ufeff/, '').split(/\r?\n/);
  for (let i = 1; i < lines.length && !/^---[ \t]*$/.test(lines[i]!); i++) if (/^inclusion[ \t]*:/.test(lines[i]!)) return i + 1;
  return 1;
}

/** `validateBugfixMd` words its issues without codes; these follow its five sentences. */
function bugfixCode(issue: BugfixIssue): string {
  if (issue.message.startsWith('Missing')) return 'BUGFIX_MISSING';
  if (issue.message.endsWith('is still empty.')) return 'BUGFIX_EMPTY';
  if (issue.message.includes('placeholders')) return 'BUGFIX_PLACEHOLDERS';
  if (issue.section === 'current') return 'BUGFIX_NO_STEPS';
  return issue.section === 'expected' ? 'BUGFIX_NO_EARS' : 'BUGFIX_INCOMPLETE';
}

function analysisCode(finding: RequirementsFinding): string {
  return `ANALYZE_${finding.category.toUpperCase().replace(/-/g, '_')}`;
}

const FRONT_MATTER_PROBLEM: Record<FrontMatterProblem, { code: string; key: string; message: string }> = {
  too_large: {
    code: 'SPEC_FRONT_MATTER_COMPLEX',
    key: 'specs.productDocs.checks.frontMatterComplex',
    message: 'This front matter is too large or complex to edit here; it is kept as written.',
  },
  too_complex: {
    code: 'SPEC_FRONT_MATTER_COMPLEX',
    key: 'specs.productDocs.checks.frontMatterComplex',
    message: 'This front matter is too large or complex to edit here; it is kept as written.',
  },
  invalid: {
    code: 'SPEC_FRONT_MATTER_INVALID',
    key: 'specs.productDocs.checks.frontMatterInvalid',
    message: 'This front matter is not valid YAML; the desktop reads it leniently.',
  },
};

const FIELD_ISSUE: Record<FrontMatterFieldIssue, { code: string; key: string; message: string }> = {
  patterns_required: {
    code: 'SPEC_FRONT_MATTER_PATTERNS',
    key: 'specs.productDocs.checks.patternsRequired',
    message: 'A File match document needs at least one file pattern; without one no chat reads it.',
  },
  description_required: {
    code: 'SPEC_FRONT_MATTER_DESCRIPTION',
    key: 'specs.productDocs.checks.descriptionRequired',
    message: 'An Auto document needs a description; the agent reads it to decide whether to read the document.',
  },
  invalid_name: {
    code: 'SPEC_FRONT_MATTER_NAME',
    key: 'specs.productDocs.checks.invalidName',
    message: 'The name can hold only letters, digits, dots, dashes and underscores, and cannot end in .md.',
  },
};

/** SSK-1: what the checks say about a skill's front matter. */
const SKILL_ISSUE_WORDS: Record<SkillIssue, { code: string; key: string; message: string }> = {
  description_required: {
    code: 'SKILL_DESCRIPTION_MISSING',
    key: 'specs.skills.checks.descriptionRequired',
    message: 'This skill has no description; the agent reads the description to decide when to use the skill.',
  },
  description_too_long: {
    code: 'SKILL_DESCRIPTION_TOO_LONG',
    key: 'specs.skills.checks.descriptionTooLong',
    message: `The description is longer than ${MAX_SKILL_DESCRIPTION_CHARS} characters; shorten it to what the agent needs to choose the skill.`,
  },
  category_unknown: {
    code: 'SKILL_CATEGORY_UNKNOWN',
    key: 'specs.skills.checks.categoryUnknown',
    message: `The category is none of ${SKILL_CATEGORIES.join(', ')}; the skill is listed under general.`,
  },
  front_matter_invalid: {
    code: 'SKILL_FRONT_MATTER_INVALID',
    key: 'specs.skills.checks.frontMatterInvalid',
    message: 'The front matter is not valid YAML, or too large or complex to read; the agent may not read the skill as written.',
  },
  rules_unknown: {
    code: 'SKILL_RULES_UNKNOWN',
    key: 'specs.skills.checks.rulesUnknown',
    message: `The rules name an action the app does not know; only ${SKILL_RULE_ACTIONS.join(', ')} tie a skill to writing.`,
  },
};

/** The desktop's EARS linter and analysis over the requirements of one document, with 1-based lines. */
function checkRequirements(parsed: ParsedRequirementsMd, file: 'requirements' | 'feature', variants: ProjectVariants | undefined) {
  const findings: SpecCheckFinding[] = [];
  const issues = lintEarsRequirements(parsed);
  const earsIssues = issues.map((issue) => ({ ...issue, line: issue.line + 1 }));
  for (const issue of earsIssues) {
    // the grammar, which reads no feature, names these lines too (EARS007)
    if (issue.language && file === 'requirements') continue;
    findings.push({
      code: issue.severity === 'error' ? 'EARS_FORM' : 'EARS_CASE',
      source: 'ears',
      severity: issue.severity,
      file,
      line: issue.line,
      message: issue.message,
      criterionId: issue.criterionId,
    });
  }
  const raw = analyzeRequirements(parsed, { earsIssues: issues, variants });
  const analysis: RequirementsAnalysis = { ...raw, findings: raw.findings.map((f) => (f.line === undefined ? f : { ...f, line: f.line + 1 })) };
  for (const f of analysis.findings) {
    if (f.category === 'ears') continue;
    // the page of a feature has sections of its own, and none that is called an introduction
    if (file === 'feature' && f.category === 'structure' && f.line === undefined) continue;
    findings.push({
      code: analysisCode(f),
      source: 'analysis',
      severity: f.severity,
      file,
      line: f.line ?? 1,
      message: f.message,
      ...(f.criterionId ? { criterionId: f.criterionId } : {}),
      ...(f.suggestion ? { suggestion: f.suggestion } : {}),
      ...(f.qualityTopic ? { qualityTopic: f.qualityTopic } : {}),
    });
  }
  return { findings, earsIssues, analysis };
}

/** The checks of a spec's documents, or of one product, steering or skill document. Pure. */
export function runSpecChecks(files: readonly SpecCheckFile[], options: SpecChecksOptions = {}): SpecChecksResult {
  const byKind = new Map<SpecCheckDocumentKind, string>();
  for (const file of files) if (file.kind !== 'contract' && !byKind.has(file.kind)) byKind.set(file.kind, file.markdown);
  const findings: SpecCheckFinding[] = [];

  // The grammar, over the spec's documents together
  const specFiles: SpecFiles = {};
  for (const kind of SPEC_FILE_KINDS) {
    const markdown = byKind.get(kind);
    if (markdown !== undefined) specFiles[kind] = markdown;
  }
  let diagnostics: SpecDiagnostic[] = [];
  let traceability: SpecTraceability | null = null;
  const languages: SpecCheckLanguage[] = [];
  if (Object.keys(specFiles).length > 0) {
    const type = options.type ?? (specFiles.bugfix !== undefined ? 'bugfix' : 'feature');
    // parseSpec reads `workflow` only when it is set
    const doc = parseSpec(options.name ?? 'spec', specFiles, { type, workflow: options.workflow } as Parameters<typeof parseSpec>[2], { language: options.language });
    const notNow = new Set(options.notNow);
    traceability = traceSpec(doc, notNow);
    const left = new Set(traceability?.criteria.filter((c) => c.notNow).map((c) => `${c.file} ${c.line}`));
    diagnostics = lintSpec(doc, options.workflow ? { workflow: options.workflow } : undefined).filter((d) => d.code !== 'SPEC104' || !left.has(`${d.file} ${d.line}`));
    for (const file of ['requirements', 'bugfix'] as const) {
      if (!doc[file]) continue;
      const language = doc[file].language ?? DEFAULT_SPEC_LANGUAGE;
      languages.push({ file, language, unavailable: unavailableChecks(language) });
      const written = writtenLanguage(specFiles[file]!);
      if (!written || specLanguageOf(written.value)) continue;
      const names = SPEC_LANGUAGES.map((code) => `${code} (${EARS_LANGUAGES[code].name})`).join(', ');
      findings.push({
        code: 'SPEC_LANGUAGE_UNKNOWN',
        source: 'frontMatter',
        severity: 'warning',
        file,
        line: written.line,
        message: `The language "${written.value.slice(0, 100)}" is none of ${names}; the document is checked as ${EARS_LANGUAGES[language].englishName}.`,
        messageKey: 'specs.productDocs.checks.languageUnknown',
        values: { value: written.value.slice(0, 100), languages: names, language: EARS_LANGUAGES[language].name },
      });
    }
    for (const d of diagnostics) {
      findings.push({ code: d.code, source: 'grammar', severity: d.severity, file: d.file ?? 'requirements', line: Math.max(1, d.line), message: d.message, ...namesNothing(d) });
    }
  }

  // The desktop's EARS linter and analysis, on the requirements document
  let earsIssues: EarsLintIssue[] = [];
  let analysis: RequirementsAnalysis | null = null;
  let parsed: ParsedRequirementsMd | undefined;
  const requirements = byKind.get('requirements');
  if (requirements !== undefined) {
    parsed = parseRequirementsMd(requirements, { language: options.language });
    const read = checkRequirements(parsed, 'requirements', options.variants);
    ({ earsIssues, analysis } = read);
    findings.push(...read.findings);
  }

  // DPH-1: the requirements on the page of a feature
  const feature = options.featureRequirements ? byKind.get('feature') : undefined;
  if (feature !== undefined) {
    const page = parseRequirementsMd(feature, { language: options.language });
    // a page without any (a folder, or rules of one line each) lacks nothing
    if (page.requirements.length > 0) findings.push(...checkRequirements(page, 'feature', options.variants).findings);
  }

  // SCP-10: for whom each rule holds, and the values that differ
  for (const [file, markdown] of options.variants?.length ? byKind : []) {
    if (file === 'skill') continue;
    const lines = markdown.split(/\r?\n/);
    for (const f of variantFindings(markdown, file, options.variants!, file === 'requirements' ? parsed : undefined)) {
      const at = f.part === undefined ? -1 : lines[f.line]!.indexOf(f.part);
      findings.push({
        code: f.code,
        source: 'variants',
        severity: f.severity,
        file,
        line: f.line + 1,
        message: f.message,
        messageKey: `specs.variants.checks.${f.key}`,
        values: f.values,
        ...(at >= 0 ? { column: at + 1, length: f.part!.length } : {}),
        ...(file === 'requirements' && f.rule ? { criterionId: f.rule } : {}),
      });
    }
  }

  // The bugfix document's sections
  let bugfix: BugfixIssue[] | null = null;
  const bugfixMd = byKind.get('bugfix');
  if (bugfixMd !== undefined) {
    bugfix = validateBugfixMd(bugfixMd, languages.find((l) => l.file === 'bugfix')?.language);
    for (const issue of bugfix) {
      findings.push({
        code: bugfixCode(issue),
        source: 'bugfix',
        severity: issue.severity,
        file: 'bugfix',
        line: bugfixSectionLine(bugfixMd, issue.section),
        message: issue.message,
      });
    }
  }

  // RPL-2: the tables of a spec that moves data
  for (const [file, check] of [['requirements', checkMigrationChecks], ['design', checkMapping]] as const) {
    const markdown = byKind.get(file);
    if (markdown === undefined) continue;
    for (const f of check(markdown)) {
      findings.push({ code: f.code, source: 'migration', severity: f.severity, file, line: f.line, message: f.message, messageKey: `specs.migration.checks.${f.key}`, values: f.values });
    }
  }

  // SCP-5: quality targets nothing shows to be reached. A product document's criteria have no test cases of their own.
  for (const file of ['requirements', 'product'] as const) {
    const markdown = byKind.get(file);
    if (markdown === undefined || !options.tested) continue;
    const tested = new Set(file === 'requirements' ? options.tested : []);
    for (const target of qualityTargetsOf(markdown, { language: options.language, ...(file === 'requirements' ? { parsed } : {}) }).targets) {
      if (target.measuredBy || tested.has(target.criterionId)) continue;
      // DSI-7 says that it has no test set
      if (file === 'requirements' && options.aiTestSets && isAiTargetName(target.name)) continue;
      findings.push({
        code: 'SPEC_QUALITY_NO_PROOF',
        source: 'quality',
        severity: 'info',
        file,
        line: target.line,
        message: `Quality target ${target.criterionId} (${target.name}) has no proof: ${file === 'product' ? 'name what measures it' : 'cover it with a test case, or name what measures it'}.`,
        messageKey: file === 'product' ? 'specs.quality.checks.noMeasurement' : 'specs.quality.checks.noProof',
        values: { id: target.criterionId, name: target.name },
        criterionId: target.criterionId,
      });
    }
  }

  // DSI-7: what is still open about a feature that uses AI
  if (requirements !== undefined && options.aiTestSets) {
    // the names of what is open are those the document uses, also where the project writes in another language
    const language = languages.find((l) => l.file === 'requirements')?.language ?? options.language;
    for (const f of aiFindings(requirements, options.aiTestSets, { language, parsed })) {
      findings.push({ code: f.code, source: 'ai', severity: f.severity, file: 'requirements', line: f.line, message: f.message, messageKey: `specs.ai.checks.${f.key}`, values: f.values, ...(f.criterionId ? { criterionId: f.criterionId } : {}), ...(f.code === 'SPEC_AI_NO_TARGET' ? { qualityTopic: 'ai_answers' as const } : {}) });
    }
  }

  // TRC-7: requirements that nobody named a source for, where the project asks for one
  if (requirements !== undefined && options.sourced) {
    for (const { id, line } of withoutSource(requirementPlacesOf(requirements), new Set(options.sourced))) {
      findings.push({
        code: SPEC_NO_SOURCE,
        source: 'sources',
        severity: 'warning',
        file: 'requirements',
        line,
        message: noSourceMessage(id),
        messageKey: 'specs.sources.without.finding',
        values: { id: writtenAnchorId(id).id },
        anchor: id,
      });
    }
  }

  // Placeholders, front matter and credentials, document by document
  const placeholders: SpecChecksResult['placeholders'] = [];
  const frontMatter: SpecFrontMatterCheck[] = [];
  for (const [kind, markdown] of byKind) {
    for (const p of [...findTemplatePlaceholders(markdown), ...findStarterHints(markdown)].sort((a, b) => a.line - b.line || a.column - b.column)) {
      placeholders.push({ ...p, file: kind });
      findings.push({
        code: p.code,
        source: 'placeholder',
        severity: 'info',
        file: kind,
        line: p.line,
        message: p.message,
        messageKey: 'specs.productDocs.checks.placeholder',
        values: { placeholder: p.placeholder },
        column: p.column,
        length: p.placeholder.length,
      });
    }

    const ofSources = (options.sourceValues ?? []).filter(({ file }) => file === kind);
    if (options.twoWays && kind !== 'skill') {
      const copied = copiedFrom(markdown, kind, ofSources);
      for (const value of twoWaysIn(markdown, { project: options.language })) {
        const [first, second] = value.readings;
        const from = copied(value);
        findings.push({
          code: SPEC_TWO_WAYS,
          source: 'values',
          severity: 'warning',
          file: kind,
          line: value.line,
          message: `${value.written} can be read in two ways: ${first}, or ${second}.`,
          messageKey: value.kind === 'day' ? 'specs.productDocs.checks.twoWays.day' : 'specs.productDocs.checks.twoWays.amount',
          values: { found: value.written, first, second },
          column: value.column,
          length: value.written.length,
          readings: value.readings,
          ...(from.length > 0 ? { copiedFrom: from } : {}),
        });
      }
    }

    for (const taken of valuesTaken(markdown, kind, ofSources, options.language)) {
      const { value: { written: passage, meant, like }, readings } = taken;
      const [says, other] = [readings[taken.says], readings[taken.says === 0 ? 1 : 0]];
      findings.push({
        code: SPEC_SOURCE_TWO_WAYS,
        source: 'values',
        severity: meant === undefined ? 'warning' : 'error',
        file: kind,
        line: taken.line,
        message: meant === undefined
          ? `${taken.name || 'The source'} says ${passage}, which can be read in two ways: ${says}, as it is here, or ${other}.`
          : `${passage} in ${taken.name || 'the source'} means ${other}, ${like === undefined ? '' : `read in the same way as ${like}, `}and here it is ${says}.`,
        messageKey: `specs.productDocs.checks.twoWays.${meant === undefined ? 'source' : like === undefined ? 'sourceOther' : 'sourceOtherLike'}${taken.name ? '' : 'Unnamed'}`,
        values: { passage, name: taken.name, says, other, found: taken.written, key: sourceValueKey(taken.value), ...(like === undefined ? {} : { like }) },
        column: taken.column,
        length: taken.written.length,
        sourceId: taken.sourceId,
        ...(meant === undefined ? { readings } : { replacement: other }),
      });
    }

    if (options.terms && options.terms.length > 0 && kind !== 'skill') {
      for (const use of findTermUses(markdown, options.terms)) {
        findings.push({
          code: 'SPEC_TERM',
          source: 'terms',
          severity: 'info',
          file: kind,
          line: use.line,
          message: `${use.found}: this project says ${use.term}.`,
          messageKey: 'specs.terms.checks.avoid',
          values: { found: use.found, term: use.term },
          column: use.column,
          length: use.length,
          replacement: use.replacement,
        });
      }
      for (const entry of termMeaningDifferences(markdown, options.terms)) {
        findings.push({
          code: 'SPEC_TERM_MEANING',
          source: 'terms',
          severity: 'info',
          file: kind,
          line: entry.line,
          message: `The project's terms give ${entry.term} another meaning: ${entry.listMeaning}`,
          messageKey: 'specs.terms.checks.meaning',
          values: { term: entry.term, meaning: entry.listMeaning },
          column: entry.column,
          length: entry.length,
        });
      }
    }

    if (options.mapWords && options.mapWords.length > 0 && kind !== 'skill') {
      // a word that the project defines itself means that here, whatever the map says; one that it took from the map is the map's
      const own = (options.terms ?? []).filter(({ entry }) => entry === undefined);
      const ofMap = termsOfMap(options.mapWords, own, termLanguageOf(markdown.slice(0, 20_000), TERM_LANGUAGES.find((language) => language === options.language) ?? 'en'));
      for (const use of findTermUses(markdown, ofMap)) {
        if (findings.some((f) => f.code === 'SPEC_TERM' && f.file === kind && f.line === use.line && f.column === use.column)) continue;
        const term = ofMap.find(({ id }) => id === use.termId);
        findings.push({
          code: 'SPEC_MAP_TERM',
          source: 'terms',
          severity: 'info',
          file: kind,
          line: use.line,
          message: `${use.found}: the company map says ${term?.shown ?? use.term}.`,
          messageKey: 'specs.terms.checks.mapAvoid',
          values: { found: use.found, term: term?.shown ?? use.term },
          column: use.column,
          length: use.length,
          ...(term?.shown === undefined && { replacement: use.replacement }),
        });
      }
      for (const found of options.compareMeanings ? mapMeaningDifferences(markdown, [...own, ...ofMap], options.compareMeanings) : []) {
        findings.push({
          code: 'SPEC_MAP_MEANING',
          source: 'terms',
          severity: 'warning',
          file: kind,
          line: found.line,
          message: `${found.by}: the company map says something else of ${found.term}: ${found.meaning}`,
          messageKey: 'specs.terms.checks.mapMeaning',
          values: { by: found.by, term: found.term, meaning: found.meaning },
          column: found.column,
          length: found.length,
        });
      }
    }

    if (kind === 'steering' || kind === 'product') {
      const state = readFrontMatter(frontMatterOfMarkdown(markdown));
      const issues = frontMatterFieldIssues(state.fields);
      const promptChars = steeringPromptChars(bodyOfMarkdown(markdown));
      const cut = reachesChatsUnnamed(state.fields.inclusion) && promptChars > STEERING_FILE_MAX_CHARS;
      frontMatter.push({ file: kind, problem: state.problem, issues, readLeniently: Boolean(state.warning), promptChars, cut });
      const problem = state.problem === 'invalid' || (state.problem === null && state.warning) ? FRONT_MATTER_PROBLEM.invalid : state.problem ? FRONT_MATTER_PROBLEM[state.problem] : null;
      if (problem) findings.push({ code: problem.code, source: 'frontMatter', severity: 'warning', file: kind, line: 1, message: problem.message, messageKey: problem.key });
      if (state.unknownInclusion !== undefined) {
        findings.push({
          code: 'SPEC_FRONT_MATTER_INCLUSION',
          source: 'frontMatter',
          severity: 'warning',
          file: kind,
          line: inclusionLine(markdown),
          message: `Inclusion "${state.unknownInclusion}" is not always, fileMatch, manual or auto; coding agents read this document as always.`,
          messageKey: 'specs.productDocs.checks.unknownInclusion',
          values: { value: state.unknownInclusion },
        });
      }
      for (const issue of issues) {
        const words = FIELD_ISSUE[issue];
        findings.push({ code: words.code, source: 'frontMatter', severity: 'warning', file: kind, line: 1, message: words.message, messageKey: words.key });
      }
      if (cut) {
        findings.push({
          code: 'SPEC_STEERING_CUT',
          source: 'frontMatter',
          severity: 'info',
          file: kind,
          line: bodyStartLine(markdown),
          message: `Only the first ${STEERING_FILE_MAX_CHARS} characters reach the agent in a chat. This document has ${promptChars}.`,
          messageKey: 'specs.productDocs.promptTooLong',
          values: { max: STEERING_FILE_MAX_CHARS, count: promptChars },
        });
      }
    }

    if (kind === 'skill') {
      const fm = readSkillFrontMatter(markdown);
      for (const issue of skillIssues(fm)) {
        const words = SKILL_ISSUE_WORDS[issue];
        findings.push({
          code: words.code,
          source: 'frontMatter',
          severity: 'warning',
          file: kind,
          line: 1,
          message: words.message,
          messageKey: words.key,
          values: { max: MAX_SKILL_DESCRIPTION_CHARS },
        });
      }
    }

    findings.push(...secretFindings(kind, options.secrets?.(markdown) ?? []));
  }

  const order = new Map(SPEC_CHECK_DOCUMENT_KINDS.map((kind, i) => [kind, i]));
  findings.sort(
    (a, b) =>
      order.get(a.file)! - order.get(b.file)! ||
      a.line - b.line ||
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.column ?? 0) - (b.column ?? 0) ||
      a.code.localeCompare(b.code),
  );
  const omitted = Math.max(0, findings.length - MAX_SPEC_CHECK_FINDINGS);
  return { diagnostics, earsIssues, analysis, bugfix, placeholders, frontMatter, traceability, languages, findings: omitted ? findings.slice(0, MAX_SPEC_CHECK_FINDINGS) : findings, omitted };
}
