/** What the page "Groups" makes of a refusal, and what names a group (CTL-15). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { groupProblem, USE_PAGES, usesOf } from '../model'

const refused = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'no', requestId: 'r-1', ...(details && { details }) })
const because = (reason: string, more: Record<string, unknown> = {}) => refused(409, 'conflict', { reason, ...more })

describe('a refusal in words', () => {
  test('about the name: said at the field', () => {
    expect(groupProblem(because('name_taken'))).toEqual({ key: 'web.groups.problem.nameTaken', isName: true })
    expect(groupProblem(refused(422, 'validation_failed', { errors: [{ path: 'body.name', message: 'x' }] }))).toEqual({ key: 'web.groups.problem.name', isName: true })
  })
  test('somebody else was faster: what is shown is read again', () => {
    for (const reason of ['from_directory', 'who_not_found', 'entry_gone']) expect(groupProblem(because(reason)).gone, reason).toBe(true)
    expect(groupProblem(refused(404, 'not_found'))).toMatchObject({ key: 'web.groups.problem.gone', gone: true })
  })
  test('somebody else wrote something else meanwhile: what stands there now', () => {
    expect(groupProblem(because('changed_meanwhile', { now: { name: 'Apps', description: 7 } }))).toEqual({ key: 'web.groups.problem.changedMeanwhile', now: { name: 'Apps' } })
    expect(groupProblem(because('changed_meanwhile')).now).toEqual({})
  })
  test('the rights that somebody does not have, without what is no right', () => {
    expect(groupProblem(refused(403, 'forbidden', { reason: 'right_missing', rights: ['budgets.manage', 'nonsense', 7] }))).toEqual({ key: 'web.groups.problem.rightMissing', lacked: ['budgets.manage'] })
    expect(groupProblem(refused(403, 'forbidden', { reason: 'right_missing' })).lacked).toEqual([])
  })
  test('the projects that nobody would manage, and how many more', () => {
    expect(groupProblem(because('last_manager', { projects: [{ id: 'a', title: 'Shop' }, { id: 'b' }], total: 12 })).projects).toEqual({ names: ['Shop'], more: 11 })
    expect(groupProblem(because('last_manager')).projects).toEqual({ names: [], more: 0 })
  })
  test('too many', () => {
    expect(groupProblem(refused(403, 'limit_reached', { limit: 'org_groups', max: 500 }))).toEqual({ key: 'web.groups.problem.tooManyGroups', values: { max: 500 } })
    expect(groupProblem(refused(403, 'limit_reached', { limit: 'org_group_people', max: 5000 }))).toEqual({ key: 'web.groups.problem.tooManyPeople', values: { max: 5000 } })
  })
  test('turned off meanwhile, and everything else as the settings say it', () => {
    expect(groupProblem(refused(403, 'feature_disabled')).key).toBe('web.groups.switchedOff')
    expect(groupProblem(new TypeError('cut')).key).not.toContain('web.groups')
  })
  test('each has its words', () => {
    for (const key of ['changedMeanwhile', 'nameTaken', 'name', 'gone', 'fromDirectory', 'personGone', 'notInside', 'rightMissing', 'lastManager', 'tooManyGroups', 'tooManyPeople']) expect(en, key).toHaveProperty([`web.groups.problem.${key}`])
  })
})

test('what names a group, in the order of the page, without what does not', () => {
  expect(usesOf({ budgets: 0, roles: 2, ruleSets: 0, chats: 0, projects: 1, units: 0 })).toEqual([{ use: 'roles', count: 2 }, { use: 'projects', count: 1 }])
  expect(usesOf({ budgets: 0, roles: 0, ruleSets: 0, chats: 0, projects: 0, units: 0 })).toEqual([])
  for (const use of Object.keys(USE_PAGES)) for (const many of ['one', 'other']) expect(en).toHaveProperty([`web.groups.uses.${use}_${many}`])
})
