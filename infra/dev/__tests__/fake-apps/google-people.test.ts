/** The contacts of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/people.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { notRefused, type Wrong } from './help.ts'

let apps: FakeApps
let ahead = 0
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(Date.now() + ahead) })
})
afterAll(() => apps.stop())
const { asPerson, call } = googleOf(() => apps)
let mia = ''
beforeEach(async () => {
  ahead = 0
  apps.reset()
  mia = await asPerson('mia', 'contacts', 'directory.readonly')
})
const get = (rest: string, access = mia) => call(access, 'GET', `people.googleapis.com/v1/${rest}`)
const find = (query: string, access = mia) => get(`people:searchContacts?readMask=names,emailAddresses&query=${encodeURIComponent(query)}`, access)
const DOMAIN = 'sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'

describe('contacts', () => {
  it('are found by the beginning of a word, once the search knows them', async () => {
    await apps.do('google', 'contact', { person: 'mia', name: 'Carla Customer', email: 'carla@northwind.test', phone: '+49 30 1' })
    // The first search answers from before, and learns
    expect((await find('Carla')).body).toEqual({})
    const { results } = (await find('cust')).body
    expect(results[0].person).toMatchObject({ names: [{ displayName: 'Carla Customer', familyName: 'Customer' }], emailAddresses: [{ value: 'carla@northwind.test' }] })
    expect(results[0].person.phoneNumbers).toBeUndefined()
    expect((await find('arla')).body).toEqual({})
    expect((await find('carla c')).body.results).toHaveLength(1)
    expect((await find('Carla', await asPerson('eddie', 'contacts.readonly'))).body).toEqual({})
    expect(await refusal(get('people:searchContacts?query=x'))).toEqual([400, 'INVALID_ARGUMENT'])
    expect(await refusal(get('people:searchContacts?query=x&readMask=name'))).toEqual([400, 'INVALID_ARGUMENT'])
    await apps.do('google', 'contact', { person: 'mia', name: 'Otto', email: 'otto@northwind.test', other: true })
    const other = await asPerson('mia', 'contacts.other.readonly')
    await get('otherContacts:search?readMask=names&query=', other)
    expect((await get('otherContacts:search?readMask=names&query=otto', other)).body.results).toHaveLength(1)
    expect(await refusal(find('x', other))).toEqual([403, 'PERMISSION_DENIED'])
  })

  it('are made, changed only from their newest state, listed and deleted', async () => {
    const made = (await call(mia, 'POST', 'people.googleapis.com/v1/people:createContact?personFields=names', { names: [{ givenName: 'Carla', familyName: 'Customer' }] })).body
    expect(made).toMatchObject({ names: [{ displayName: 'Carla Customer' }] })
    const change = (etag: string | undefined, value: string) => call(mia, 'PATCH', `people.googleapis.com/v1/${made.resourceName}:updateContact?updatePersonFields=emailAddresses`, { etag, emailAddresses: [{ value }] })
    expect((await change(made.etag, 'a@northwind.test')).body.emailAddresses[0].value).toBe('a@northwind.test')
    expect(await refusal(change(made.etag, 'b@northwind.test'))).toEqual([400, 'FAILED_PRECONDITION'])
    expect(await refusal(change(undefined, 'b@northwind.test'))).toEqual([400, 'INVALID_ARGUMENT'])
    const list = (await get('people/me/connections?personFields=names&requestSyncToken=true')).body
    expect(list).toMatchObject({ totalItems: 1, connections: [{ resourceName: made.resourceName }] })
    await call(mia, 'DELETE', `people.googleapis.com/v1/${made.resourceName}:deleteContact`)
    const news = () => get(`people/me/connections?personFields=names&syncToken=${list.nextSyncToken}`)
    expect((await news()).body.connections[0].metadata.deleted).toBe(true)
    expect(await refusal(get(`${made.resourceName}?personFields=names`))).toEqual([404, 'NOT_FOUND'])
    ahead = 8 * 86_400_000
    mia = await asPerson('mia', 'contacts')
    const old = await news()
    expect([old.body.error.status, old.body.error.details[0].reason]).toEqual(['FAILED_PRECONDITION', 'EXPIRED_SYNC_TOKEN'])
    expect(await refusal(call(mia, 'POST', 'people.googleapis.com/v1/people:createContact', { names: [{ givenName: 'a' }, { givenName: 'b' }] }))).toEqual([400, 'INVALID_ARGUMENT'])
    expect(await refusal(call(mia, 'POST', 'people.googleapis.com/v1/people:createContact', { email: 'x' }))).toEqual([400, 'INVALID_ARGUMENT'])
  })
})

describe('the directory', () => {
  it('has everybody in the company, page by page, and nobody else', async () => {
    const people = (await get(`people:searchDirectoryPeople?query=e&readMask=names,emailAddresses&${DOMAIN}`)).body.people
    expect(people.map((p: any) => p.emailAddresses[0].value)).toEqual(['editor@acme.test'])
    const seen: string[] = []
    let next = ''
    do {
      const { body } = await get(`people:listDirectoryPeople?readMask=emailAddresses&pageSize=4&${DOMAIN}${next && `&pageToken=${next}`}`)
      seen.push(...body.people.map((p: any) => p.emailAddresses[0].value))
      next = body.nextPageToken ?? ''
    } while (next)
    expect(seen).toHaveLength(9)
    expect(seen).not.toContain('otto@northwind.test')
    expect(await refusal(get('people:searchDirectoryPeople?query=e&readMask=names'))).toEqual([400, 'INVALID_ARGUMENT'])
    await apps.do('google', 'leave', { person: 'eddie' })
    expect((await get(`people:searchDirectoryPeople?query=eddie&readMask=names&${DOMAIN}`)).body.people).toBeUndefined()
    await apps.do('google', 'policy', { internal: false })
    expect(await refusal(get(`people:searchDirectoryPeople?query=e&readMask=names&${DOMAIN}`, await asPerson('otto', 'directory.readonly')))).toEqual([403, 'PERMISSION_DENIED'])
    expect((await get('people/me?personFields=names')).body.names[0].displayName).toBe('Mia Member')
  })
})

it('says what is wrong in a call', async () => {
  const row = (what: string, path: string, says: string, status = 400): Wrong => [what, () => get(path), status, says]
  const make = (what: string, body: unknown, says: string): Wrong => [what, () => call(mia, 'POST', 'people.googleapis.com/v1/people:createContact', body), 400, says]
  const otto = (await apps.do('google', 'contact', { person: 'mia', name: 'Otto' })).id
  const slim = await asPerson('mia', 'directory.readonly')
  expect(await notRefused([
    row('more on a page than there may be', 'people/me/connections?personFields=names&pageSize=1001', 'Page size must be between 1 and 1000'),
    row('pages of a half', 'people/me/connections?personFields=names&pageSize=1.5', 'Page size'),
    make('a field that is not there', { shoeSize: [{}] }, 'Unknown name "shoeSize"'),
    make('a name that is no list', { names: { givenName: 'Otto' } }, "person.names"),
    make('two names', { names: [{ givenName: 'Otto' }, { givenName: 'Carla' }] }, 'singleton'),
    row('a search for nothing in the directory', `people:searchDirectoryPeople?readMask=names&${DOMAIN}`, 'Query is required'),
    row('the contacts of somebody else', 'people/123/connections?personFields=names', 'Only people/me'),
    ['a contact with a right for the directory only', () => get(`people/${String(otto).replace('people/', '')}?personFields=names`, slim), 404, 'NOT_FOUND'],
  ])).toEqual([])
})
