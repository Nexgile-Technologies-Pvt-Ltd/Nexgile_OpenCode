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
 */

import {
  criterionIdFor,
  DEFAULT_REQUIREMENTS_STANDARD,
  formatStableRequirementId,
  idPrefixFromName,
  isDefaultRequirementsStandard,
  STABLE_CRITERION_ID_SOURCE,
  STABLE_REQUIREMENT_ID_SOURCE,
  type RequirementsStandard,
} from './requirement-ids.ts';

export type EarsPatternId = 'ubiquitous' | 'event' | 'state' | 'unwanted' | 'optional' | 'complex';

export interface EarsPattern {
  id: EarsPatternId;
  name: string;
  /** Template with `<placeholders>`. */
  template: string;
  /** When to use it. */
  description: string;
  example: string;
}

export const EARS_PATTERNS: readonly EarsPattern[] = [
  {
    id: 'event',
    name: 'Event-driven',
    template: 'WHEN <trigger> THEN THE <system> SHALL <response>',
    description: 'A response to an event or user action.',
    example: 'WHEN the user submits the sign-in form THEN THE system SHALL validate the email and password',
  },
  {
    id: 'unwanted',
    name: 'Unwanted behaviour',
    template: 'IF <unwanted condition> THEN THE <system> SHALL <response>',
    description: 'Errors, failures and other conditions the system must handle.',
    example: 'IF the password is wrong three times THEN THE system SHALL lock the account for 15 minutes',
  },
  {
    id: 'state',
    name: 'State-driven',
    template: 'WHILE <state> THE <system> SHALL <response>',
    description: 'Behaviour that holds for as long as a state lasts.',
    example: 'WHILE a file is uploading THE system SHALL show the upload progress',
  },
  {
    id: 'optional',
    name: 'Optional feature',
    template: 'WHERE <feature is included> THE <system> SHALL <response>',
    description: 'Behaviour that applies only when a feature or configuration is present.',
    example: 'WHERE two-factor sign-in is enabled THE system SHALL ask for a one-time code',
  },
  {
    id: 'ubiquitous',
    name: 'Ubiquitous',
    template: 'THE <system> SHALL <response>',
    description: 'Behaviour that always holds, with no trigger.',
    example: 'THE system SHALL store passwords only as salted hashes',
  },
  {
    id: 'complex',
    name: 'Complex',
    template: 'WHILE <state> WHEN <trigger> THEN THE <system> SHALL <response>',
    description: 'A trigger that only matters in a given state.',
    example: 'WHILE the editor is offline WHEN the user saves THEN THE system SHALL queue the change for sync',
  },
];

export function getEarsPattern(id: EarsPatternId): EarsPattern {
  return EARS_PATTERNS.find((p) => p.id === id)!;
}

