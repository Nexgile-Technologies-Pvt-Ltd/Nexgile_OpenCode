/**
 * TST-2: the built-in skill **Draft test cases** (`builtin/draft-test-cases.md`, SSK-3's catalogue), which has the
 * Specs agent draft acceptance test cases from a spec's acceptance criteria and propose them with TST-2.1's
 * `propose_test_cases`; a person presses **Create drafts** and the cases are made as Draft.
 *
 * The skill is text for a model, so this module holds what the harness test (platform-api's
 * `src/specs/__tests__/draft-test-cases.test.ts`) and the rubric (`skills/rubrics/draft-test-cases.rubric.md`) check a
 * proposal against: which criteria the cases name (`criteriaCoverage`), and what makes a drafted case one the skill
 * would not write (`draftedCaseProblems`). Nothing in the product runs them: the tool checks a proposal with the
 * platform's own rules (TST-1's case fields, the spec's criteria now).
 */
import { parseBugfix, parseRequirements } from '../grammar/spec/requirements.ts';
import { builtinSkillOf, type BuiltinSkill } from './builtin.ts';

/** The built-in skill's source (`spec_documents.skill_source` of a project's copy). */
export const DRAFT_TEST_CASES_SOURCE = 'builtin/draft-test-cases';

/** The skill's name: what `read_skill` takes and the "/" menu shows. */
export const DRAFT_TEST_CASES_NAME = 'draft-test-cases';

/** The built-in skill. */
export function draftTestCasesSkill(): BuiltinSkill {
  const skill = builtinSkillOf(DRAFT_TEST_CASES_SOURCE);
  if (!skill) throw new Error(`built-in skills: ${DRAFT_TEST_CASES_SOURCE} is missing`);
  return skill;
}

/** A case as the skill tells the agent to propose it (`propose_test_cases`' case, without the platform's limits). */
export interface DraftedTestCase {
  title: string;
  description?: string;
  preconditions?: string;
  steps: ReadonlyArray<{ action: string; expected: string }>;
  criteria?: readonly string[];
}

/** The criterion ids of a spec's requirements (or bugfix) document, in the document's order, each once. */
export function criterionIdsOf(markdown: string, kind: 'requirements' | 'bugfix' = 'requirements'): string[] {
  const file = kind === 'requirements' ? parseRequirements(markdown) : parseBugfix(markdown);
  return [...new Set((file.criteria ?? []).map((c) => c.id))];
}

/** A criterion as a case names it: `2.3`, or `<spec slug>:2.3`, which the tool takes too. */
const ownId = (id: string, slug: string | undefined): string => (slug && id.startsWith(`${slug}:`) ? id.slice(slug.length + 1) : id);

export interface CriteriaCoverage {
  /** The spec's criteria some case names, in the document's order. */
  covered: string[];
  /** The spec's criteria no case names, in the document's order. */
  missing: string[];
  /** Ids the cases name that the spec does not have, in the cases' order, each once. */
  unknown: string[];
}

/**
 * Which of a spec's criteria the cases name together (a case may name several: the skill writes one case for two
 * criteria checked by one flow), which none names, and the ids that are not the spec's. `slug`: the spec's, so that
 * `lockout:1.2` counts as `1.2`.
 */
export function criteriaCoverage(criterionIds: readonly string[], cases: readonly Pick<DraftedTestCase, 'criteria'>[], slug?: string): CriteriaCoverage {
  const named = new Set<string>();
  const unknown: string[] = [];
  const spec = new Set(criterionIds);
  for (const c of cases) {
    for (const raw of c.criteria ?? []) {
      const id = ownId(raw, slug);
      if (spec.has(id)) named.add(id);
      else if (!unknown.includes(id)) unknown.push(id);
    }
  }
  return { covered: criterionIds.filter((id) => named.has(id)), missing: criterionIds.filter((id) => !named.has(id)), unknown };
}

/**
 * Text that looks like a secret written out: a password, passcode, token, API key or secret followed by its value
 * ("password: hunter2", "the token is ngp_…"), or a value of a known shape (a Nexgile API token, a key such as
 * `sk-…`). Where a secret is kept ("the password from the team's vault") is not one.
 */
export function looksLikeSecret(text: string): boolean {
  if (/\b(?:ngp|sk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}/.test(text)) return true;
  const m = /\b(?:password|passcode|passwd|pwd|token|api[ _-]?key|secret)\s*(?:is|=|:)\s*["'`]?([^\s"'`,;.)]+)/i.exec(text);
  if (!m) return false;
  // "the password is in the vault", "the token: see the secret store" name a place, not a value
  return !/^(?:in|at|from|kept|stored|see|the|a|an|on|under)$/i.test(m[1]!);
}

/** What makes a drafted case one the skill does not write. */
export type DraftedCaseProblem =
  | { kind: 'no_steps' }
  | { kind: 'step_without_action'; step: number }
  | { kind: 'step_without_expected'; step: number }
  | { kind: 'title_not_one_line' }
  | { kind: 'secret'; field: 'title' | 'description' | 'preconditions' | 'steps' };

/**
 * The skill's mechanical rules a case breaks: at least one step, each with an action and an observable expected
 * result (blank is none), a title of one line, and no secret written out anywhere. Whether a result is observable, and
 * a step one action, is for a judge (the rubric).
 */
export function draftedCaseProblems(c: DraftedTestCase): DraftedCaseProblem[] {
  const out: DraftedCaseProblem[] = [];
  if (c.title.trim() === '' || /[\r\n]/.test(c.title.trim())) out.push({ kind: 'title_not_one_line' });
  if (c.steps.length === 0) out.push({ kind: 'no_steps' });
  c.steps.forEach((s, i) => {
    if (s.action.trim() === '') out.push({ kind: 'step_without_action', step: i + 1 });
    if (s.expected.trim() === '') out.push({ kind: 'step_without_expected', step: i + 1 });
  });
  if (looksLikeSecret(c.title)) out.push({ kind: 'secret', field: 'title' });
  if (c.description !== undefined && looksLikeSecret(c.description)) out.push({ kind: 'secret', field: 'description' });
  if (c.preconditions !== undefined && looksLikeSecret(c.preconditions)) out.push({ kind: 'secret', field: 'preconditions' });
  if (c.steps.some((s) => looksLikeSecret(s.action) || looksLikeSecret(s.expected))) out.push({ kind: 'secret', field: 'steps' });
  return out;
}
