/**
 * The nightly scenario of the built-in skill **Draft test cases** (TST-2.2), as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/draft-test-cases.rubric.md`): the lockout project with `TC-1`, the request the
 * **Draft test cases** button fills in, asked on the spec's requirements with the skill chosen; the person answers a
 * question about the untestable criterion in words. The second run pastes two cases as CSV in a new chat
 * (`DRAFT_TEST_CASES_PASTED`), with no skill chosen.
 */
import { DRAFT_TEST_CASES_PASTED } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../support/session-checks.ts'
import type { SkillScenario } from '../support/skill-runs.ts'

export const draftTestCasesScenario: SkillScenario = {
  skill: 'draft-test-cases',
  fixture: 'greenfield-lockout',
  question: en('specs.tests.draft.request', { spec: 'Lockout', slug: 'lockout' }),
  context: { spec: 'lockout', kind: 'requirements' },
  rules: [
    { match: /3\.1|quick/i, text: 'Within five minutes.' },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
  ],
  second: { question: DRAFT_TEST_CASES_PASTED.question },
}
