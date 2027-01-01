import { describe, expect, test } from 'bun:test'
import { BUILT_IN_ROLES, PlatformApiError, RIGHT_GROUPS, RIGHT_IDS, rightsOfRole, type MemberRights, type OwnRole, type OwnRoleList, type PlatformErrorCode, type RightId } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import {
  BUILT_IN_WORDS, changesOf, createBody, formOf, GROUP_WORDS, isGone, isTaken, lackedFor, lackedOf, matches, onTopOf, RIGHTS_BY_GROUP, rightsOf, roleProblem, shownRole, startOf, turned,
} from '../model'

const words = en as Record<string, string>
const role = (over: Partial<OwnRole> = {}): OwnRole => ({
  id: '018f0000-0000-7000-8000-000000000001', name: 'Release lead', description: 'Merges', madeFrom: 'editor', rights: ['cowork.approve', 'cowork.merge'], newRights: [], version: 3,
  holders: { people: 1, groups: 1, tokens: 0, reach: 3 }, createdBy: null, createdAt: '2026-12-01T00:00:00.000Z', updatedBy: null, updatedAt: '2026-12-01T00:00:00.000Z', ...over,
})
const list = (over: Partial<OwnRoleList> = {}): OwnRoleList => ({
  builtIn: BUILT_IN_ROLES.map(id => ({ id, rights: id === 'auditor' ? ['audit.read'] : id === 'studio_approver' ? ['studio.releases.approve'] : [...rightsOfRole(id)], people: 1 })) as OwnRoleList['builtIn'],
  own: [role(), role({ id: '018f0000-0000-7000-8000-000000000002', name: 'Outside help', rights: ['cowork.comment'] })],
  mine: [...RIGHT_IDS], limit: 200, ...over,
})
const refusal = (code: PlatformErrorCode, status: number, details?: unknown) => new PlatformApiError({ code, status, message: code, details })

describe('words', () => {
  test('each right has a name and what it opens, each group and built-in role its words', () => {
    for (const id of RIGHT_IDS) for (const part of ['name', 'opens']) expect(words[`web.roles.right.${id}.${part}`], `${id} ${part}`).toBeTruthy()
    for (const group of RIGHT_GROUPS) expect(words[GROUP_WORDS[group]], group).toBeTruthy()
    for (const id of BUILT_IN_ROLES) expect([words[BUILT_IN_WORDS[id].name], words[BUILT_IN_WORDS[id].about]].every(Boolean), id).toBe(true)
    expect(new Set(RIGHT_IDS.map(id => words[`web.roles.right.${id}.name`])).size).toBe(RIGHT_IDS.length)
    // and no words are left of a right that is gone
    expect(Object.keys(words).filter(key => key.startsWith('web.roles.right.')).length).toBe(RIGHT_IDS.length * 2)
  })

  test('docs/cloud/roles.md says of each right what the page says', async () => {
    const doc = (await Bun.file(`${import.meta.dir}/../../../../../docs/cloud/roles.md`).text()).replaceAll('\r\n', '\n')
    for (const id of RIGHT_IDS) expect(doc, id).toContain(`| \`${id}\` | ${words[`web.roles.right.${id}.name`]} | ${words[`web.roles.right.${id}.opens`]} |`)
  })

  test('every right stands in one group, in the order of the list', () => {
    expect(RIGHTS_BY_GROUP.flatMap(({ rights }) => rights).sort()).toEqual([...RIGHT_IDS].sort())
    expect(RIGHTS_BY_GROUP.map(({ group }) => group)).toEqual([...RIGHT_GROUPS])
  })
})

describe('the role that is shown', () => {
  test('the one of the address, else the first own one, else Editor', () => {
    expect(shownRole(list(), list().own[1]!.id)).toMatchObject({ kind: 'own', role: { name: 'Outside help' } })
    expect(shownRole(list(), null)).toMatchObject({ kind: 'own', role: { name: 'Release lead' } })
    expect(shownRole(list(), 'viewer')).toEqual({ kind: 'builtIn', id: 'viewer', rights: [], people: 1 })
    expect(shownRole(list({ own: [] }), null)).toMatchObject({ kind: 'builtIn', id: 'editor' })
    expect(shownRole(list(), 'nonsense')).toMatchObject({ kind: 'own', role: { name: 'Release lead' } })
  })
  test('says that a role is gone, not that none was named', () => {
    expect([null, 'owner', list().own[0]!.id].map(asked => isGone(list(), asked))).toEqual([false, false, false])
    expect(isGone(list(), '018f0000-0000-7000-8000-0000000000ff')).toBe(true)
  })
})

