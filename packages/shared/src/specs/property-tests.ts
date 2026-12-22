/**
 * Property-based tests generated from a spec's requirements (E5-9, KR-77).
 *
 * Optional step of a spec. When the user chooses it:
 *
 * 1. The app reads the spec's `requirements.md`, turns every acceptance
 *    criterion (EARS: WHEN / IF / WHILE / WHERE / THE … SHALL) into a
 *    correctness property, and writes them to the spec's `properties.md`.
 * 2. It detects the project's property-based testing library (fast-check,
 *    Hypothesis, proptest, jqwik, rapid, …) and starts an agent turn that
 *    writes one property-based test per property, runs them, and records the
 *    test location and result for each property in `properties.md`.
 *
 * Bugfix specs (`bugfix.md`) work the same way: their expected-behaviour
 * criteria become properties.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { isAbsolute, join, relative, sep } from 'path';
import { parseEarsStatement } from '@nexgile/spec-model/ears';
import { criterionLanguage, englishRequirementHeading, isTranslatedCriteriaLabel, isTranslatedHeading, translatedUserStory, type SpecHeadingId } from '@nexgile/spec-model/ears-languages';
import type { PropertyTestEntry, PropertyTestStatus } from '@nexgile/spec-model/types';

export type { PropertyTestEntry, PropertyTestStatus } from '@nexgile/spec-model/types';

// ============================================================
// Requirements parsing
// ============================================================

export type EarsKind = 'event' | 'state' | 'unwanted' | 'optional' | 'complex' | 'ubiquitous' | 'other';

export interface AcceptanceCriterion {
  /** `1.2` = requirement 1, criterion 2. */
  id: string;
  index: number;
  text: string;
  kind: EarsKind;
}

export interface ParsedRequirement {
  /** `1`, `2`, … in document order (or the number in the heading). */
  id: string;
  title: string;
  userStory?: string;
  criteria: AcceptanceCriterion[];
}

const HEADING = /^(#{2,4})\s+(.*)$/;
/** Sections of a German or French document that hold no criteria. */
const TRANSLATED_SECTIONS: readonly SpecHeadingId[] = ['document', 'introduction', 'terminology', 'requirements', 'current', 'unchanged', 'rootCause'];
const LIST_ITEM = /^\s*(?:(\d+)[.)]|[-*+])\s+(.*)$/;

/** The language of a criterion written in German or French (LNG-3), or null: read as English. */
function translatedLanguage(text: string): 'de' | 'fr' | null {
  const language = criterionLanguage(text);
  return language === 'en' ? null : language;
}

/** Classify an acceptance criterion by its EARS pattern. */
export function classifyEars(text: string): EarsKind {
  const language = translatedLanguage(text);
  if (language) return parseEarsStatement(text, language)?.pattern ?? 'other';
  const t = text.replace(/\*\*/g, '').trim().toUpperCase();
  const hasShall = /\bSHALL\b/.test(t);
  const starts = (word: string) => new RegExp(`^${word}\\b`).test(t);
  const keywords = ['WHEN', 'WHILE', 'IF', 'WHERE'].filter(k => new RegExp(`\\b${k}\\b`).test(t));
  if (!hasShall) return 'other';
  if (keywords.length > 1 && (starts('WHEN') || starts('WHILE') || starts('WHERE'))) return 'complex';
  if (starts('IF')) return 'unwanted';
  if (starts('WHEN')) return 'event';
  if (starts('WHILE')) return 'state';
  if (starts('WHERE')) return 'optional';
  if (starts('THE') || starts('THE SYSTEM')) return 'ubiquitous';
  return 'other';
}

/**
 * Parse `requirements.md` (or the criteria of `bugfix.md`): every `##`–`####`
 * heading that has a numbered or bulleted list under an "Acceptance Criteria"
 * (or "Expected behavior") sub-heading becomes a requirement. Lists directly
 * under a requirement heading count too.
 */
