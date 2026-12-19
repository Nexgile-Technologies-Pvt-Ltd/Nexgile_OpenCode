/**
 * SSK-3.2: a built-in skill's rubric (`rubrics/<name>.rubric.md`, the format of `rubrics/README.md`), read for the
 * nightly run with a real model (`apps/web/e2e/specs/specs-skills-real.nightly.e2e.ts`) and checked by a unit test.
 *
 * A rubric has front matter (`skill`: the catalogue source it scores, `version`: the skill version it was written for,
 * `points`: the total, `pass`: what a run needs), a `## Scenario` section, a `## Criteria` table
 * (`| # | Points | Must | What is checked | How |`, a `Must` cell holding "Must") and a `## Pass` section. A run is
 * scored by giving each criterion its points or fewer: `scoreRubric` adds them up and says whether the run passed (the
 * total reaches `pass` and every **Must** got all its points). Pure.
 */
import { parse as parseYaml } from 'yaml';

export interface SkillRubricCriterion {
  /** Its number in the table. */
  n: number;
  points: number;
  /** A criterion that fails the run on its own when it does not get all its points. */
  must: boolean;
  /** What is checked, as the table says it. */
  what: string;
  /** How it is checked (a function of `@nexgile/spec-model`, the stored record, a judge). */
  how: string;
}

export interface SkillRubric {
  /** The catalogue source it scores (`builtin/plan`). */
  skill: string;
  /** The skill's version it was written for. */
  version: number;
  points: number;
  pass: number;
  /** Its first `# ` heading. */
  title: string;
  /** The text of its `## Scenario` section. */
  scenario: string;
  criteria: SkillRubricCriterion[];
  /** The text of its sections after the table (the second run's **Must**, `## Pass`). */
  notes: string;
  /** What is wrong with the file; empty when it can be used. */
  problems: string[];
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** The body of the `## <heading>` section (up to the next level-2 heading), trimmed; '' without one. */
export function rubricSection(markdown: string, heading: string): string {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

/** The cells of a Markdown table row (a `\|` stays in its cell). */
function cellsOf(row: string): string[] {
  const inner = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '\\' && inner[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

const positiveInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/** Reads a rubric file. Never throws: what cannot be read is in `problems`. */
export function parseSkillRubric(markdown: string): SkillRubric {
  const problems: string[] = [];
  const fm = FRONT_MATTER.exec(markdown);
  let values: Record<string, unknown> = {};
  if (!fm) problems.push('no front matter');
  else {
    try {
      const parsed: unknown = parseYaml(fm[1]!);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) values = parsed as Record<string, unknown>;
      else problems.push('the front matter is not a mapping');
    } catch {
      problems.push('the front matter is not YAML');
    }
  }
  const body = fm ? markdown.slice(fm[0].length) : markdown;
  const skill = typeof values.skill === 'string' ? values.skill : '';
  if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(skill)) problems.push('skill: give the catalogue source it scores, such as builtin/plan');
  const version = positiveInt(values.version);
  if (version === null) problems.push('version: a positive whole number');
  const points = positiveInt(values.points);
  if (points === null) problems.push('points: a positive whole number');
  const pass = positiveInt(values.pass);
  if (pass === null) problems.push('pass: a positive whole number');
  const title = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? '';
  if (!title) problems.push('no title (a # heading)');
  const scenario = rubricSection(body, 'Scenario');
  if (!scenario) problems.push('no ## Scenario section');

  const criteria: SkillRubricCriterion[] = [];
  const table = rubricSection(body, 'Criteria');
  const rows = table.split('\n').filter((l) => l.trim().startsWith('|'));
  if (rows.length < 3) problems.push('no criteria table under ## Criteria');
  for (const row of rows.slice(2)) {
    const cells = cellsOf(row);
    if (cells.length < 5) {
      problems.push(`a criteria row has ${cells.length} cells, not 5: ${row.trim().slice(0, 60)}`);
      continue;
    }
    const n = Number(cells[0]);
    const p = Number(cells[1]);
    if (!Number.isInteger(n) || n < 1) problems.push(`a criteria row has no number: ${row.trim().slice(0, 60)}`);
    if (!Number.isInteger(p) || p < 0) problems.push(`criterion ${cells[0]}: its points are not a whole number`);
    criteria.push({ n, points: p, must: /^must$/i.test(cells[2]!), what: cells[3]!, how: cells[4]! });
  }
  const numbers = criteria.map((c) => c.n);
  if (new Set(numbers).size !== numbers.length) problems.push('two criteria have the same number');
  const sum = criteria.reduce((a, c) => a + c.points, 0);
  if (points !== null && criteria.length > 0 && sum !== points) problems.push(`the criteria's points add up to ${sum}, not ${points}`);
  if (pass !== null && points !== null && pass > points) problems.push(`pass (${pass}) is above points (${points})`);
  if (!rubricSection(body, 'Pass')) problems.push('no ## Pass section');
  return { skill, version: version ?? 0, points: points ?? 0, pass: pass ?? 0, title, scenario, criteria, notes: notesOf(body), problems };
}

/** The text after the criteria table: the rest of `## Criteria` (a second run's **Must**) and the sections after it. */
function notesOf(body: string): string {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().toLowerCase() === '## criteria');
  if (start < 0) return '';
  let lastRow = start;
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]!); i++) if (lines[i]!.trim().startsWith('|')) lastRow = i;
  return lines.slice(lastRow + 1).join('\n').trim();
}

/** What a run got on one criterion, and why. */
export interface RubricMark {
  points: number;
  reason: string;
  /** Who gave it: a check of the run's records, a judge model, or nobody (left out). */
  by: 'check' | 'judge' | 'none';
}

export interface RubricScore {
  total: number;
  points: number;
  pass: number;
  passed: boolean;
  /** The **Must** criteria that did not get all their points. */
  mustFailed: number[];
  /** One line per criterion: `#n  got/points  (by) reason`. */
  lines: string[];
}

/** The run's score: each criterion's mark (at most its points; none is 0), the total, and whether it passed. */
export function scoreRubric(rubric: SkillRubric, marks: Readonly<Record<number, RubricMark>>): RubricScore {
  let total = 0;
  const mustFailed: number[] = [];
  const lines: string[] = [];
  for (const c of rubric.criteria) {
    const mark = marks[c.n];
    const got = Math.max(0, Math.min(c.points, Math.round(mark?.points ?? 0)));
    total += got;
    if (c.must && got < c.points) mustFailed.push(c.n);
    lines.push(`#${c.n}${c.must ? ' (Must)' : ''}  ${got}/${c.points}  ${mark ? `(${mark.by}) ${mark.reason.replace(/\s+/g, ' ').slice(0, 300)}` : '(none) not scored'}`);
  }
  return { total, points: rubric.points, pass: rubric.pass, passed: total >= rubric.pass && mustFailed.length === 0, mustFailed, lines };
}
