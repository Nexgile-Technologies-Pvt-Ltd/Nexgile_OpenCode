/** What directories send, word for word where their documentation shows it, and how the answers look (modules/directory/scim.ts). */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import {
  groupBody,
  listBody,
  readFilter,
  readGroup,
  readGroupPatch,
  readPage,
  readPerson,
  readPersonPatch,
  resourceTypes,
  schemas,
  SCHEMA_GROUP,
  SCHEMA_USER,
  SCIM_PATH,
  scimErrorOf,
  serviceProviderConfig,
  taken,
  userBody,
  wantsMembers,
} from '../scim.ts'

const BASE = 'https://app.example.test/api/v1/orgs/01a2273d-97a2-7000-9e62-918f72541c7c/scim/v2'
const ID = '01a2273d-97a2-7000-9e62-918f72541c7d'
const OTHER = '01a2273d-97a2-7000-9e62-918f72541c7e'
const PATCH = { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'] }

const refusal = (fn: () => unknown): [number, string | undefined, string] => {
  try {
    fn()
  } catch (err) {
    if (err instanceof ApiError) return [err.status, (err.details as { scimType?: string }).scimType, err.message]
    throw err
  }
  throw new Error('nothing was refused')
}

describe('a person', () => {
  test('as Microsoft Entra ID creates one: what Nexgile has no use for is left out', () => {
    const person = readPerson({
      schemas: [SCHEMA_USER, 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'],
      externalId: '0a21f0f2-8d2a-4f8e-bf98-7363c4aed4ef',
      userName: 'Test_User_ab6490ee-1e48-479e-a20b-2d77186b5dd1',
      active: true,
      emails: [{ primary: true, type: 'work', value: 'Test_User_fd0ea19b-0777-472c-9f96-4f70d2226f2e@testuser.com' }],
      meta: { resourceType: 'User' },
      name: { formatted: 'givenName familyName', familyName: 'familyName', givenName: 'givenName' },
      roles: [],
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'Finance', manager: { value: 'x' } },
    })
    expect(person).toEqual({
      externalId: '0a21f0f2-8d2a-4f8e-bf98-7363c4aed4ef',
      userName: 'Test_User_ab6490ee-1e48-479e-a20b-2d77186b5dd1',
      email: 'Test_User_fd0ea19b-0777-472c-9f96-4f70d2226f2e@testuser.com',
      displayName: null,
      givenName: 'givenName',
      familyName: 'familyName',
      active: true,
    })
  })

  test('as Okta creates one', () => {
    const person = readPerson({
      schemas: [SCHEMA_USER],
      userName: 'test.user@okta.local',
      name: { givenName: 'Test', familyName: 'User' },
      emails: [{ primary: true, value: 'test.user@okta.local', type: 'work' }],
      displayName: 'Test User',
      locale: 'en-US',
      externalId: '00ujl29u0le5T6Aj10h7',
      groups: [],
      password: '1mz050nq',
      active: true,
    })
    expect(person).toEqual({ externalId: '00ujl29u0le5T6Aj10h7', userName: 'test.user@okta.local', email: 'test.user@okta.local', displayName: 'Test User', givenName: 'Test', familyName: 'User', active: true })
  })

  test('the primary address counts, else the one for work, else the first; without `active` they are switched on', () => {
    const email = (emails: unknown) => readPerson({ userName: 'a', emails }).email
    expect(email([{ value: 'home@a.test', type: 'home' }, { value: 'work@a.test', type: 'Work' }])).toBe('work@a.test')
    expect(email([{ value: 'work@a.test', type: 'work' }, { value: 'main@a.test', primary: true }])).toBe('main@a.test')
    expect(email([{ value: 'home@a.test', type: 'home' }])).toBe('home@a.test')
    expect([email(undefined), email([]), email([{ value: '' }])]).toEqual([null, null, null])
    expect(readPerson({ username: 'a' }).active).toBe(true)
  })

  test('without a userName, with one that is empty or too long, with an address that is none, or with an unclear `active`, it is refused by name', () => {
    expect(refusal(() => readPerson({ active: true }))).toEqual([400, 'invalidValue', 'userName is missing.'])
    expect(refusal(() => readPerson({ userName: '  ' }))).toEqual([400, 'invalidValue', 'userName must not be empty.'])
    expect(refusal(() => readPerson({ userName: 'a'.repeat(321) }))).toEqual([400, 'invalidValue', 'userName is longer than 320 characters.'])
    expect(refusal(() => readPerson({ userName: 'a', emails: [{ value: 'nobody' }] }))).toEqual([400, 'invalidValue', '"nobody" is not an email address.'])
    expect(refusal(() => readPerson({ userName: 'a', active: 'perhaps' }))).toEqual([400, 'invalidValue', 'active must be true or false.'])
    expect(refusal(() => readPerson([]))).toEqual([400, 'invalidSyntax', 'The body must be a user.'])
  })

  test('characters nobody sees are no part of a name', () => {
    expect(readPerson({ userName: 'a\u0000b', displayName: 'Ann\u202e Owner\n' })).toMatchObject({ userName: 'ab', displayName: 'Ann Owner' })
  })
})

describe('a change of a person', () => {
  test('Entra ID switches somebody off with the text "False", with and without a path', () => {
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'Replace', path: 'active', value: 'False' }] })).toEqual({ active: false })
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'Replace', value: { active: 'False' } }] })).toEqual({ active: false })
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'replace', path: 'active', value: false }] })).toEqual({ active: false })
  })

  test('Okta switches somebody off with an object', () => {
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'replace', value: { active: false } }] })).toEqual({ active: false })
  })

  test('several attributes, with paths into the address and the name, or in one object', () => {
    expect(
      readPersonPatch({
        ...PATCH,
        Operations: [
          { op: 'Replace', path: 'emails[type eq "work"].value', value: 'updatedEmail@acme.test' },
          { op: 'Replace', path: 'name.familyName', value: 'updatedFamilyName' },
          { op: 'Add', path: `${SCHEMA_USER}:displayName`, value: 'New Name' },
          { op: 'Add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'Finance' },
        ],
      }),
    ).toEqual({ email: 'updatedEmail@acme.test', familyName: 'updatedFamilyName', displayName: 'New Name' })
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'replace', value: { displayName: 'Bjfe', 'name.givenName': 'Kim', emails: [{ value: 'k@a.test', primary: true }] } }] })).toEqual({ displayName: 'Bjfe', givenName: 'Kim', email: 'k@a.test' })
  })

  test('a removal empties the attribute; userName and active cannot be removed', () => {
    expect(readPersonPatch({ ...PATCH, Operations: [{ op: 'Remove', path: 'displayName' }, { op: 'Remove', path: 'emails[type eq "work"].value' }, { op: 'remove', path: 'name' }] })).toEqual({ displayName: null, email: null, givenName: null, familyName: null })
    expect(refusal(() => readPersonPatch({ ...PATCH, Operations: [{ op: 'remove', path: 'active' }] }))).toEqual([400, 'mutability', 'active cannot be removed.'])
    expect(refusal(() => readPersonPatch({ ...PATCH, Operations: [{ op: 'remove' }] }))).toEqual([400, 'invalidPath', 'A removal needs a path.'])
  })

  test('a body without operations, or with another one, is refused', () => {
    expect(refusal(() => readPersonPatch({}))[1]).toBe('invalidSyntax')
    expect(refusal(() => readPersonPatch({ Operations: [{ op: 'move', path: 'active' }] }))[1]).toBe('invalidSyntax')
    expect(refusal(() => readPersonPatch({ Operations: Array.from({ length: 1001 }, () => ({ op: 'add', path: 'title', value: 'x' })) }))[1]).toBe('tooMany')
  })
})