/** Fill a pattern's placeholders. Missing values keep their `<placeholder>`. */
export function renderEars(
  id: EarsPatternId,
  fields: { trigger?: string; state?: string; condition?: string; feature?: string; system?: string; response?: string },
): string {
  const p = getEarsPattern(id);
  const fill = (s: string, key: string, value?: string) => (value?.trim() ? s.replace(key, value.trim()) : s);
  let out = p.template;
  out = fill(out, '<trigger>', fields.trigger);
  out = fill(out, '<state>', fields.state);
  out = fill(out, '<unwanted condition>', fields.condition);
  out = fill(out, '<feature is included>', fields.feature);
  out = fill(out, '<system>', fields.system);
  out = fill(out, '<response>', fields.response);
  return out;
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

/**
 * Parse one acceptance criterion. Returns null when the text is not EARS
 * (no SHALL, or clauses in an order EARS does not allow). Keywords are
 * matched case-insensitively; `isStrictEars` additionally wants them upper-case.
 */
export function parseEarsStatement(text: string): EarsStatement | null {
  const s = text.replace(/\s+/g, ' ').trim().replace(/[.;]$/, '');
  const shall = /\bshall\b/i.exec(s);
  if (!shall) return null;
  const head = s.slice(0, shall.index).trim().replace(/,\s*$/, '');
  let tail = s.slice(shall.index + shall[0].length).trim();
  let negative = false;
  if (/^not\b/i.test(tail)) {
    negative = true;
    tail = tail.replace(/^not\b\s*/i, '');
  }
  if (!tail) return null;

  // Split the head into keyword clauses; what follows the last clause (or THEN) is the subject.
  const upperHead = head.toUpperCase();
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
  if (pattern === 'ubiquitous' && subject.split(' ').length > 6) return null;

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
  const comma = text.lastIndexOf(',');
  if (comma > 0) return { clause: text.slice(0, comma).trim(), subject: text.slice(comma + 1).trim() };
  // No comma: take a trailing "the <word(s)>" as the subject.
  const m = /^(.*\S)\s+(the\s+\S+(?:\s+\S+)?)$/i.exec(text);
  if (m) return { clause: m[1]!.trim(), subject: m[2]!.trim() };
  return null;
}

export function isEarsStatement(text: string): boolean {
  return parseEarsStatement(text) !== null;
}

/** EARS with upper-case keywords and SHALL, as the templates write them. */
export function isStrictEars(text: string): boolean {
  const st = parseEarsStatement(text);
  if (!st || !/\bSHALL\b/.test(text)) return false;
  const head = text.slice(0, text.search(/\bSHALL\b/));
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
}

export interface ParsedRequirementsMd {
  title?: string;
  introduction: string;
  /** `**Term**: definition` entries under a Glossary heading. */
  glossary: Record<string, string>;
  requirements: Requirement[];
}

const REQ_HEADING_RE = new RegExp(
  `^#{2,4}\\s+(?:Requirement\\s+(\\d+(?:\\.\\d+)?)\\s*[:.\\-–—]?\\s*(.*)|(\\d+(?:\\.\\d+)?)[.)]?\\s+(.+)|(?:Requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-])\\s*[:.\\-–—]?\\s*(.*))$`,
  'i',
);
const STORY_RE = /^\s*(?:[-*]\s*)?\*{0,2}User Story\*{0,2}\s*:?\s*\*{0,2}\s*(.+)$/i;
const CRITERION_RE = /^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/;
/** GRN-9: a criterion that starts with its stable ID (`AC-CHK-003.1: WHEN …`, `**AC-CHK-003.1:** WHEN …`). */
const LEADING_STABLE_ID_RE = new RegExp(`^(?:\\*\\*|__)?(${STABLE_CRITERION_ID_SOURCE})(?:\\*\\*|__)?[.):]?(?:\\*\\*|__)?\\s+(.+)$`, 'i');
/** GRN-9: the sections a writing standard adds around the requirements. */
const TERMINOLOGY_HEADING_RE = /^(terminology|glossary)\b/;
const BEHAVIOUR_HEADING_RE = /^(?:feature\s+)?behaviou?rs?\s+(?:and|&)\s+rules\b/;

export function parseRequirementsMd(markdown: string): ParsedRequirementsMd {
  const lines = markdown.split(/\r?\n/);
  const out: ParsedRequirementsMd = { introduction: '', glossary: {}, requirements: [] };
  let section: 'none' | 'intro' | 'glossary' | 'requirement' | 'criteria' | 'other' = 'none';
  let req: Requirement | undefined;
  const intro: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) {
      out.title ??= h1[1]!.trim();
      continue;
    }
    const reqHead = REQ_HEADING_RE.exec(line);
    if (reqHead && !/^#{2,4}\s+(acceptance criteria|introduction|glossary|requirements)\s*$/i.test(line)) {
      const id = reqHead[1] ?? reqHead[3] ?? reqHead[5]?.toUpperCase() ?? String(out.requirements.length + 1);
      req = { id, title: (reqHead[2] ?? reqHead[4] ?? reqHead[6] ?? '').trim(), line: i, criteria: [], notes: [] };
      out.requirements.push(req);
      section = 'requirement';
      continue;
    }
    const heading = /^#{2,6}\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const name = heading[1]!.toLowerCase();
      if (name.startsWith('introduction') || name.startsWith('overview')) section = 'intro';
      else if (TERMINOLOGY_HEADING_RE.test(name)) section = 'glossary';
      else if (BEHAVIOUR_HEADING_RE.test(name)) {
        // a section of its own after the requirements, not notes of the last one
        req = undefined;
        section = 'other';
      }
      else if (name.startsWith('acceptance criteria') && req) section = 'criteria';
      else if (name === 'requirements') section = 'other';
      else section = req ? 'requirement' : 'other';
      continue;
    }
    if (!line.trim()) continue;
    if (section === 'intro') {
      intro.push(line.trim());
      continue;
    }
    if (section === 'glossary') {
      const g = /^\s*[-*]?\s*\*{0,2}([^*:]+?)\*{0,2}\s*[:—–-]\s*(.+)$/.exec(line);
      if (g) out.glossary[g[1]!.trim()] = g[2]!.trim();
      continue;
    }
    if (!req) {
      if (section === 'none') intro.push(line.trim());
      continue;
    }
    const story = STORY_RE.exec(line);
    if (story) {
      req.userStory = story[1]!.replace(/\*+$/, '').trim();
      continue;
    }
    if (section === 'criteria') {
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
        req.criteria.push({ id, text, line: i, ears: parseEarsStatement(text) });
      } else if (req.criteria.length && /^\s{2,}\S/.test(line)) {
        // Continuation of the previous criterion.
        const last = req.criteria[req.criteria.length - 1]!;
        last.text = `${last.text} ${line.trim()}`;
        last.ears = parseEarsStatement(last.text);
      } else {
        req.notes.push(line.trim());
      }
      continue;
    }
    req.notes.push(line.trim());
  }
  out.introduction = intro.join('\n');
  return out;
}