export function parseRequirements(markdown: string): ParsedRequirement[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const requirements: ParsedRequirement[] = [];
  let current: ParsedRequirement | null = null;
  let inCriteria = false;
  let currentLevel = 0;

  const flush = () => {
    if (current && current.criteria.length > 0) requirements.push(current);
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const written = heading[2]!.replace(/\*\*/g, '').trim();
      // `Anforderung 2: Titel` is read as `Requirement 2: Titel` (LNG-3)
      const title = englishRequirementHeading(written);
      if ((/acceptance criteria|expected behaviou?r|criteria/i.test(title) || isTranslatedHeading('criteria', title) || isTranslatedHeading('expected', title)) && current) {
        inCriteria = true;
        continue;
      }
      const looksLikeRequirement = /^(?:requirement\s+)?\d+(?:\.\d+)*\b/i.test(title);
      if (current && level > currentLevel && !looksLikeRequirement && (current as ParsedRequirement).criteria.length > 0) {
        // Another sub-heading of the same requirement (e.g. "Notes")
        inCriteria = false;
        continue;
      }
      flush();
      if (/^(requirements?( document)?|introduction|overview|glossary|summary|context|background|current behaviou?r|steps to reproduce)$/i.test(title) || TRANSLATED_SECTIONS.some((id) => isTranslatedHeading(id, title))) {
        inCriteria = false;
        continue;
      }
      const numbered = /^(?:requirement\s+)?(\d+(?:\.\d+)*)[.:)]?\s*[:\-–]?\s*(.*)$/i.exec(title);
      const id = numbered ? numbered[1]! : String(requirements.length + 1);
      const name = numbered ? (numbered[2]!.trim() || `Requirement ${id}`) : title;
      current = { id, title: name, criteria: [] };
      currentLevel = level;
      inCriteria = false;
      continue;
    }
    if (!current) continue;
    const req: ParsedRequirement = current;

    const story = /^\s*\*\*user story:?\*\*:?\s*(.*)$/i.exec(line)?.[1] ?? translatedUserStory(line);
    if (story !== null) {
      req.userStory = story.trim();
      continue;
    }
    if (isTranslatedCriteriaLabel(line)) {
      inCriteria = true;
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const text = item[2]!.trim();
      const kind = classifyEars(text);
      // Outside an "Acceptance Criteria" section only EARS-shaped items count
      if (!inCriteria && kind === 'other') continue;
      // Continuation lines of the same item
      let full = text;
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]!) && !LIST_ITEM.exec(lines[i + 1]!)) {
        full += ` ${lines[++i]!.trim()}`;
      }
      const index = req.criteria.length + 1;
      req.criteria.push({ id: `${req.id}.${index}`, index, text: full, kind: classifyEars(full) });
    }
  }
  flush();
  return requirements;
}

// ============================================================
// Properties
// ============================================================

export interface CorrectnessProperty {
  /** `P1.2` for requirement 1, criterion 2. */
  id: string;
  requirementId: string;
  requirementTitle: string;
  criterionId: string;
  criterion: string;
  kind: EarsKind;
  /** The universally quantified statement a property-based test checks. */
  statement: string;
}

interface EarsParts {
  /** The WHEN / IF / WHILE / WHERE clause, without its keyword. */
  condition: string | null;
  /** Who acts ("the cart"). */
  subject: string;
  /** What it shall do. */
  response: string;
}

/** Split an EARS sentence into condition, subject and response. */
export function splitEars(text: string): EarsParts {
  const plain = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const shall = /^(.*?)\bSHALL\b\s*(.*)$/i.exec(plain);
  if (!shall) return { condition: null, subject: 'the system', response: plain };
  const before = shall[1]!.trim();
  const response = shall[2]!.trim();
  let condition: string | null = null;
  let subject = before;
  const keyword = /^(WHEN|IF|WHILE|WHERE)\b\s*/i.exec(before);
  if (keyword) {
    const rest = before.slice(keyword[0].length);
    // The last ", " or " THEN " ends the condition
    const then = /^(.*)(?:,\s*|\s+THEN\s+)(.*)$/i.exec(rest);
    if (then) {
      condition = then[1]!.trim();
      subject = then[2]!.trim();
    } else {
      // "WHEN x THE system SHALL y": the subject starts at the last "the"
      const matches = [...rest.matchAll(/\bthe\b/gi)].filter(m => (m.index ?? 0) > 0);
      const at = matches.length ? matches[matches.length - 1]!.index! : -1;
      condition = (at > 0 ? rest.slice(0, at) : rest).trim();
      subject = at > 0 ? rest.slice(at).trim() : 'the system';
    }
  }
  subject = subject.replace(/^the\b/i, 'the') || 'the system';
  return { condition, subject, response };
}