describe('a group', () => {
  test('as it is created: groups inside it, and ids of somewhere else, are left out', () => {
    expect(readGroup({ schemas: [SCHEMA_GROUP], externalId: '8aa1a0c0', displayName: ' Nexgile admins ', members: [{ value: ID }, { value: ID.toUpperCase() }, { value: 'not-ours' }] })).toEqual({ externalId: '8aa1a0c0', displayName: 'Nexgile admins', members: [ID] })
    expect(refusal(() => readGroup({ displayName: '' }))).toEqual([400, 'invalidValue', 'displayName must not be empty.'])
  })

  test('Entra ID takes a member out with a list, with a path, or puts several in', () => {
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'Remove', path: 'members', value: [{ $ref: null, value: ID }] }] }).members).toEqual([{ how: 'remove', ids: [ID] }])
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'remove', path: `members[value eq "${ID}"]` }] }).members).toEqual([{ how: 'remove', ids: [ID] }])
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'Add', path: 'members', value: [{ $ref: null, value: ID }, { value: OTHER }] }] }).members).toEqual([{ how: 'add', ids: [ID, OTHER] }])
  })

  test('Okta renames a group with an object that repeats its id, and sets all members', () => {
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'replace', value: { id: ID, displayName: 'Test SCIMv2' } }] })).toEqual({ displayName: 'Test SCIMv2', members: [] })
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'replace', path: 'members', value: [{ value: ID, display: 'a' }] }] }).members).toEqual([{ how: 'set', ids: [ID] }])
  })

  test('without a value every member is removed; the order of the operations is kept', () => {
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'remove', path: 'members' }, { op: 'add', path: 'members', value: [{ value: OTHER }] }] }).members).toEqual([{ how: 'set', ids: [] }, { how: 'add', ids: [OTHER] }])
    expect(readGroupPatch({ ...PATCH, Operations: [{ op: 'remove', path: 'externalId' }] }).externalId).toBeNull()
  })
})

