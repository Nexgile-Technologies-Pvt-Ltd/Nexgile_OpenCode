/**
 * GRN-8: **Are the requirements done?** (`builtin/requirements-done`) is a chip on requirements and feature documents:
 * the drawer's suggested skills (AGT-3.2, by category, then by title) on those documents hold it, with Review
 * requirements and Quick requirements Q&A still beside it, because the writing rules (which the agent reads by itself)
 * are no chip. On a design it is not suggested.
 */
import { describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { QUICK_REQUIREMENTS_QA_SOURCE, REQUIREMENTS_DONE_SOURCE, REQUIREMENTS_DONE_TITLE, REVIEW_REQUIREMENTS_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { chatSkillOf, documentSkillCategories, isWritingRules, SUGGESTED_SKILLS, suggestedSkills } from '../skill-menu'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
const chips = (kind: string) => suggestedSkills(skills, documentSkillCategories(kind)).map((s) => s.source)

describe('Are the requirements done? as a chip (GRN-8)', () => {
  test('is in the catalogue as a requirements skill, under its title', () => {
    expect(BUILTIN_SKILLS.filter((s) => s.source === REQUIREMENTS_DONE_SOURCE).map((s) => [s.name, s.title, s.category])).toEqual([['requirements-done', REQUIREMENTS_DONE_TITLE, 'requirements']])
  })

  test('a requirements, bugfix, product or feature document suggests it, with Review requirements and Quick requirements Q&A; four chips at most', () => {
    for (const kind of ['requirements', 'bugfix', 'product', 'feature']) {
      expect([kind, chips(kind)]).toEqual([kind, ['builtin/requirements-done', 'builtin/organise-features', QUICK_REQUIREMENTS_QA_SOURCE, REVIEW_REQUIREMENTS_SOURCE]])
      expect(chips(kind)).toHaveLength(SUGGESTED_SKILLS)
    }
  })

  test('a design, a system design or a tasks document does not', () => {
    for (const kind of ['design', 'system_design', 'tasks']) expect([kind, chips(kind).includes(REQUIREMENTS_DONE_SOURCE)]).toEqual([kind, false])
  })

  test('the writing rules are in the catalogue and the "/" menu, never a chip', () => {
    const rules = skills.filter(isWritingRules)
    expect(rules.map((s) => s.source).sort()).toEqual(['writing-rules/design', 'writing-rules/requirements', 'writing-rules/work-items'])
    for (const kind of ['requirements', 'design', 'tasks']) expect(chips(kind).some((s) => s?.startsWith('writing-rules/'))).toBe(false)
  })
})