export interface EarsLintIssue {
  criterionId: string;
  line: number;
  message: string;
  severity: 'error' | 'warning';
}

/** Criteria that are not EARS, use lower-case keywords, or say should/must/will instead of SHALL. */
export function lintEarsRequirements(parsed: ParsedRequirementsMd): EarsLintIssue[] {
  const issues: EarsLintIssue[] = [];
  for (const r of parsed.requirements) {
    for (const c of r.criteria) {
      if (!c.ears) {
        const modal = /\b(should|must|will|can|may)\b/i.exec(c.text);
        issues.push({
          criterionId: c.id,
          line: c.line,
          severity: 'error',
          message: modal
            ? `Criterion ${c.id} uses "${modal[1]}" instead of SHALL; rewrite it in EARS form, e.g. "WHEN <trigger> THEN THE system SHALL <response>".`
            : `Criterion ${c.id} is not in EARS form; use e.g. "WHEN <trigger> THEN THE system SHALL <response>".`,
        });
      } else if (!isStrictEars(c.text)) {
        issues.push({
          criterionId: c.id,
          line: c.line,
          severity: 'warning',
          message: `Criterion ${c.id}: write the EARS keywords (WHEN, WHILE, IF, THEN, WHERE, SHALL) in capitals.`,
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
  /** Pre-filled requirements; omitted = one placeholder requirement with one criterion per main pattern. */
  requirements?: Array<{
    title: string;
    userStory?: { role: string; want: string; benefit: string };
    criteria: string[];
  }>;
}

/** A `requirements.md` in the EARS layout, ready for the Spec agent or the user to fill in. */
export function buildRequirementsTemplate(input: RequirementsTemplateInput): string {
  const reqs = input.requirements?.length
    ? input.requirements
    : [
        {
          title: '<requirement title>',
          userStory: { role: '<role>', want: '<capability>', benefit: '<benefit>' },
          criteria: [
            getEarsPattern('event').template,
            getEarsPattern('unwanted').template,
            getEarsPattern('state').template,
          ],
        },
      ];
  const standard = input.standard ?? DEFAULT_REQUIREMENTS_STANDARD;
  const prefix = input.idPrefix ?? idPrefixFromName(input.featureName);
  const parts: string[] = [
    `# Requirements Document: ${input.featureName}`,
    '',
    '## Introduction',
    '',
    input.introduction?.trim() || `<What ${input.featureName} is, who it is for and why it is needed.>`,
    '',
  ];
  if (standard.terminology) parts.push('## Terminology', '', TERMINOLOGY_PLACEHOLDER, '');
  parts.push('## Requirements', '');
  reqs.forEach((r, i) => {
    // a template's `{{prefix}}` is not a prefix yet, so the heading is made by the style, not read back from the ID
    parts.push(standard.requirementIds === 'stable' ? `### ${formatStableRequirementId(prefix, i + 1)}: ${r.title}` : `### Requirement ${i + 1}: ${r.title}`, '');
    const s = r.userStory;
    if (s) parts.push(`**User Story:** As a ${s.role}, I want ${s.want}, so that ${s.benefit}`, '');
    parts.push('#### Acceptance Criteria', '');
    r.criteria.forEach((c, j) => parts.push(`${j + 1}. ${c}`));
    parts.push('');
  });
  if (standard.behaviourRules) parts.push('## Behaviour and rules', '', BEHAVIOUR_RULES_PLACEHOLDER, '');
  return parts.join('\n');
}

/** GRN-9: what the Terminology section starts with; the checks list the placeholders until they are filled in. */
const TERMINOLOGY_PLACEHOLDER = '- **<term>**: <what it means in this feature, where a reader could take it another way>';
/** GRN-9: what the Behaviour and rules section starts with. */
const BEHAVIOUR_RULES_PLACEHOLDER = '<How the requirements behave together: defaults, limits, order and the edge cases that apply across them.>';

/** Guidance for the Spec agent when it writes or edits requirements (a project with the default writing standard). */
export const EARS_PROMPT_GUIDE = [
  'Write requirements.md in EARS form (Easy Approach to Requirements Syntax):',
  '- Start with "# Requirements Document: <feature>", then "## Introduction", then "## Requirements".',
  '- One "### Requirement N: <title>" per user story, with "**User Story:** As a <role>, I want <capability>, so that <benefit>".',
  '- Under "#### Acceptance Criteria", a numbered list where every item is one EARS statement with the keywords in capitals:',
  ...EARS_PATTERNS.map((p) => `  - ${p.name}: ${p.template}  (e.g. "${p.example}")`),
  '- Use SHALL (never should, must or will). One behaviour per criterion. Make every criterion testable: no vague words such as fast, easy, user-friendly or appropriate; give numbers and limits.',
  '- Cover the unwanted paths too: invalid input, failures, empty states, limits, permissions and concurrency (IF … THEN … SHALL …).',
].join('\n');

/**
 * GRN-9: the guidance for a project's writing standard: {@link EARS_PROMPT_GUIDE} as it is for the default one, else
 * with the stable IDs and the extra sections the project chose. Either way the IDs already written are kept.
 */
export function requirementsPromptGuide(standard?: RequirementsStandard | null): string {
  if (isDefaultRequirementsStandard(standard)) return EARS_PROMPT_GUIDE;
  const s = standard!;
  const lines = EARS_PROMPT_GUIDE.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (line.startsWith('- Start with ')) {
      const sections = ['"## Introduction"', ...(s.terminology ? ['"## Terminology"'] : []), '"## Requirements"', ...(s.behaviourRules ? ['"## Behaviour and rules"'] : [])];
      out.push(`- Start with "# Requirements Document: <feature>", then ${sections.join(', then ')}.`);
      if (s.terminology) out.push('- Under "## Terminology", one "- **<term>**: <definition>" per term of this feature a reader could take another way; leave out terms everyone in the field knows.');
      if (s.behaviourRules) out.push('- Under "## Behaviour and rules", paragraphs on how the requirements behave together: defaults, limits, order and edge cases that apply across them. No screens or flows.');
      continue;
    }
    if (line.startsWith('- One "### Requirement N: <title>"') && s.requirementIds === 'stable') {
      out.push(
        '- One "### REQ-<PREFIX>-NNN: <title>" per user story (e.g. "### REQ-CHK-003: Payment confirmation"), with "**User Story:** As a <role>, I want <capability>, so that <benefit>". <PREFIX> is the short feature prefix the document already uses.',
        '- IDs never change: keep every requirement\'s ID exactly as written, also when you move it. A new requirement takes the next free number: the highest number written plus one, three digits (after REQ-CHK-001 to REQ-CHK-003 comes REQ-CHK-004, even when one of them was deleted or moved). Never renumber.',
        '- A criterion\'s ID is its requirement\'s with its item number: item 2 of REQ-CHK-003 is AC-CHK-003.2. Designs, tasks and tests cite criteria by these IDs.',
      );
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}