describe('a list', () => {
  test('the filters that directories use', () => {
    expect(readFilter('userName eq "test.user@okta.local"', 'User')).toEqual([{ name: 'userName', value: 'test.user@okta.local' }])
    expect(readFilter('externalId eq "a\\"b" and userName eq "x y"', 'User')).toEqual([{ name: 'externalId', value: 'a"b' }, { name: 'userName', value: 'x y' }])
    expect(readFilter('emails[type eq "work"].value eq "a@b.test"', 'User')).toEqual([{ name: 'email', value: 'a@b.test' }])
    expect(readFilter('active eq true', 'User')).toEqual([{ name: 'active', value: 'true' }])
    expect(readFilter(`id eq "${ID}" and members eq "${OTHER}"`, 'Group')).toEqual([{ name: 'id', value: ID }, { name: 'member', value: OTHER }])
    expect([readFilter(undefined, 'User'), readFilter(' ', 'Group')]).toEqual([[], []])
  })

  test('any other filter is refused, and says which ones there are', () => {
    for (const filter of ['userName co "a"', 'title eq "x"', 'userName eq "a" or userName eq "b"', 'userName eq', 'not (userName eq "a")', 'userName eq "a" and']) {
      expect([filter, refusal(() => readFilter(filter, 'User')).slice(0, 2)]).toEqual([filter, [400, 'invalidFilter']])
    }
    expect(refusal(() => readFilter('title eq "x"', 'Group'))[2]).toBe('This filter is not supported. Use: id, externalId, displayName, members, members.value, each with eq, joined with and.')
  })

  test('a page starts at 1 and holds 100, at most 200', () => {
    expect(readPage({})).toEqual({ startIndex: 1, count: 100 })
    expect(readPage({ startIndex: '0', count: '-3' })).toEqual({ startIndex: 1, count: 0 })
    expect(readPage({ startIndex: '101', count: '5000' })).toEqual({ startIndex: 101, count: 200 })
    expect(refusal(() => readPage({ count: 'ten' }))[1]).toBe('invalidValue')
  })

  test('the members of a group are left out when nobody asks for them', () => {
    expect([wantsMembers({}), wantsMembers({ excludedAttributes: 'members' }), wantsMembers({ attributes: 'id,displayName' }), wantsMembers({ attributes: 'displayName,members.value' })]).toEqual([true, false, false, true])
  })
})