describe('changing a role', () => {
  test('sends only what differs, and nothing when nothing does', () => {
    const was = role()
    expect(changesOf(formOf(was), was)).toBeNull()
    expect(changesOf({ ...formOf(was), name: ' Release lead ' }, was)).toBeNull()
    expect(changesOf({ ...formOf(was), name: 'Lead' }, was)).toEqual({ expectedVersion: 3, name: 'Lead' })
    expect(changesOf({ ...formOf(was), description: '' }, was)).toEqual({ expectedVersion: 3, description: '' })
    expect(changesOf({ ...formOf(was), rights: ['cowork.approve'] }, was)).toEqual({ expectedVersion: 3, rights: ['cowork.approve'] })
  })
  test('a right that this page does not know is neither shown nor counted as a change', () => {
    const was = role({ rights: ['cowork.approve', 'later.right'] })
    expect(formOf(was).rights).toEqual(['cowork.approve'])
    expect(changesOf(formOf(was), was)).toBeNull()
  })

  test('a right turned on takes along what it needs, one turned off takes away what needs it', () => {
    expect(turned([], 'cowork.merge', true)).toEqual({ rights: ['cowork.approve', 'cowork.merge'], along: ['cowork.approve'] })
    expect(turned(['cowork.approve'], 'cowork.merge', true).along).toEqual([])
    expect(turned(['cowork.approve', 'cowork.merge'], 'cowork.approve', false)).toEqual({ rights: [], along: ['cowork.merge'] })
    expect(turned(['cowork.approve', 'cowork.merge'], 'cowork.merge', false)).toEqual({ rights: ['cowork.approve'], along: [] })
  })

  test('what somebody does not have cannot be turned on, also when it only comes along; what the saved role has can be again', () => {
    expect(lackedFor('budgets.manage', [], ['usage.read'])).toEqual(['budgets.manage'])
    expect(lackedFor('budgets.manage', [], ['budgets.manage'])).toEqual(['usage.read'])
    expect(lackedFor('budgets.manage', ['budgets.manage', 'usage.read'], [])).toEqual([])
    expect(lackedFor('budgets.manage', [], ['budgets.manage', 'usage.read'])).toEqual([])
    expect(lackedOf(['usage.read', 'later.right'], [])).toEqual(['usage.read'])
  })

  test("one's own changes on top of what somebody else saved: what I turned stays turned, the rest is theirs", () => {
    const was = role({ rights: ['cowork.approve', 'cowork.merge', 'cowork.comment'] })
    const mine = { name: 'Release lead', description: 'Mine', rights: ['cowork.approve', 'cowork.comment', 'cowork.terminal'] as RightId[] }
    const now = role({ version: 4, name: 'Release captain', description: 'Theirs', rights: ['cowork.approve', 'cowork.merge', 'usage.read'] })
    expect(onTopOf(mine, was, now)).toEqual({ name: 'Release captain', description: 'Mine', rights: ['cowork.approve', 'cowork.terminal', 'usage.read'] })
    // they turned Approve off while I turned Merge on: Merge needs it, so both are on
    expect(onTopOf({ ...formOf(role({ rights: ['cowork.approve'] })), rights: ['cowork.approve', 'cowork.merge'] }, role({ rights: ['cowork.approve'] }), role({ version: 4, rights: [] })).rights).toEqual(['cowork.approve', 'cowork.merge'])
    // they turned Merge on while I turned Approve off: neither is on
    expect(onTopOf({ ...formOf(role({ rights: ['cowork.approve'] })), rights: [] }, role({ rights: ['cowork.approve'] }), role({ version: 4, rights: ['cowork.approve', 'cowork.merge'] })).rights).toEqual([])
  })
})

