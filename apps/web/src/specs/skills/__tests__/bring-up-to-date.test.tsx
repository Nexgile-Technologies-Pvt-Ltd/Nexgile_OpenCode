/** QAL (#1865): what **Bring skills up to date** takes along, and the notice above the list. The dialog and the update run in `e2e/specs/specs-skills-up-to-date.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { BuiltinSkillSummary, SkillSummary } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { BehindNotice, skillsBehind } from '../BringUpToDate'

const copy = (name: string, over: Partial<SkillSummary> = {}): SkillSummary => ({
  id: name, projectId: 'p', name, title: name, description: null, category: 'general', issues: [], source: `builtin/${name}`, protected: false, sourceVersion: 1, newerVersion: null, changedHere: false,
  library: null, rules: [], revision: 1, sizeBytes: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...over,
})
const lacks = (name: string, over: Partial<BuiltinSkillSummary> = {}): BuiltinSkillSummary => ({ source: `builtin/${name}`, name, title: name, description: '', category: 'general', version: 1, protected: false, ...over })

const items = [
  copy('old', { newerVersion: 3 }),
  copy('changed', { newerVersion: 3, changedHere: true }),
  // nobody can say whether it was changed: it is not taken along either
  copy('unknown', { newerVersion: 3, changedHere: undefined }),
  // kept with Keep mine, or as Nexgile ships it: nothing newer is offered
  copy('kept'),
  copy('shared', { newerVersion: 2, source: 'library/x', library: { skillId: 'x', name: 'shared', state: 'active' } as SkillSummary['library'] }),
  copy('own', { source: null, sourceVersion: null, changedHere: undefined }),
]

describe('what is taken along', () => {
  test('copies with a newer text that nobody changed; not a changed one, one of the library or the team\'s own; a deleted skill stands apart', () => {
    const behind = skillsBehind(items, [lacks('fresh'), lacks('gone', { deleted: true })])
    expect(behind.updates.map((s) => s.name)).toEqual(['old'])
    expect(behind.fresh.map((s) => s.name)).toEqual(['fresh'])
    expect(behind.deleted.map((s) => s.name)).toEqual(['gone'])
    expect(behind.changed).toBe(2)
  })
})

describe('the notice', () => {
  const notice = (list: SkillSummary[], missing: BuiltinSkillSummary[]) => render(createElement(BehindNotice, { projectId: 'p', behind: skillsBehind(list, missing), onLook: () => {} }))

  test('says how many have a newer text and how many are new, and what that means', () => {
    expect(textOf(notice(items, [lacks('a'), lacks('b')]))).toContain('1 skill that nobody changed here has a newer text. 2 built-in skills are new. The agent works by the skills as they are here.')
    expect(textOf(notice([copy('a', { newerVersion: 2 }), copy('b', { newerVersion: 2 })], []))).toContain('2 skills that nobody changed here have a newer text. The agent works')
    expect(textOf(notice([copy('a')], [lacks('a')]))).toContain('1 built-in skill is new. The agent works')
  })

  test('is not there when only changed copies are behind, or only a skill is missing that was deleted here', () => {
    expect(notice([copy('a', { newerVersion: 2, changedHere: true })], [lacks('b', { deleted: true })])).toBe('')
    expect(notice([copy('a')], [])).toBe('')
  })
})