/** Restate an EARS criterion as a property: "For every …, … holds". */
export function criterionToProperty(text: string, kind: EarsKind): string {
  // a German or French sentence is not taken apart into an English one: the property is the criterion itself
  if (translatedLanguage(text)) kind = 'other';
  const { condition, subject, response } = splitEars(text);
  switch (kind) {
    case 'event':
      return `For every valid input and state in which ${condition ?? 'the event occurs'}, ${subject} shall ${response}.`;
    case 'unwanted':
      return `For every input or state in which ${condition ?? 'the condition holds'}, ${subject} shall ${response} (and never fail in another way).`;
    case 'state':
      return `For every sequence of operations performed while ${condition ?? 'the state holds'}, ${subject} shall ${response} after each operation.`;
    case 'optional':
      return `For every input where ${condition ?? 'the feature is enabled'}, ${subject} shall ${response}.`;
    case 'complex':
      return `For every input and state in which ${condition ?? 'the preconditions hold'}, ${subject} shall ${response}.`;
    case 'ubiquitous':
      return `For every valid input and state, ${subject} shall ${response}.`;
    default:
      return `For every valid input: ${text.replace(/\s+/g, ' ').trim().replace(/\.$/, '')}.`;
  }
}

/** One property per acceptance criterion. */
export function deriveProperties(requirements: ParsedRequirement[]): CorrectnessProperty[] {
  return requirements.flatMap(req => req.criteria.map(c => ({
    id: `P${c.id}`,
    requirementId: req.id,
    requirementTitle: req.title,
    criterionId: c.id,
    criterion: c.text,
    kind: c.kind,
    statement: criterionToProperty(c.text, c.kind),
  })));
}

// ============================================================
// Property-based testing library
// ============================================================

export interface PbtFramework {
  language: string;
  library: string;
  /** Install command when the library is missing. */
  install: string;
  /** Whether the library is already a dependency of the project. */
  installed: boolean;
}

function fileText(path: string): string {
  try {
    return readFileSync(path, 'utf-8');
  } catch {
    return '';
  }
}

/** Pick the property-based testing library for the project's main language. */
export function detectPbtFramework(projectRoot: string): PbtFramework {
  const pkg = fileText(join(projectRoot, 'package.json'));
  if (pkg) {
    const pm = existsSync(join(projectRoot, 'bun.lock')) || existsSync(join(projectRoot, 'bun.lockb')) ? 'bun add -d'
      : existsSync(join(projectRoot, 'pnpm-lock.yaml')) ? 'pnpm add -D'
        : existsSync(join(projectRoot, 'yarn.lock')) ? 'yarn add -D' : 'npm install -D';
    return { language: /typescript/.test(pkg) ? 'TypeScript' : 'JavaScript', library: 'fast-check', install: `${pm} fast-check`, installed: /"fast-check"/.test(pkg) };
  }
  const py = fileText(join(projectRoot, 'pyproject.toml')) + fileText(join(projectRoot, 'requirements.txt')) + fileText(join(projectRoot, 'requirements-dev.txt'));
  const hasPy = py.length > 0 || existsSync(join(projectRoot, 'setup.py'));
  if (hasPy) return { language: 'Python', library: 'Hypothesis', install: 'pip install hypothesis', installed: /hypothesis/i.test(py) };
  const cargo = fileText(join(projectRoot, 'Cargo.toml'));
  if (cargo) return { language: 'Rust', library: 'proptest', install: 'cargo add --dev proptest', installed: /proptest/.test(cargo) };
  const gomod = fileText(join(projectRoot, 'go.mod'));
  if (gomod) return { language: 'Go', library: 'rapid (pgregory.net/rapid)', install: 'go get pgregory.net/rapid', installed: /pgregory\.net\/rapid/.test(gomod) };
  const jvm = fileText(join(projectRoot, 'pom.xml')) + fileText(join(projectRoot, 'build.gradle')) + fileText(join(projectRoot, 'build.gradle.kts'));
  if (jvm) return { language: 'Java/Kotlin', library: 'jqwik', install: 'add net.jqwik:jqwik to the test dependencies', installed: /jqwik/.test(jvm) };
  const csproj = (() => {
    try {
      return readdirSync(projectRoot).some(name => name.endsWith('.csproj') || name.endsWith('.sln'));
    } catch {
      return false;
    }
  })();
  if (csproj) return { language: 'C#', library: 'FsCheck', install: 'dotnet add package FsCheck.Xunit', installed: false };
  return { language: 'the project language', library: 'the standard property-based testing library for the language', install: '', installed: false };
}