describe('a new role', () => {
  test('starts with the rights of another one, without those that the person does not have and what needs them', () => {
    expect(startOf('', list(), true)).toEqual({ rights: [], leftOut: [] })
    expect(startOf('viewer', list(), true).rights).toEqual([])
    expect(startOf(list().own[0]!.id, list(), true)).toEqual({ rights: ['cowork.approve', 'cowork.merge'], leftOut: [] })
    expect(startOf(list().own[0]!.id, list({ mine: ['cowork.merge'] }), true)).toEqual({ rights: [], leftOut: ['cowork.approve'] })
    const editor = startOf('editor', list({ mine: ['cowork.comment'] }), true)
    expect(editor.rights).toEqual(['cowork.comment'])
    expect(editor.leftOut.length).toBe(rightsOfRole('editor').length - 1)
    // a role that is made without the company map does not get a right that nobody saw
    expect([true, false].map(isMapOn => startOf('editor', { ...list({ mine: [...RIGHT_IDS] }), builtIn: [{ id: 'editor', rights: ['company_map.write', 'cowork.comment'], people: 1 }] }, isMapOn).rights)).toEqual([['cowork.comment', 'company_map.write'], ['cowork.comment']])
    expect(startOf('gone', list(), true)).toEqual({ rights: [], leftOut: [] })
  })
  test('is sent with the role that it was made from', () => {
    expect(createBody({ name: ' Lead ', description: ' x ', from: 'editor' }, ['usage.read'])).toEqual({ name: 'Lead', description: 'x', madeFrom: 'editor', rights: ['usage.read'] })
    expect(createBody({ name: 'Lead', description: '', from: '' }, []).madeFrom).toBeNull()
  })
  test('knows a name that is taken, also of a built-in role and however it is written', () => {
    expect(['release LEAD', ' Release lead ', 'Owner', 'studio approver', 'STUDIO_APPROVER'].every(name => isTaken(name, list()))).toBe(true)
    expect(isTaken('Release lead', list(), list().own[0]!.id)).toBe(false)
    expect(isTaken('Release leads', list())).toBe(false)
  })
  test('is found by a part of its name in any case and width', () => {
    expect(matches('Release lead', ' LEAD ')).toBe(true)
    expect(matches('Ｒelease', 'release')).toBe(true)
    expect(matches('Release lead', 'help')).toBe(false)
  })
})

describe('refusals', () => {
  test('each has its own words, and says what the page does next', () => {
    const conflict = (reason: string) => roleProblem(refusal('conflict', 409, { reason }))
    expect(conflict('version_conflict')).toMatchObject({ key: 'web.roles.problem.changedElsewhere', isConflict: true })
    expect(conflict('name_taken')).toMatchObject({ key: 'web.roles.problem.nameTaken', isName: true })
    expect(conflict('role_in_use')).toMatchObject({ key: 'web.roles.problem.inUse', isInUse: true })
    expect(conflict('last_owner').key).toBe('web.settings.members.lastOwner')
    expect(roleProblem(refusal('not_found', 404, { reason: 'holder_not_found' }))).toMatchObject({ key: 'web.roles.problem.holderGone', gone: true })
    expect(roleProblem(refusal('not_found', 404, { reason: 'grant_gone' }))).toMatchObject({ key: 'web.roles.problem.grantGone', gone: true })
    expect(roleProblem(refusal('not_found', 404))).toMatchObject({ key: 'web.roles.problem.gone', gone: true })
    expect(roleProblem(refusal('forbidden', 403, { reason: 'right_missing', rights: ['usage.read', 'later.right', 7] }))).toEqual({ key: 'web.roles.problem.rightMissing', lacked: ['usage.read'] })
    expect(roleProblem(refusal('forbidden', 403)).notAllowed).toBe(true)
    expect(roleProblem(refusal('limit_reached', 409, { limit: 'own_roles', max: 200 })).key).toBe('web.roles.problem.tooMany')
    expect(roleProblem(refusal('feature_disabled', 403)).key).toBe('web.roles.switchedOff')
    expect(roleProblem(refusal('validation_failed', 400, [{ path: 'body.name', message: 'x' }]))).toMatchObject({ key: 'web.roles.problem.name', isName: true })
    expect(roleProblem(refusal('validation_failed', 400, [{ path: 'query.instead', message: 'x' }])).key).toBe('web.roles.problem.insteadGone')
  })
})

test('the rights of a person by group, each with what gives it', () => {
  const source = { via: 'own_role' as const, role: { id: role().id, name: 'Release lead' }, group: null }
  const answer: MemberRights = { userId: role().id, role: 'viewer', roles: [], rights: [{ right: 'cowork.merge', from: [source] }, { right: 'later.right', from: [source] }] }
  const groups = rightsOf(answer, true)
  expect(groups.map(one => one.has)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0])
  expect(groups[0]!.rights.find(one => one.id === 'cowork.merge')!.from).toEqual([source])
  expect(groups[0]!.rights.find(one => one.id === 'cowork.approve')!.from).toEqual([])
})
