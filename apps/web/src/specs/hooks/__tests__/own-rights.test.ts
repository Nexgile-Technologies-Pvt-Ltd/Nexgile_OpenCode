import { describe, expect, test } from 'bun:test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { allowsLess, concernsReader, isSameProject, losesRights, newsOf, rightsIn } from '../use-own-rights'

const project = (over: Partial<SpecProjectDetail> = {}): SpecProjectDetail => ({
  id: 'p1', orgId: 'o1', key: 'SHOP', name: 'Shop', description: null, visibility: 'private', myRole: 'editor',
  allowed: ['project.view', 'document.read', 'document.edit'], updatedAt: '2026-12-29T03:00:00.000Z', ...over,
} as SpecProjectDetail)
const viewer = project({ myRole: 'viewer', allowed: ['project.view', 'document.read'] })
const off = { on: '2026-12-01', replacedBy: null } as unknown as NonNullable<SpecProjectDetail['switchedOff']>

describe('which event is about the reader', () => {
  const of = (over: object) => ({ objectType: 'member', objectId: 'me', verb: 'specs.member.role_changed', ...over })
  test('their own role, and what everybody sees of the project', () => {
    expect(concernsReader(of({}), 'me')).toBe(true)
    expect(concernsReader(of({ verb: 'specs.area_member.changed' }), 'me')).toBe(true)
    expect(concernsReader(of({ objectType: 'project', objectId: 'p1', verb: 'specs.project.updated' }), 'me')).toBe(true)
    expect(concernsReader(of({ objectType: 'parity_plan', objectId: 'x', verb: 'specs.closing.closed' }), 'me')).toBe(true)
    expect(concernsReader(of({ objectType: 'spec_project', objectId: 'p1', verb: 'specs.security_contacts.changed' }), 'me')).toBe(true)
  })
  test('not the role of somebody else, nor another change', () => {
    expect(concernsReader(of({ objectId: 'you' }), 'me')).toBe(false)
    expect(concernsReader(of({ objectType: 'work_item', verb: 'specs.work_item.updated' }), 'me')).toBe(false)
    expect(concernsReader(of({ objectId: 'you' }), undefined)).toBe(false)
  })
})

describe('what changed for the reader', () => {
  test('a project that was only touched is the same', () => {
    expect(isSameProject(project(), project({ updatedAt: '2026-12-29T04:00:00.000Z' }))).toBe(true)
    expect(isSameProject(project(), project({ name: 'New shop' }))).toBe(false)
  })
  test('fewer rights, or rights on a part only, are a loss', () => {
    expect(losesRights(project(), viewer)).toBe(true)
    expect(losesRights(viewer, project())).toBe(false)
    expect(losesRights(project(), project({ areas: [] }))).toBe(true)
  })
  test('an answer of the page itself allows less: an action is missing, or a yes became a no', () => {
    expect(allowsLess(['tests.read', 'tests.write'], ['tests.read'])).toBe(true)
    expect(allowsLess(['tests.read'], ['tests.read', 'tests.write'])).toBe(false)
    expect(allowsLess([], ['tests.read'])).toBe(false)
    expect([allowsLess(true, false), allowsLess(false, true), allowsLess(true, true)]).toEqual([true, false, false])
  })
  test('a new name is no news', () => {
    expect(newsOf(project(), project({ name: 'New shop' }), true)).toBeNull()
  })
  test('a lower role waits while a field holds words, a higher one never does', () => {
    expect(newsOf(project(), viewer, false)).toMatchObject({ about: 'role', isLess: true, isWaiting: false })
    expect(newsOf(project(), viewer, true)).toMatchObject({ about: 'role', isLess: true, isWaiting: true })
    expect(newsOf(viewer, project(), true)).toMatchObject({ about: 'role', isLess: false, isWaiting: false })
  })
  test('a system that was switched off, or opened again, is said as that', () => {
    expect(newsOf(project(), { ...viewer, switchedOff: off }, false)).toMatchObject({ about: 'onlyRead', isLess: true })
    expect(newsOf({ ...viewer, switchedOff: off }, project(), false)).toMatchObject({ about: 'canChange', isLess: false })
  })
  test('other rights with the same role', () => {
    expect(newsOf(project(), project({ allowed: ['project.view'] }), false)).toMatchObject({ about: 'other', isLess: true })
  })
})

test('what has rights of its own is read again when the reader may do something else, and not for another name', () => {
  const now = rightsIn(project())
  expect(rightsIn(project({ name: 'New shop', updatedAt: '2027-01-02T10:00:00.000Z' }))).toBe(now)
  expect(rightsIn(project({ switchedOff: { on: '2026-12-01' } as never }))).not.toBe(now)
  expect(rightsIn(project({ myRole: 'viewer', allowed: ['project.view'] as never }))).not.toBe(now)
})