describe('answers', () => {
  const at = new Date('2026-12-27T10:00:00Z')

  test('a person: what is empty is left out, never null', () => {
    const body = userBody({ id: ID, externalId: null, userName: 'kim@acme.test', email: null, displayName: null, givenName: 'Kim', familyName: null, active: false, createdAt: at, updatedAt: at }, BASE)
    expect(body).toEqual({
      schemas: [SCHEMA_USER],
      id: ID,
      userName: 'kim@acme.test',
      name: { formatted: 'Kim', givenName: 'Kim' },
      active: false,
      meta: { resourceType: 'User', created: at.toISOString(), lastModified: at.toISOString(), location: `${BASE}/Users/${ID}` },
    })
    expect(JSON.stringify(body)).not.toContain('null')
  })

  test('a group with and without its members', () => {
    const group = { id: ID, externalId: 'x', displayName: 'Admins', createdAt: at, updatedAt: at }
    expect(groupBody(group, BASE, null)).not.toHaveProperty('members')
    expect(groupBody(group, BASE, [{ id: OTHER, name: 'Kim' }]).members).toEqual([{ value: OTHER, display: 'Kim', type: 'User', $ref: `${BASE}/Users/${OTHER}` }])
    expect(listBody([], 0, 1)).toEqual({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 0, startIndex: 1, itemsPerPage: 0, Resources: [] })
  })

  test('what the service can do, and which attributes it keeps', () => {
    expect(serviceProviderConfig(BASE)).toMatchObject({ patch: { supported: true }, bulk: { supported: false }, filter: { supported: true, maxResults: 200 } })
    expect(resourceTypes(BASE).Resources.map((r) => [r.id, r.endpoint, r.schema])).toEqual([['User', '/Users', SCHEMA_USER], ['Group', '/Groups', SCHEMA_GROUP]])
    const [user, group] = schemas(BASE).Resources as unknown as Array<{ attributes: Array<{ name: string }> }>
    expect(user!.attributes.map((a) => a.name)).toEqual(['externalId', 'userName', 'name', 'displayName', 'emails', 'active'])
    expect(group!.attributes.map((a) => a.name)).toEqual(['externalId', 'displayName', 'members'])
  })

  test('a refusal in the form of SCIM: the status as a text, and one sentence', async () => {
    const answer = scimErrorOf(taken('A user with the userName a exists already.'))
    expect([answer.status, answer.headers.get('content-type')]).toEqual([409, 'application/scim+json; charset=utf-8'])
    expect(await answer.json()).toEqual({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '409', scimType: 'uniqueness', detail: 'A user with the userName a exists already.' })
    const limited = scimErrorOf(new ApiError('rate_limited', undefined, { headers: { 'Retry-After': '7' }, details: { retryAfterSeconds: 7 } }))
    expect([limited.status, limited.headers.get('retry-after'), Object.keys((await limited.json()) as object)]).toEqual([429, '7', ['schemas', 'status', 'detail']])
    expect(((await scimErrorOf(new ApiError('validation_failed', 'Invalid query.', { details: [{ path: 'count', message: 'too long' }] })).json()) as { detail: string }).detail).toBe('Invalid query. count: too long')
  })

  test('only addresses of the directory answer so', () => {
    for (const path of ['/api/v1/orgs/x/scim/v2', '/api/v1/orgs/x/scim/v2/Users', '/api/v1/orgs/x/scim/v2/Nothing/1']) expect(SCIM_PATH.test(path)).toBe(true)
    for (const path of ['/api/v1/orgs/x/scim/v20', '/api/v1/orgs/x/members', '/scim/v2/Users', '/api/v1/orgs/x/y/scim/v2']) expect(SCIM_PATH.test(path)).toBe(false)
  })
})
