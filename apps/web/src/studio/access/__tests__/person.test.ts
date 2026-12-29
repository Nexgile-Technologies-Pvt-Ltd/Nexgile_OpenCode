/** What one person sees and why (FIN-3), without a browser: the sentence of each reason, what they really may do, and where each thing is given to somebody else. In the browser: apps/web/e2e/studio/one-person.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { STUDIO_ANSWERS_FOR, STUDIO_PROJECT_RIGHTS, StudioPersonProject, StudioSightReason, type StudioProjectRight } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioPersonPath } from '../../paths'
import { ANSWERS_FOR, answersPath, forbiddenOf, mayOf, placeWords, whyWords } from '../person-words'

setupI18n()
const t = i18n.t.bind(i18n)
const [ID, OTHER] = ['0198a000-0000-7000-8000-000000000001', '0198a000-0000-7000-8000-000000000002']
const desk = { kind: 'group', id: ID, name: 'Refund {{desk}}' }
const say = (why: object): string => whyWords(t, StudioSightReason.parse(why))
const unit = (more: object = {}) => ({ kind: 'unit', unit: { id: ID, name: 'Europe' }, isBelow: false, may: 'change', through: null, ...more })
const entry = (more: object = {}) => ({ kind: 'entry', may: 'release', through: null, how: 'added', reason: null, by: { id: ID, name: 'Olivia Owner' }, at: '2026-12-03T10:00:00.000Z', ...more })

describe('the reasons, each in a sentence', () => {
  test('all of them are different, and none shows a name of the code', () => {
    const all = [
      { kind: 'role' }, { kind: 'everyone' }, unit(), unit({ through: desk }), unit({ isBelow: true, may: 'look' }), unit({ isBelow: true, may: 'look', through: desk }), entry(), entry({ by: null }), entry({ through: desk }),
      entry({ through: desk, by: { id: ID, name: null } }), entry({ how: 'made', may: 'manage' }), entry({ how: 'took', reason: 'The auditor asks.' }),
    ].map(say)
    expect(new Set(all).size).toBe(all.length)
    for (const one of all) expect(one).not.toMatch(/studio\.|undefined|null/)
  })
  test('who gave it, since when, and through what', () => {
    expect(say(entry())).toBe('By name, since Dec 3, 2026, from Olivia Owner: Approve releases')
    expect(say(entry({ by: null }))).toBe('By name, since Dec 3, 2026: Approve releases')
    expect(say(entry({ how: 'took', may: 'look' }))).toBe('They gave themselves access, Dec 3, 2026: Look at it')
    // a name is a name, also when it looks like a place for one
    expect(say(entry({ through: desk }))).toBe('By the group Refund {{desk}}, since Dec 3, 2026, from Olivia Owner: Approve releases')
    expect(say(unit({ through: desk }))).toBe('By the place of the group Refund {{desk}} in the unit Europe: Change it')
    expect(placeWords(t, { may: 'people', through: null })).toBe('Look after people and budget')
    expect(placeWords(t, { may: 'manage', through: { kind: 'group', id: ID, name: 'Refund desk' } })).toBe('Manage everything, by the group Refund desk')
  })
})

describe('what they really may do', () => {
  const project = (may: StudioProjectRight, roleForbids: StudioProjectRight[], why: object[]) => StudioPersonProject.parse({ id: ID, title: 'Refunds', access: 'people', unit: null, may, roleForbids, why })
  test('the most that the project gives and the role does not forbid', () => {
    expect(mayOf(project('release', ['release'], [{ kind: 'everyone' }]))).toBe('change')
    expect(mayOf(project('release', ['change', 'release'], [{ kind: 'everyone' }]))).toBe('look')
    expect(mayOf(project('manage', ['release'], [entry({ may: 'manage' })]))).toBe('manage')
    for (const right of STUDIO_PROJECT_RIGHTS) expect(mayOf(project(right, [], [entry({ may: right })]))).toBe(right)
  })
  test('that the role forbids something is said only of what somebody gave them', () => {
    expect(forbiddenOf(project('release', ['release'], [{ kind: 'everyone' }]))).toEqual([])
    expect(forbiddenOf(project('manage', ['release'], [entry({ may: 'look' }), unit({ may: 'manage' })]))).toEqual(['release'])
    expect(forbiddenOf(project('release', ['change', 'release'], [entry({ may: 'change' }), { kind: 'everyone' }]))).toEqual(['change'])
  })
})

test('each thing leads to the page where somebody else gets it, and the page of a person has an address', () => {
  const project = { id: OTHER, name: 'Refunds' }
  expect(STUDIO_ANSWERS_FOR.map((kind) => answersPath('acme', { kind, id: kind === 'agent' ? 'clerk one' : ID, name: 'x', project }))).toEqual([
    `/o/acme/studio/agents/${OTHER}/clerk%20one`, `/o/acme/studio/agents/outside/${ID}`, `/o/acme/studio/skills/${ID}`, `/o/acme/studio/decision-tables/${ID}`, `/o/acme/studio/projects/${OTHER}/tests`,
  ])
  for (const kind of STUDIO_ANSWERS_FOR) expect(t(ANSWERS_FOR[kind], { project: 'Refunds' })).not.toMatch(/studio\.|\{\{/)
  const rest = (path: string) => path.replace('/o/acme/studio/', '')
  expect(matchStudioRoute(rest(studioPersonPath('acme', ID)))).toEqual({ page: 'person', userId: ID })
  for (const wrong of ['access/people', 'access/people/eddie', `access/people/${ID}/more`]) expect(matchStudioRoute(wrong)).toEqual({ page: 'notFound' })
})