// ============================================================
// properties.md and the agent prompt
// ============================================================

export const PROPERTIES_FILE_NAME = 'properties.md';

const KIND_LABEL: Record<EarsKind, string> = {
  event: 'event-driven (WHEN)',
  state: 'state-driven (WHILE)',
  unwanted: 'unwanted behaviour (IF … THEN)',
  optional: 'optional feature (WHERE)',
  complex: 'complex',
  ubiquitous: 'ubiquitous (always)',
  other: 'free-form',
};

export function renderPropertiesDoc(specName: string, properties: CorrectnessProperty[], framework: PbtFramework, sourceFile: string): string {
  const lines = [
    `# Correctness properties: ${specName}`,
    '',
    `Derived from \`${sourceFile}\`. Each acceptance criterion is restated as a property that must hold for every input, and checked by a property-based test using ${framework.library} (${framework.language}).`,
    '',
  ];
  let lastReq = '';
  for (const p of properties) {
    if (p.requirementId !== lastReq) {
      lines.push(`## Requirement ${p.requirementId}: ${p.requirementTitle}`, '');
      lastReq = p.requirementId;
    }
    lines.push(
      `### ${p.id}`,
      '',
      `- Criterion ${p.criterionId} (${KIND_LABEL[p.kind]}): ${p.criterion}`,
      `- Property: ${p.statement}`,
      '- Test: _not written yet_',
      '- Status: _not run_',
      '',
    );
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function cleanValue(value: string): string | null {
  const v = value.trim().replace(/^_(.*)_$/, '$1').trim();
  return !v || /^not (written|run)( yet)?$/i.test(v) ? null : v;
}

function toStatus(value: string): PropertyTestStatus {
  const v = value.replace(/[*_`]/g, '').trim().toLowerCase();
  if (/^(not testable|untestable|not tested|skipped)/.test(v)) return 'not_testable';
  if (/^(fail|failed|failing|✗|❌)/.test(v)) return 'failed';
  if (/^(pass|passed|passing|ok|✓|✅)/.test(v)) return 'passed';
  return 'not_run';
}

/** Read the properties and their test results back from `properties.md`. */
export function parsePropertiesDoc(markdown: string): PropertyTestEntry[] {
  const entries: PropertyTestEntry[] = [];
  let current: PropertyTestEntry | null = null;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^###\s+(P[\w.-]+)\s*$/.exec(line.trim());
    if (heading) {
      current = { id: heading[1]!, criterion: '', statement: '', test: null, status: 'not_run', detail: null };
      entries.push(current);
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      current = null;
      continue;
    }
    if (!current) continue;
    const field = /^\s*[-*]\s+(Criterion|Property|Test|Status)\b[^:]*:\s*(.*)$/i.exec(line);
    if (!field) continue;
    const name = field[1]!.toLowerCase();
    const value = field[2]!.trim();
    if (name === 'criterion') {
      // "Criterion 1.2 (event-driven (WHEN)): text": the label ends at the first colon
      current.criterion = value;
    } else if (name === 'property') {
      current.statement = value;
    } else if (name === 'test') {
      current.test = cleanValue(value);
    } else {
      const v = cleanValue(value);
      current.status = v ? toStatus(v) : 'not_run';
      // "failed (counterexample: [])", "not testable: needs a browser" → the part after the status
      const rest = v?.replace(/^[*_`]*(not testable|untestable|not tested|skipped|failed|failing|fail|passed|passing|pass|ok|✓|✗|✅|❌)[*_`]*\s*[-–—:,]?\s*/i, '').replace(/^\((.*)\)$/, '$1').trim();
      current.detail = rest || null;
    }
  }
  return entries;
}

export interface PropertyTestsPlan {
  specDir: string;
  sourceFile: string;
  propertiesPath: string;
  properties: CorrectnessProperty[];
  framework: PbtFramework;
  prompt: string;
}

export function buildPropertyTestsPrompt(plan: Omit<PropertyTestsPlan, 'prompt'>): string {
  const { framework, propertiesPath, sourceFile, specDir, properties } = plan;
  return [
    `Write property-based tests for the spec in ${specDir}, derived from its ${sourceFile}.`,
    '',
    `The ${properties.length} correctness properties are listed in ${propertiesPath}, one per acceptance criterion. For each property:`,
    '',
    `1. Write a property-based test with ${framework.library} (${framework.language}) that generates many inputs and checks the property's statement. Choose generators that cover edge cases (empty, boundary, unicode, large values). Put the tests next to the project's existing tests, following its conventions, and name each test after its property id (for example "${properties[0]?.id ?? 'P1.1'}: …").`,
    '2. Add a comment in each test that links it to its requirement and criterion.',
    `3. If a property cannot be tested as stated (it needs a UI, a network, or is not observable), write the closest testable property and say why in ${propertiesPath}.`,
    '',
    framework.installed || !framework.install
      ? `${framework.library} is the library to use.`
      : `${framework.library} is not installed yet. Install it as a development dependency (\`${framework.install}\`) before writing the tests.`,
    '',
    `Run the new tests. In ${propertiesPath}, fill in each property's "Test" line with the file and test name, and its "Status" line with passed, failed (with the smallest counterexample the library found) or not testable. A failing property means the implementation does not meet the requirement: report it, do not weaken the property to make it pass.`,
    '',
    'Finish with a short summary: how many properties pass, fail, or could not be tested.',
  ].join('\n');
}

/**
 * Read a spec folder, write its `properties.md`, and return the plan with the
 * agent prompt. Throws when the spec has no requirements or bugfix file, or
 * no acceptance criteria could be found.
 */
export function preparePropertyTests(specDir: string, projectRoot: string, specName: string): PropertyTestsPlan {
  const rel = (path: string) => {
    const r = relative(projectRoot, path);
    return r && !r.startsWith('..') && !isAbsolute(r) ? r.split(sep).join('/') : path;
  };
  const sourceFile = ['requirements.md', 'bugfix.md'].find(name => existsSync(join(specDir, name)));
  if (!sourceFile) throw new Error('This spec has no requirements.md or bugfix.md yet');
  const requirements = parseRequirements(readFileSync(join(specDir, sourceFile), 'utf-8'));
  const properties = deriveProperties(requirements);
  if (properties.length === 0) {
    throw new Error(`No acceptance criteria found in ${sourceFile}. Add numbered criteria (for example "WHEN … THE SYSTEM SHALL …") first.`);
  }
  const framework = detectPbtFramework(projectRoot);
  const propertiesPath = join(specDir, PROPERTIES_FILE_NAME);
  writeFileSync(propertiesPath, renderPropertiesDoc(specName, properties, framework, sourceFile), 'utf-8');
  const base = { specDir, sourceFile, propertiesPath, properties, framework };
  return { ...base, prompt: buildPropertyTestsPrompt({ ...base, specDir: rel(specDir), propertiesPath: rel(propertiesPath) }) };
}
