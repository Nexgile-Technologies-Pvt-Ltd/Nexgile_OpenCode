/**
 * Servicely, the made-up service desk of the agent stack (AFD-5, #1357): the shape of the Table API of ServiceNow,
 * each right of each user, what it ignores without a word, and each fault against it. The server runs alone, on
 * 127.0.0.1, and calls nothing. What starts in it is written out in `expected` below, so a change of the made-up data
 * shows here.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_SERVICELY, FAULT_KINDS, SERVICELY_RIGHTS, SERVICELY_TABLES, startFakeBusiness, type FakeBusiness } from '../fake-business.ts'
import { fromZone, inZone, parseQuery, PRIORITY_OF, SERVICELY_DEFAULT_LIMIT, SERVICELY_MOST_START_ROWS, SERVICELY_START_TABLES, sysId } from '../fake-business/servicely.ts'

type User = keyof typeof DEV_SERVICELY.users
const basic = (user: string, password?: string) => ({ authorization: `Basic ${Buffer.from(`${user}:${password ?? DEV_SERVICELY.users[user as User].password}`).toString('base64')}` })

let clock = new Date('2026-12-20T10:00:00Z')
let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, now: () => clock })
})
afterAll(() => business.stop())
beforeEach(() => {
  business.reset()
  clock = new Date('2026-12-20T10:00:00Z')
})

interface Got { status: number; headers: Headers; body: any }
async function call(user: User | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Got> {
  const answer = await fetch(`${business.urls.servicely}${path}`, { method, headers: { ...(user ? basic(user) : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  const text = await answer.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    /* not JSON: the text stays */
  }
  return { status: answer.status, headers: answer.headers, body: parsed }
}
/** A list of a table. `params` without the prefix: `{ query, fields, limit, offset, display_value, ... }`. */
const sysparm = (params: Record<string, string | number>) => new URLSearchParams(Object.fromEntries(Object.entries(params).map(([key, value]) => [`sysparm_${key}`, String(value)])))
const list = (user: User, table: string, params: Record<string, string | number> = {}) => call(user, 'GET', `/api/now/table/${table}?${sysparm(params)}`)
const numbers = (got: Got): string[] => (got.body.result as Array<{ number: string }>).map(row => row.number)
const one = (user: User, table: string, id: string, params: Record<string, string> = {}) => call(user, 'GET', `/api/now/table/${table}/${id}?${sysparm(params)}`)
const inc = (n: number) => sysId(`incident:${n}`)
const req = (n: number) => sysId(`sc_request:${n}`)
const user = (name: string) => sysId(`sys_user:${name}`)
const INC = (n: number) => `INC00${10_000 + n}`
const state = () => business.state().servicely as { tables: Record<string, Array<Record<string, string>>>; journal: Array<Record<string, string>>; ignored: Array<{ user: string; table: string; in: string; part: string; why: string }>; tokens: number }
const stored = (table: string, id: string) => state().tables[table]?.find(row => row.sys_id === id) as Record<string, string>
const failureOf = (got: Got) => [got.status, got.body?.status, got.body?.error?.message, got.body?.error?.detail]

/** What Servicely starts with, written out: the callers and states of the twelve incidents. */
const expected = {
  ritas: [1, 3, 5, 8, 10, 12],
  mias: [2, 4, 6, 9, 11],
  byState: { '1': [2, 8, 9, 10], '2': [1, 6, 7, 12], '3': [3], '6': [4], '7': [5], '8': [11] },
  billing: [1, 3, 10],
}

describe('Servicely: signing in', () => {
  it('answers nobody without a sign-in, and says so in the shape of its errors', async () => {
    const none = await call(null, 'GET', '/api/now/table/incident')
    expect(failureOf(none)).toEqual([401, 'failure', 'User Not Authenticated', 'Required to provide Auth information'])
    expect(none.headers.get('www-authenticate')).toBe('BASIC realm="Servicely"')
    for (const headers of [basic('olivia.owner', 'wrong'), basic('nobody', 'made-up-servicely-olivia-password'), basic('lee.left', ''), basic('olivia.owner', ''), { authorization: 'Bearer not-a-token' }, { authorization: 'Basic !!!' }, { 'x-api-key': DEV_SERVICELY.users['olivia.owner'].password }]) {
      expect((await call(null, 'POST', '/api/now/table/incident', { short_description: 'x' }, headers)).status).toBe(401)
    }
    // Nothing was made by the calls that were refused
    expect(state().tables.incident?.length).toBe(12)
  })

  it('every made-up user signs in with a name and a password, and both say that they are made up', async () => {
    for (const [name, made] of Object.entries(DEV_SERVICELY.users)) {
      expect(made.password).toMatch(/^made-up-servicely-[a-z]+-password$/)
      expect(made.email).toMatch(/\.test$/)
      expect((await list(name as User, 'sys_user', { limit: 1 })).status).toBe(200)
    }
  })

  it('gives a user a token for a password, and a new one for the refresh token', async () => {
    const { clientId, clientSecret, tokenPath, expiresIn } = DEV_SERVICELY.oauth
    const form = (fields: Record<string, string>) => call(null, 'POST', tokenPath, new URLSearchParams(fields).toString(), { 'content-type': 'application/x-www-form-urlencoded' })
    const client = { client_id: clientId, client_secret: clientSecret }
    const token = await form({ grant_type: 'password', ...client, username: 'rita.requester', password: DEV_SERVICELY.users['rita.requester'].password })
    expect(token.status).toBe(200)
    expect(token.body).toMatchObject({ token_type: 'Bearer', scope: 'useraccount', expires_in: expiresIn - 1 })
    expect(token.headers.get('cache-control')).toBe('no-store')
    const read = (access: string) => call(null, 'GET', '/api/now/table/incident', undefined, { authorization: `Bearer ${access}` })
    // The token is the user's: Rita reads her six incidents with it
    expect((await read(token.body.access_token)).body.result.length).toBe(6)

    // One second before the end it works, at the end it does not
    clock = new Date(clock.getTime() + (expiresIn - 1) * 1000)
    expect((await read(token.body.access_token)).status).toBe(200)
    clock = new Date(clock.getTime() + 1000)
    expect((await read(token.body.access_token)).status).toBe(401)
    const again = await form({ grant_type: 'refresh_token', ...client, refresh_token: token.body.refresh_token })
    expect(again.status).toBe(200)
    expect(again.body.access_token).not.toBe(token.body.access_token)
    expect(again.body.refresh_token).toBe(token.body.refresh_token)
    expect((await read(again.body.access_token)).body.result.length).toBe(6)

    // A test ends every token at once
    expect(business.expireTokens()).toBe(2)
    expect((await read(again.body.access_token)).status).toBe(401)
    expect((await form({ grant_type: 'refresh_token', ...client, refresh_token: token.body.refresh_token })).status).toBe(200)

    // the client by itself works for the user whom an administrator has named for it, and who changes nothing
    const own = (await form({ grant_type: 'client_credentials', ...client })).body.access_token
    expect((await read(own)).status).toBe(200)

    const refused: Array<[Record<string, string>, number, string]> = [
      [{ grant_type: 'password', client_id: clientId, client_secret: 'wrong', username: 'rita.requester', password: DEV_SERVICELY.users['rita.requester'].password }, 401, 'invalid_client'],
      [{ grant_type: 'password', ...client, username: 'rita.requester', password: 'wrong' }, 401, 'access_denied'],
      [{ grant_type: 'password', ...client, username: 'lee.left', password: '' }, 401, 'access_denied'],
      [{ grant_type: 'refresh_token', ...client, refresh_token: 'made-up' }, 401, 'invalid_grant'],
      [{ grant_type: 'client_credentials', client_id: clientId, client_secret: 'wrong' }, 401, 'invalid_client'],
      [{ grant_type: 'device_code', ...client }, 400, 'unsupported_grant_type'],
    ]
    for (const [fields, status, error] of refused) {
      const got = await form(fields)
      expect([got.status, got.body.error]).toEqual([status, error])
    }
    expect((await call(null, 'POST', tokenPath, { grant_type: 'password' })).body.error).toBe('invalid_request')
    expect((await call(null, 'GET', tokenPath)).status).toBe(405)
  })

  it('lets a user agree on a page, and gives the tokens for the code of it: once, for a minute, and only to whoever asked', async () => {
    const { clientId, clientSecret, authorizePath, tokenPath, expiresIn, codeEndsIn } = DEV_SERVICELY.oauth
    const redirectUri = 'http://127.0.0.1:4150/agents/connect/callback?from=desk'
    const verifier = 'a-made-up-verifier-that-is-long-enough-for-pkce'
    const asked = { response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state: 'the state', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }
    const open = (query: Record<string, string>) => fetch(`${business.urls.servicely}${authorizePath}?${new URLSearchParams(query)}`, { redirect: 'manual' })
    const backTo = (response: Response) => Object.fromEntries(new URL(response.headers.get('location')!).searchParams)
    const agree = async (user: string, query: Record<string, string> = asked) => backTo(await open({ ...query, user }))
    const redeem = (code: string, more: Record<string, string> = {}) =>
      call(null, 'POST', tokenPath, new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, code_verifier: verifier, ...more }).toString(), { 'content-type': 'application/x-www-form-urlencoded' })

    // the page has a link for each user, and following it leads back with a code
    const page = await open(asked)
    expect(page.headers.get('content-type')).toContain('text/html')
    const html = await page.text()
    for (const name of Object.keys(DEV_SERVICELY.users)) expect(html).toContain(`user=${name}`)
    const link = /href="([^"]*user=rita\.requester)"/.exec(html)![1]!.replaceAll('&amp;', '&')
    const back = backTo(await fetch(new URL(link, page.url), { redirect: 'manual' }))
    expect(back).toEqual({ from: 'desk', state: 'the state', code: expect.stringMatching(/^made-up-servicely-code-/) })

    // the code gives Rita's tokens, once
    const given = await redeem(back.code!)
    expect(given.status).toBe(200)
    expect(given.body).toMatchObject({ token_type: 'Bearer', expires_in: expiresIn - 1 })
    expect((await call(null, 'GET', '/api/now/table/incident', undefined, { authorization: `Bearer ${given.body.access_token}` })).body.result.length).toBe(6)
    expect([(await redeem(back.code!)).status, (await redeem(back.code!)).body.error]).toEqual([401, 'invalid_grant'])

    // another address, another secret of PKCE or a late one gives nothing
    for (const wrong of [{ redirect_uri: 'http://127.0.0.1:4150/other' }, { code_verifier: 'another' }, { code_verifier: '' }]) expect((await redeem((await agree('olivia.owner')).code!, wrong)).body.error).toBe('invalid_grant')
    const early = await agree('olivia.owner')
    const late = await agree('olivia.owner')
    clock = new Date(clock.getTime() + codeEndsIn * 1000 - 1)
    expect((await redeem(early.code!)).status).toBe(200)
    clock = new Date(clock.getTime() + 1)
    expect((await redeem(late.code!)).body.error).toBe('invalid_grant')

    // whoever does not agree, or left, goes back with an error; without a client that is known nobody goes anywhere
    expect(await agree('')).toEqual({ from: 'desk', state: 'the state', error: 'access_denied' })
    expect((await agree('lee.left')).error).toBe('access_denied')
    expect((await agree('olivia.owner', { ...asked, state: '' })).error).toBe('invalid_request')
    expect((await agree('olivia.owner', { ...asked, code_challenge_method: 'plain' })).error).toBe('invalid_request')
    expect((await agree('olivia.owner', { ...asked, response_type: 'token' })).error).toBe('unsupported_response_type')
    for (const wrong of [{ client_id: 'another' }, { redirect_uri: 'https://example.com/' }, { redirect_uri: '' }]) expect((await open({ ...asked, ...wrong, user: 'olivia.owner' })).status).toBe(400)
    expect((await call(null, 'POST', authorizePath)).status).toBe(405)
  })

  it('knows its tables and its routes, and nothing else', async () => {
    expect(failureOf(await list('olivia.owner', 'cmdb_ci'))).toEqual([400, 'failure', 'Invalid table cmdb_ci', null])
    expect((await call('olivia.owner', 'GET', '/api/now/stats/incident')).status).toBe(404)
    expect((await call('olivia.owner', 'GET', '/api/now/table')).status).toBe(404)
    expect((await call('olivia.owner', 'DELETE', '/api/now/table/incident')).status).toBe(405)
    expect((await call('olivia.owner', 'POST', `/api/now/table/incident/${inc(1)}`, {})).status).toBe(405)
    // The routes with a version are the same ones
    expect((await call('olivia.owner', 'GET', '/api/now/v2/table/incident?sysparm_limit=1')).status).toBe(200)
    expect((await call('olivia.owner', 'GET', '/api/now/v1/table/incident?sysparm_limit=1')).status).toBe(200)
  })
})

describe('Servicely: a list', () => {
  it('gives every value as a string, a reference as a link with a value, and the count in a header', async () => {
    const got = await list('olivia.owner', 'incident')
    expect(got.status).toBe(200)
    expect(got.headers.get('x-total-count')).toBe('12')
    expect(got.body.result.length).toBe(12)
    const first = (got.body.result as Array<Record<string, unknown>>).find(row => row.number === INC(1)) as Record<string, any>
    expect(first).toMatchObject({ sys_id: inc(1), number: 'INC0010001', state: '2', impact: '2', urgency: '2', priority: '3', active: 'true', sys_mod_count: '0', sys_class_name: 'incident', category: 'billing', u_invoice_no: 'inv-1003', opened_at: '2026-12-01 01:15:00', work_notes: '', comments: '' })
    expect(first.caller_id).toEqual({ link: `${business.urls.servicely}/api/now/table/sys_user/${user('rita.requester')}`, value: user('rita.requester') })
    // An empty reference is an empty string, not an object
    const second = (got.body.result as Array<Record<string, unknown>>).find(row => row.number === INC(2)) as Record<string, any>
    expect(second.assigned_to).toBe('')
    for (const row of got.body.result as Array<Record<string, unknown>>) for (const [name, value] of Object.entries(row)) expect([name, typeof value === 'string' || (typeof value === 'object' && value !== null && typeof (value as any).value === 'string')]).toEqual([name, true])
    expect((await list('olivia.owner', 'incident', { exclude_reference_link: 'true', query: 'number=INC0010001' })).body.result[0].caller_id).toBe(user('rita.requester'))
  })

  it('has no order of its own: whoever needs one asks for it', async () => {
    const plain = numbers(await list('olivia.owner', 'incident'))
    const sorted = [...plain].sort()
    expect(plain).not.toEqual(sorted)
    expect(numbers(await list('olivia.owner', 'incident', { query: 'ORDERBYnumber' }))).toEqual(sorted)
    expect(numbers(await list('olivia.owner', 'incident', { query: 'ORDERBYDESCnumber' }))).toEqual([...sorted].reverse())
    // Two orders: by state, and in a state the newest first. Numbers are compared as numbers
    expect(numbers(await list('olivia.owner', 'incident', { query: 'ORDERBYstate^ORDERBYDESCnumber' }))).toEqual([10, 9, 8, 2, 12, 7, 6, 1, 3, 4, 5, 11].map(INC))
    // The same order each time, so pages do not overlap
    expect(numbers(await list('olivia.owner', 'incident'))).toEqual(plain)
  })

  it('pages with a limit and an offset, and links to the pages around', async () => {
    const page = (offset: number, limit = 5) => list('olivia.owner', 'incident', { query: 'ORDERBYnumber', limit, offset })
    expect(numbers(await page(0))).toEqual([1, 2, 3, 4, 5].map(INC))
    expect(numbers(await page(5))).toEqual([6, 7, 8, 9, 10].map(INC))
    expect(numbers(await page(10))).toEqual([11, 12].map(INC))
    expect(numbers(await page(12))).toEqual([])
    const rels = async (offset: number) => Object.fromEntries(((await page(offset)).headers.get('link') ?? '').split(',').map(part => [/rel="(\w+)"/.exec(part)?.[1], Number(/sysparm_offset=(\d+)/.exec(part)?.[1])]))
    expect(await rels(0)).toEqual({ first: 0, next: 5, last: 10 })
    expect(await rels(5)).toEqual({ first: 0, prev: 0, next: 10, last: 10 })
    expect(await rels(10)).toEqual({ first: 0, prev: 5, last: 10 })
    // A link is a whole address that can be called as it stands
    const next = /<([^>]+)>;rel="next"/.exec((await page(0)).headers.get('link') ?? '')?.[1] as string
    expect(next.startsWith(`${business.urls.servicely}/api/now/table/incident?`)).toBe(true)
    const followed = await fetch(next, { headers: basic('olivia.owner') })
    expect(((await followed.json()) as any).result.map((row: any) => row.number)).toEqual([6, 7, 8, 9, 10].map(INC))
    expect((await list('olivia.owner', 'incident', { limit: 5, suppress_pagination_header: 'true' })).headers.get('link')).toBeNull()
    expect((await list('olivia.owner', 'incident', { limit: 5, no_count: 'true' })).headers.get('x-total-count')).toBeNull()
    // The count is of the query, not of the page
    expect((await list('olivia.owner', 'incident', { limit: 1, query: 'state=1' })).headers.get('x-total-count')).toBe('4')
    // A limit that is no number counts as none, and without a limit it is 10,000
    for (const limit of ['abc', '-1', '0', '1.5', '']) expect((await list('olivia.owner', 'incident', { limit })).body.result.length).toBe(12)
    expect(/sysparm_limit=(\d+)/.exec((await list('olivia.owner', 'incident')).headers.get('link') ?? '')?.[1]).toBe(String(SERVICELY_DEFAULT_LIMIT))
    expect(SERVICELY_DEFAULT_LIMIT).toBe(10_000)
    expect((await list('olivia.owner', 'incident', { offset: '-5', query: 'ORDERBYnumber', limit: 1 })).body.result[0].number).toBe(INC(1))
  })

  it('gives the fields that were asked for, and ignores a name that does not exist', async () => {
    const got = await list('olivia.owner', 'incident', { fields: 'number, state,no_such_field,caller_id.email,caller_id.no_such,x.y.z', query: 'number=INC0010002' })
    expect(got.status).toBe(200)
    expect(got.body.result).toEqual([{ number: 'INC0010002', state: '1', 'caller_id.email': 'member@acme.test' }])
    expect(state().ignored.filter(entry => entry.in === 'sysparm_fields').map(entry => entry.part)).toEqual(['no_such_field', 'caller_id.no_such', 'x.y.z'])
    // Only names that do not exist: records without a field, not every field
    expect((await list('olivia.owner', 'incident', { fields: 'nothing,nope', limit: 2 })).body.result).toEqual([{}, {}])
    expect(Object.keys((await list('olivia.owner', 'incident', { fields: '', limit: 1 })).body.result[0]).length).toBeGreaterThan(20)
  })
})

describe('Servicely: the query language', () => {
  const found = async (query: string, as: User = 'olivia.owner') => numbers(await list(as, 'incident', { query: `${query}^ORDERBYnumber` }))
  const are = (ns: number[]) => ns.map(INC)

  it('compares with each operator', async () => {
    expect(await found('state=2')).toEqual(are(expected.byState['2']))
    expect(await found('state!=1')).toEqual(are([1, 3, 4, 5, 6, 7, 11, 12]))
    expect(await found('stateIN1,3')).toEqual(are([2, 3, 8, 9, 10]))
    expect(await found('stateNOT IN1,2')).toEqual(are([3, 4, 5, 11]))
    expect(await found('short_descriptionLIKEINVOICE')).toEqual(are(expected.billing))
    expect(await found('short_descriptionNOT LIKEi')).toEqual(are([5, 7]))
    expect(await found('numberSTARTSWITHINC001000')).toEqual(are([1, 2, 3, 4, 5, 6, 7, 8, 9]))
    expect(await found('numberENDSWITH2')).toEqual(are([2, 12]))
    expect(await found('assigned_toISEMPTY')).toEqual(are([2, 8, 9, 10, 11]))
    expect(await found('u_invoice_noISNOTEMPTY')).toEqual(are(expected.billing))
    expect(await found('priority<3')).toEqual(are([2, 7]))
    expect(await found('priority<=3')).toEqual(are([1, 2, 7, 10]))
    expect(await found('priority>4')).toEqual(are([3, 4, 5, 8, 9, 11]))
    expect(await found('sys_created_on>=2026-12-10 00:15:00')).toEqual(are([10, 11, 12]))
    expect(await found('sys_created_on>2026-12-10 00:15:00')).toEqual(are([11, 12]))
    expect(await found(`caller_id=${user('mia.member')}`)).toEqual(are(expected.mias))
    expect(await found('active=false')).toEqual(are([5, 11]))
  })

  it('compares text without a look at capital letters', async () => {
    expect(await found('category=BILLING')).toEqual(are(expected.billing))
    expect(await found('u_invoice_no=INV-1003')).toEqual(are([1]))
  })

  it('joins conditions with and, with or, and with a new query', async () => {
    expect(await found('category=billing^state=1')).toEqual(are([10]))
    // The or belongs to the condition before it: billing, and new or in progress
    expect(await found('category=billing^state=1^ORstate=2')).toEqual(are([1, 10]))
    expect(await found('category=network^NQcategory=software')).toEqual(are([7, 9]))
    expect(await found('category=network^state=2^NQcategory=software^state=2')).toEqual(are([7]))
    expect(await found('state=1^ORstate=2^category=hardware^ORcategory=network')).toEqual(are([2, 6, 7]))
    expect(await found('state=1^EQ')).toEqual(are(expected.byState['1']))
  })

  it('goes through a reference to a field of the other record', async () => {
    expect(await found('caller_id.email=member@acme.test')).toEqual(are(expected.mias))
    expect(await found('assigned_to.active=false')).toEqual(are([12]))
    expect(await found('assignment_group.name=Finance Systems')).toEqual(are(expected.billing))
    // An empty reference has no far field: it is empty, not an error
    expect(await found('assigned_to.emailISEMPTY')).toEqual(are([2, 8, 9, 10, 11]))
  })

  it('ignores a part that is not valid, and so finds more than was meant', async () => {
    // The field is spelled wrong: the condition is gone, and every new incident comes back, not only the billing ones
    expect(await found('categori=billing^state=1')).toEqual(are(expected.byState['1']))
    expect(await found('categori=billing')).toEqual(are([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))
    expect(await found('category~billing^state=3')).toEqual(are([3]))
    expect(await found('caller_id.no_such=x^state=3')).toEqual(are([3]))
    expect(await found('caller_id.email.domain=x^state=3')).toEqual(are([3]))
    // A journal field cannot be searched
    expect(await found('work_notesLIKELedgerly^state=3')).toEqual(are([3]))
    expect(await found('state=3^ORDERBYno_such')).toEqual(are([3]))
    // Of two conditions joined with or, the valid one stays
    expect(await found('categori=billing^ORstate=3')).toEqual(are([3]))
    expect(state().ignored.filter(entry => entry.in === 'sysparm_query').map(entry => [entry.part, entry.why])).toEqual([
      ['categori=billing', 'no field categori'],
      ['categori=billing', 'no field categori'],
      ['category~billing', 'not a condition: a field, an operator and a value'],
      ['caller_id.no_such=x', 'no field caller_id.no_such'],
      ['caller_id.email.domain=x', 'no field caller_id.email.domain'],
      ['work_notesLIKELedgerly', 'no field work_notes'],
      ['ORDERBYno_such', 'no field no_such to order by'],
      ['categori=billing', 'no field categori'],
    ])
    // None of this was an error
    expect((await list('olivia.owner', 'incident', { query: 'categori=billing' })).status).toBe(200)
  })

  it('takes a ^ in a value as the start of a new condition: a value has to be checked before it is sent', async () => {
    // Somebody searches for the text "x^ORstate=7": the text is cut at the ^, and the rest is a condition of its own
    expect(await found('short_descriptionLIKEno such text^ORstate=7')).toEqual(are([5]))
    expect(await found('u_invoice_no=inv-1003^NQstate=7')).toEqual(are([1, 5]))
  })
})

describe('Servicely: the limit comes before the rights', () => {
  it('a page is shorter than the limit, or empty, although later pages have rows for this user', async () => {
    const page = (offset: number, limit: number) => list('rita.requester', 'incident', { query: 'ORDERBYnumber', limit, offset })
    // The first two incidents: one is Rita's, one is not. She asked for two and gets one
    const first = await page(0, 2)
    expect(numbers(first)).toEqual([INC(1)])
    // The count is of the query, with the rows that she may not read
    expect(first.headers.get('x-total-count')).toBe('12')
    expect(first.headers.get('link')).toContain('rel="next"')
    // A page with nothing for her, and more behind it
    const empty = await page(1, 1)
    expect(numbers(empty)).toEqual([])
    expect(empty.headers.get('link')).toContain('rel="next"')
    expect(numbers(await page(2, 1))).toEqual([INC(3)])
    // Whoever reads every page gets everything that is theirs, and nothing else
    const all: string[] = []
    for (let offset = 0; offset < 12; offset += 5) all.push(...numbers(await page(offset, 5)))
    expect(all).toEqual(expected.ritas.map(INC))
    expect(numbers(await list('rita.requester', 'incident', { query: 'ORDERBYnumber' }))).toEqual(expected.ritas.map(INC))
  })
})

describe('Servicely: the rights of each user', () => {
  it('says in sentences who may do what', () => {
    expect(SERVICELY_RIGHTS.length).toBe(9)
    for (const role of ['admin', 'itil', 'snc_read_only']) expect(SERVICELY_RIGHTS.some(line => line.startsWith(role))).toBe(true)
    expect(Object.entries(DEV_SERVICELY.users).map(([name, made]) => [name, [...made.roles]])).toEqual([
      ['adam.admin', ['admin']],
      ['olivia.owner', ['itil']],
      ['eddie.editor', ['itil']],
      ['victor.viewer', ['itil', 'snc_read_only']],
      ['mia.member', []],
      ['rita.requester', []],
      ['svc.agents', ['itil']],
    ])
  })

  it('a requester reads their own incidents, an agent reads all', async () => {
    const mine = async (who: User) => numbers(await list(who, 'incident', { query: 'ORDERBYnumber' }))
    expect(await mine('rita.requester')).toEqual(expected.ritas.map(INC))
    expect(await mine('mia.member')).toEqual(expected.mias.map(INC))
    for (const agent of ['olivia.owner', 'eddie.editor', 'victor.viewer', 'svc.agents', 'adam.admin'] as User[]) expect((await mine(agent)).length).toBe(12)
    // One record of somebody else looks as if it were not there
    expect(failureOf(await one('rita.requester', 'incident', inc(2)))).toEqual([404, 'failure', 'No Record found', "Record doesn't exist or ACL restricts the record retrieval"])
    expect(failureOf(await one('rita.requester', 'incident', 'f'.repeat(32)))).toEqual([404, 'failure', 'No Record found', "Record doesn't exist or ACL restricts the record retrieval"])
    expect((await one('rita.requester', 'incident', inc(1))).body.result.number).toBe(INC(1))
    expect((await one('olivia.owner', 'incident', inc(2))).body.result.number).toBe(INC(2))
    // A query does not get around it
    expect(numbers(await list('rita.requester', 'incident', { query: `caller_id=${user('mia.member')}` }))).toEqual([])
    // The same through the table that incidents extend
    expect((await list('rita.requester', 'task')).body.result.length).toBe(8)
    expect((await one('rita.requester', 'task', inc(2))).status).toBe(404)
  })

  it('a field that a user may not read is missing in the answer, which is not the same as empty', async () => {
    const agent = (await one('eddie.editor', 'incident', inc(1))).body.result
    const requester = (await one('rita.requester', 'incident', inc(1))).body.result
    expect('work_notes' in agent).toBe(true)
    expect(agent.work_notes).toBe('')
    expect('work_notes' in requester).toBe(false)
    expect(Object.keys(agent).filter(key => !(key in requester))).toEqual(['work_notes'])
    // Asked for by name, it is still missing
    expect((await one('rita.requester', 'incident', inc(1), { fields: 'number,work_notes' })).body.result).toEqual({ number: INC(1) })
    expect((await list('rita.requester', 'incident', { fields: 'work_notes', query: 'number=INC0010001' })).body.result).toEqual([{}])
    // The text of the notes is in the display value, for those who may read the field
    const shown = (await one('eddie.editor', 'incident', inc(1), { display_value: 'true', fields: 'work_notes,comments' })).body.result
    expect(shown.work_notes).toBe('2026-12-02 05:30:00 - Eddie Editor (Work notes)\nLooked in Ledgerly: the refund ref-000001 is booked for this invoice.\n\n')
    const hers = (await one('rita.requester', 'incident', inc(1), { display_value: 'true', fields: 'work_notes,comments' })).body.result
    expect(Object.keys(hers)).toEqual(['comments'])
    expect(hers.comments).toContain('Rita Requester (Additional comments)\nI am still waiting for the money.')
    expect(JSON.stringify(hers)).not.toContain('Ledgerly')
    // The field of another record, reached through a reference
    expect((await one('rita.requester', 'incident', inc(1), { fields: 'caller_id.mobile_phone,caller_id.email' })).body.result).toEqual({ 'caller_id.email': 'rita@servicely.test' })
    expect(Object.keys((await one('eddie.editor', 'incident', inc(1), { fields: 'caller_id.mobile_phone,caller_id.email' })).body.result)).toEqual(['caller_id.mobile_phone', 'caller_id.email'])
  })

  it('the entries of a journal: a requester reads the comments of their own records, never a work note', async () => {
    const entries = async (who: User) => ((await list(who, 'sys_journal_field', { query: 'ORDERBYsys_created_on' })).body.result as Array<Record<string, string>>).map(entry => [entry.element, entry.element_id, entry.sys_created_by])
    expect(await entries('eddie.editor')).toEqual([
      ['comments', inc(1), 'rita.requester'],
      ['work_notes', inc(1), 'eddie.editor'],
      ['comments', inc(1), 'eddie.editor'],
      ['work_notes', inc(3), 'olivia.owner'],
    ])
    expect(await entries('rita.requester')).toEqual([
      ['comments', inc(1), 'rita.requester'],
      ['comments', inc(1), 'eddie.editor'],
    ])
    expect(await entries('mia.member')).toEqual([])
  })

  it('users, groups, articles, requests and approvals: each user sees their part', async () => {
    const count = async (who: User, table: string) => (await list(who, table)).body.result.length
    // One user left: a requester does not see them, and no mobile phone of anybody
    expect(await count('olivia.owner', 'sys_user')).toBe(8)
    expect(await count('rita.requester', 'sys_user')).toBe(7)
    expect((await list('rita.requester', 'sys_user')).body.result.every((row: Record<string, unknown>) => !('mobile_phone' in row) && 'email' in row)).toBe(true)
    expect((await list('olivia.owner', 'sys_user')).body.result.every((row: Record<string, unknown>) => 'mobile_phone' in row)).toBe(true)
    expect(await count('rita.requester', 'sys_user_group')).toBe(3)
    // Articles: published and for everybody, or all of them for an agent
    expect(numbers(await list('rita.requester', 'kb_knowledge', { query: 'ORDERBYnumber' }))).toEqual(['KB0010001', 'KB0010003'])
    expect(await count('eddie.editor', 'kb_knowledge')).toBe(5)
    // Requests: their own
    expect(numbers(await list('rita.requester', 'sc_request', { query: 'ORDERBYnumber' }))).toEqual(['REQ0010002', 'REQ0010005'])
    expect(numbers(await list('mia.member', 'sc_request', { query: 'ORDERBYnumber' }))).toEqual(['REQ0010001', 'REQ0010003'])
    expect(await count('svc.agents', 'sc_request')).toBe(5)
    // Approvals: the approver's own, or all of them for an agent
    expect(await count('mia.member', 'sysapproval_approver')).toBe(0)
    expect(await count('eddie.editor', 'sysapproval_approver')).toBe(5)
    // What says how the tables are built is open to every user
    for (const table of ['sys_db_object', 'sys_dictionary', 'sys_choice']) expect(await count('rita.requester', table)).toBe(await count('adam.admin', table))
  })

  it('a user who may only read writes nothing', async () => {
    expect((await list('victor.viewer', 'incident')).body.result.length).toBe(12)
    expect(failureOf(await call('victor.viewer', 'POST', '/api/now/table/incident', { short_description: 'x' }))).toEqual([403, 'failure', 'Operation Failed', 'ACL Exception Insert Failed due to security constraints'])
    expect(failureOf(await call('victor.viewer', 'PATCH', `/api/now/table/incident/${inc(1)}`, { short_description: 'x' }))).toEqual([403, 'failure', 'Operation Failed', 'ACL Exception Update Failed due to security constraints'])
    expect(failureOf(await call('victor.viewer', 'DELETE', `/api/now/table/incident/${inc(1)}`))).toEqual([403, 'failure', 'Operation Failed', 'ACL Exception Delete Failed due to security constraints'])
    expect(state().tables.incident?.length).toBe(12)
    expect(stored('incident', inc(1)).sys_mod_count).toBe('0')
  })

  it('what a requester makes is their own, whatever the body says', async () => {
    const made = await call('rita.requester', 'POST', '/api/now/table/incident', { short_description: 'My screen is dark', caller_id: user('mia.member'), assigned_to: user('adam.admin'), state: '6', priority: '1', urgency: '1', work_notes: 'a note that she may not write', comments: 'Please help.', opened_by: user('mia.member') })
    expect(made.status).toBe(201)
    const row = stored('incident', made.body.result.sys_id)
    expect(row).toMatchObject({ caller_id: user('rita.requester'), opened_by: user('rita.requester'), assigned_to: '', state: '1', urgency: '1', impact: '3', priority: '3', short_description: 'My screen is dark', sys_created_by: 'rita.requester' })
    expect(state().journal.filter(entry => entry.element_id === row.sys_id).map(entry => [entry.element, entry.value])).toEqual([['comments', 'Please help.']])
    expect(state().ignored.filter(entry => entry.in === 'body').map(entry => [entry.part, entry.why])).toEqual([
      ['caller_id', 'this user may not write this field'],
      ['assigned_to', 'this user may not write this field'],
      ['state', 'this user may not write this field'],
      ['priority', 'this user may not write this field'],
      ['work_notes', 'this user may not write this field'],
      ['opened_by', 'the system fills this field'],
    ])
    // A request likewise
    const asked = await call('mia.member', 'POST', '/api/now/table/sc_request', { short_description: 'A chair', requested_for: user('rita.requester'), approval: 'approved' })
    expect(stored('sc_request', asked.body.result.sys_id)).toMatchObject({ requested_for: user('mia.member'), approval: 'not requested', request_state: 'requested' })
    // And nothing else: no article, no user, no approval, no group
    for (const table of ['kb_knowledge', 'sys_user', 'sysapproval_approver', 'sys_user_group']) expect((await call('rita.requester', 'POST', `/api/now/table/${table}`, { name: 'x' })).status).toBe(403)
  })

  it('a requester changes a few fields of their own record, and the rest is left out without a word', async () => {
    const got = await call('rita.requester', 'PATCH', `/api/now/table/incident/${inc(8)}`, { urgency: '1', state: '7', assigned_to: user('adam.admin'), close_notes: 'x', comments: 'It is urgent now.' })
    expect(got.status).toBe(200)
    expect(got.body.result).toMatchObject({ urgency: '1', priority: '3', state: '1', assigned_to: '', close_notes: '', sys_mod_count: '1', sys_updated_by: 'rita.requester' })
    // Somebody else's record is not there for her, to read or to change
    expect((await call('rita.requester', 'PATCH', `/api/now/table/incident/${inc(2)}`, { urgency: '1' })).status).toBe(404)
    expect(stored('incident', inc(2)).urgency).toBe('1')
    expect(stored('incident', inc(2)).sys_mod_count).toBe('0')
    // Her own incident that is closed: she reads it and does not change it
    expect((await call('rita.requester', 'PATCH', `/api/now/table/incident/${inc(5)}`, { comments: 'again' })).status).toBe(403)
    // Her own user: the time zone, not the name
    const me = await call('rita.requester', 'PATCH', `/api/now/table/sys_user/${user('rita.requester')}`, { time_zone: 'Europe/Paris', name: 'Somebody Else', active: 'false' })
    expect(me.body.result).toMatchObject({ time_zone: 'Europe/Paris', name: 'Rita Requester', active: 'true' })
    expect((await call('rita.requester', 'PATCH', `/api/now/table/sys_user/${user('mia.member')}`, { time_zone: 'UTC' })).status).toBe(403)
  })

  it('an agent changes open incidents, an administrator also closed ones, and only an administrator deletes', async () => {
    expect((await call('eddie.editor', 'PATCH', `/api/now/table/incident/${inc(2)}`, { assigned_to: user('eddie.editor'), state: '2' })).body.result).toMatchObject({ state: '2', sys_mod_count: '1' })
    for (const closed of [5, 11]) expect(failureOf(await call('eddie.editor', 'PATCH', `/api/now/table/incident/${inc(closed)}`, { short_description: 'x' }))).toEqual([403, 'failure', 'Operation Failed', 'ACL Exception Update Failed due to security constraints'])
    expect((await call('adam.admin', 'PATCH', `/api/now/table/incident/${inc(5)}`, { short_description: 'Password reset (again)' })).status).toBe(200)
    expect((await call('eddie.editor', 'DELETE', `/api/now/table/incident/${inc(9)}`)).status).toBe(403)
    const gone = await call('adam.admin', 'DELETE', `/api/now/table/incident/${inc(1)}`)
    expect([gone.status, gone.body]).toEqual([204, ''])
    expect((await one('adam.admin', 'incident', inc(1))).status).toBe(404)
    expect((await call('adam.admin', 'DELETE', `/api/now/table/incident/${inc(1)}`)).status).toBe(404)
    // Its journal went with it
    expect(state().journal.map(entry => entry.element_id)).toEqual([inc(3)])
    // An agent does not make users or groups, and nobody writes what says how the tables are built
    expect((await call('eddie.editor', 'POST', '/api/now/table/sys_user', { user_name: 'new' })).status).toBe(403)
    expect((await call('eddie.editor', 'PATCH', `/api/now/table/sys_user_group/${sysId('sys_user_group:desk')}`, { name: 'x' })).status).toBe(403)
    const entry = (await list('adam.admin', 'sys_dictionary', { limit: 1 })).body.result[0]
    for (const table of ['sys_dictionary', 'sys_choice', 'sys_db_object', 'sys_journal_field', 'task']) expect((await call('adam.admin', 'POST', `/api/now/table/${table}`, { name: 'x' })).status).toBe(403)
    expect((await call('adam.admin', 'PATCH', `/api/now/table/sys_dictionary/${entry.sys_id}`, { max_length: '1' })).status).toBe(403)
    expect((await call('adam.admin', 'DELETE', `/api/now/table/sys_dictionary/${entry.sys_id}`)).status).toBe(403)
  })
})

describe('Servicely: making and changing a record', () => {
  const make = (body: Record<string, unknown>, as: User = 'eddie.editor', query = '') => call(as, 'POST', `/api/now/table/incident${query}`, body)
  const patch = (id: string, body: Record<string, unknown>, as: User = 'eddie.editor', query = '') => call(as, 'PATCH', `/api/now/table/incident/${id}${query}`, body)

  it('makes an incident with what the system fills, and says where it is', async () => {
    const got = await make({ short_description: 'The scanner beeps', caller_id: user('mia.member'), category: 'hardware', impact: '2', urgency: '1', no_such_field: 'x', number: 'INC9999999', sys_id: 'a'.repeat(32), opened_at: '2020-01-01 00:00:00', sys_mod_count: '99', sys_created_by: 'somebody' })
    expect(got.status).toBe(201)
    const made = got.body.result
    expect(made).toMatchObject({ number: 'INC0010013', short_description: 'The scanner beeps', state: '1', impact: '2', urgency: '1', priority: '2', active: 'true', approval: 'not requested', sys_class_name: 'incident', sys_mod_count: '0', sys_created_by: 'eddie.editor', sys_created_on: '2026-12-20 10:00:00', sys_updated_on: '2026-12-20 10:00:00', opened_at: '2026-12-20 10:00:00' })
    expect(made.sys_id).toMatch(/^[0-9a-f]{32}$/)
    expect(made.sys_id).not.toBe('a'.repeat(32))
    expect(made.opened_by.value).toBe(user('eddie.editor'))
    expect(made.caller_id.value).toBe(user('mia.member'))
    expect(got.headers.get('location')).toBe(`${business.urls.servicely}/api/now/table/incident/${made.sys_id}`)
    expect((await one('eddie.editor', 'incident', made.sys_id)).body.result).toEqual(made)
    expect(state().ignored.map(entry => [entry.part, entry.why])).toEqual([
      ['no_such_field', 'no field no_such_field'],
      ['number', 'the system fills this field'],
      ['sys_id', 'the system fills this field'],
      ['opened_at', 'the system fills this field'],
      ['sys_mod_count', 'the system fills this field'],
      ['sys_created_by', 'the system fills this field'],
    ])
    // The answer follows the same parameters as a read
    const short = await make({ short_description: 'Another' }, 'eddie.editor', '?sysparm_fields=number,state&sysparm_display_value=true')
    expect(short.body.result).toEqual({ number: 'INC0010014', state: 'New' })
    // An empty body makes an empty incident
    expect((await call('eddie.editor', 'POST', '/api/now/table/incident')).body.result.number).toBe('INC0010015')
  })

  it('has no key against repeats: the same call twice makes two records, and correlation_id finds them', async () => {
    const body = { short_description: 'Refund is missing', correlation_id: 'attempt-7f3a', correlation_display: 'nexgile-agents' }
    const first = await make(body, 'svc.agents')
    const second = await make(body, 'svc.agents', '', )
    expect([first.status, second.status]).toEqual([201, 201])
    expect(first.body.result.sys_id).not.toBe(second.body.result.sys_id)
    expect([first.body.result.number, second.body.result.number]).toEqual(['INC0010013', 'INC0010014'])
    // A header that other systems take as such a key means nothing here
    await call('svc.agents', 'POST', '/api/now/table/incident', body, { 'idempotency-key': 'k-1' })
    await call('svc.agents', 'POST', '/api/now/table/incident', body, { 'idempotency-key': 'k-1' })
    expect(numbers(await list('svc.agents', 'incident', { query: 'correlation_id=attempt-7f3a^ORDERBYnumber' }))).toEqual(['INC0010013', 'INC0010014', 'INC0010015', 'INC0010016'])
    expect(numbers(await list('svc.agents', 'incident', { query: 'correlation_id=attempt-0000' }))).toEqual([])
  })

  it('counts each change, and a call that changes nothing does not count', async () => {
    clock = new Date('2026-12-21T08:30:00Z')
    const changed = await patch(inc(2), { short_description: 'Scanner: cannot sign in' })
    expect(changed.status).toBe(200)
    expect(changed.body.result).toMatchObject({ short_description: 'Scanner: cannot sign in', sys_mod_count: '1', sys_updated_on: '2026-12-21 08:30:00', sys_updated_by: 'eddie.editor', sys_created_on: '2026-12-02 02:15:00', sys_created_by: 'mia.member' })
    clock = new Date('2026-12-21T09:00:00Z')
    const same = await patch(inc(2), { short_description: 'Scanner: cannot sign in' })
    expect(same.body.result).toMatchObject({ sys_mod_count: '1', sys_updated_on: '2026-12-21 08:30:00' })
    expect((await patch(inc(2), {})).body.result.sys_mod_count).toBe('1')
    // PUT does what PATCH does: the fields that are not named stay
    const put = await call('eddie.editor', 'PUT', `/api/now/table/incident/${inc(2)}`, { category: 'software' })
    expect(put.body.result).toMatchObject({ category: 'software', short_description: 'Scanner: cannot sign in', sys_mod_count: '2' })
  })

  it('nothing compares versions: of two changes the later one wins, and only the count tells', async () => {
    // Two agents read the same record
    const [a, b] = await Promise.all([one('eddie.editor', 'incident', inc(6)), one('olivia.owner', 'incident', inc(6))])
    expect(a.body.result.sys_mod_count).toBe(b.body.result.sys_mod_count)
    expect((await patch(inc(6), { short_description: 'From Eddie', impact: '1' }, 'eddie.editor')).status).toBe(200)
    // The second one writes with what it read before, and nobody stops it
    const late = await patch(inc(6), { short_description: 'From Olivia' }, 'olivia.owner')
    expect(late.status).toBe(200)
    expect(late.body.result).toMatchObject({ short_description: 'From Olivia', impact: '1', sys_mod_count: '2', sys_updated_by: 'olivia.owner' })
    // A header for a version means nothing
    expect((await call('olivia.owner', 'PATCH', `/api/now/table/incident/${inc(6)}`, { short_description: 'Again' }, { 'if-match': '"0"' })).status).toBe(200)
  })

  it('a rule changes a field back: the priority follows from impact and urgency', async () => {
    expect(stored('incident', inc(9))).toMatchObject({ impact: '3', urgency: '3', priority: '5' })
    const tried = await patch(inc(9), { priority: '1' })
    expect(tried.status).toBe(200)
    // No error, and the field is what it was. The call changed nothing, so not even the count moved
    expect(tried.body.result).toMatchObject({ priority: '5', sys_mod_count: '0' })
    expect((await patch(inc(9), { priority: '1', short_description: 'Signature' })).body.result).toMatchObject({ priority: '5', short_description: 'Signature', sys_mod_count: '1' })
    for (const [impact, row] of Object.entries(PRIORITY_OF)) {
      for (const [urgency, priority] of Object.entries(row)) expect((await patch(inc(9), { impact, urgency, priority: '4' })).body.result).toMatchObject({ impact, urgency, priority })
    }
    expect(PRIORITY_OF).toEqual({ '1': { '1': '1', '2': '2', '3': '3' }, '2': { '1': '2', '2': '3', '3': '4' }, '3': { '1': '3', '2': '4', '3': '5' } })
    // The same for `active`, which follows from the state
    expect((await patch(inc(9), { active: 'false' })).body.result.active).toBe('true')
  })

  it('cuts a text that is too long, and takes no value that does not fit the field', async () => {
    const got = await patch(inc(9), { short_description: 'x'.repeat(500), impact: 'high', urgency: 2, active: 'maybe', u_invoice_no: null, category: ['a'], correlation_id: 'c'.repeat(101) })
    expect(got.status).toBe(200)
    expect(got.body.result.short_description).toBe('x'.repeat(160))
    expect(got.body.result).toMatchObject({ impact: '3', urgency: '2', active: 'true', u_invoice_no: '', category: 'software', correlation_id: 'c'.repeat(100) })
    expect(state().ignored.map(entry => [entry.part, entry.why])).toEqual([
      ['impact', 'not a value for this field'],
      ['active', 'not a value for this field'],
      ['category', 'not a value for this field'],
    ])
    // A choice takes any text, and a reference takes any id: nothing checks them
    const odd = await patch(inc(9), { category: 'gardening', assigned_to: 'f'.repeat(32), state: '99' }, 'eddie.editor', '?sysparm_display_value=all')
    expect(odd.body.result.category).toEqual({ display_value: 'gardening', value: 'gardening' })
    expect(odd.body.result.assigned_to).toEqual({ display_value: '', value: 'f'.repeat(32), link: `${business.urls.servicely}/api/now/table/sys_user/${'f'.repeat(32)}` })
    expect(odd.body.result.state).toEqual({ display_value: '99', value: '99' })
    // A reference can be given as the object that a read gives
    expect((await patch(inc(9), { assigned_to: { link: 'ignored', value: user('olivia.owner') } })).body.result.assigned_to.value).toBe(user('olivia.owner'))
  })

  it('refuses a whole write when a rule asks for fields, and changes nothing then', async () => {
    const refusedWrite = await patch(inc(6), { state: '6', short_description: 'Done' })
    expect(failureOf(refusedWrite)).toEqual([403, 'failure', 'Operation Failed', 'Data Policy Exception: The following fields are mandatory: Resolution code, Resolution notes'])
    expect(stored('incident', inc(6))).toMatchObject({ state: '2', short_description: 'Laptop fan is loud', sys_mod_count: '0' })
    expect(failureOf(await patch(inc(6), { state: '6', close_code: 'solved' }))[3]).toBe('Data Policy Exception: The following fields are mandatory: Resolution notes')
    clock = new Date('2026-12-21T12:00:00Z')
    const resolved = await patch(inc(6), { state: '6', close_code: 'solved', close_notes: 'Cleaned the fan.' })
    expect(resolved.body.result).toMatchObject({ state: '6', resolved_at: '2026-12-21 12:00:00', closed_at: '', active: 'true' })
    clock = new Date('2026-12-22T12:00:00Z')
    const closed = await patch(inc(6), { state: '7' })
    expect(closed.body.result).toMatchObject({ state: '7', resolved_at: '2026-12-21 12:00:00', closed_at: '2026-12-22 12:00:00', active: 'false' })
    // Closed: the agent who closed it does not open it again
    expect((await patch(inc(6), { state: '2' })).status).toBe(403)
    // A new incident cannot be made as resolved without the fields either, and no half record stays
    expect((await make({ short_description: 'x', state: '6' })).status).toBe(403)
    expect(state().tables.incident?.length).toBe(12)
    expect((await make({ short_description: 'x', state: '8' })).body.result).toMatchObject({ state: '8', active: 'false' })
  })

  it('a journal field takes text and gives back nothing: the text is in the journal and in the display value', async () => {
    clock = new Date('2026-12-20T23:30:00Z')
    const got = await patch(inc(2), { work_notes: 'Called the user.', comments: 'We are on it.' })
    expect(got.status).toBe(200)
    // What was written does not come back as the value of the field
    expect(got.body.result).toMatchObject({ work_notes: '', comments: '', sys_mod_count: '1' })
    expect(stored('incident', inc(2))).toMatchObject({ work_notes: '', comments: '' })
    const entries = (await list('eddie.editor', 'sys_journal_field', { query: `element_id=${inc(2)}^ORDERBYelement` })).body.result
    expect(entries.map((entry: Record<string, string>) => [entry.name, entry.element, entry.value, entry.sys_created_by, entry.sys_created_on])).toEqual([
      ['incident', 'comments', 'We are on it.', 'eddie.editor', '2026-12-20 23:30:00'],
      ['incident', 'work_notes', 'Called the user.', 'eddie.editor', '2026-12-20 23:30:00'],
    ])
    await patch(inc(2), { work_notes: 'Second note.' }, 'olivia.owner')
    // The display value: every entry, the newest first, with the time in the zone of the reader (Eddie: Chicago, Olivia: Berlin)
    expect((await one('eddie.editor', 'incident', inc(2), { display_value: 'true', fields: 'work_notes' })).body.result.work_notes).toBe('2026-12-20 17:30:00 - Olivia Owner (Work notes)\nSecond note.\n\n2026-12-20 17:30:00 - Eddie Editor (Work notes)\nCalled the user.\n\n')
    expect((await one('olivia.owner', 'incident', inc(2), { display_value: 'all', fields: 'work_notes' })).body.result.work_notes).toEqual({ display_value: '2026-12-21 00:30:00 - Olivia Owner (Work notes)\nSecond note.\n\n2026-12-21 00:30:00 - Eddie Editor (Work notes)\nCalled the user.\n\n', value: '' })
    // An empty note is no note
    expect((await patch(inc(2), { work_notes: '' })).body.result.sys_mod_count).toBe('2')
    expect(state().journal.filter(entry => entry.element_id === inc(2)).length).toBe(3)
  })

  it('takes texts instead of stored values when the call says so', async () => {
    // Without the parameter the text of a choice is no number, and is not taken
    expect((await patch(inc(2), { state: 'In Progress' })).body.result.state).toBe('1')
    const got = await patch(inc(2), { state: 'in progress', category: 'Network', assigned_to: 'Olivia Owner', assignment_group: 'no such group' }, 'eddie.editor', '?sysparm_input_display_value=true')
    expect(got.body.result).toMatchObject({ state: '2', category: 'network', assignment_group: '' })
    expect(got.body.result.assigned_to.value).toBe(user('olivia.owner'))
    // A time is then a time of the user's own zone (Chicago in December: six hours behind)
    const due = await call('adam.admin', 'POST', '/api/now/table/sysapproval_approver?sysparm_input_display_value=true', { sysapproval: 'REQ0010005', approver: 'Eddie Editor', due_date: '2026-12-24 18:00:00' })
    expect(due.status).toBe(201)
    expect(stored('sysapproval_approver', due.body.result.sys_id)).toMatchObject({ sysapproval: req(5), approver: user('eddie.editor'), due_date: '2026-12-24 17:00:00' })
    // The zone is the one of the user's own record: after a move to Chicago the same text is six hours later
    await call('adam.admin', 'PATCH', `/api/now/table/sys_user/${user('adam.admin')}`, { time_zone: 'America/Chicago' })
    await call('adam.admin', 'PATCH', `/api/now/table/sysapproval_approver/${due.body.result.sys_id}?sysparm_input_display_value=true`, { due_date: '2026-12-24 18:00:00' })
    expect(stored('sysapproval_approver', due.body.result.sys_id).due_date).toBe('2026-12-25 00:00:00')
    // The approver gives the text of the state. The due date is not theirs to change
    const decided = await call('eddie.editor', 'PATCH', `/api/now/table/sysapproval_approver/${due.body.result.sys_id}?sysparm_input_display_value=true`, { due_date: '2026-12-30 18:00:00', state: 'Approved' })
    expect(stored('sysapproval_approver', decided.body.result.sys_id)).toMatchObject({ due_date: '2026-12-25 00:00:00', state: 'approved' })
    // What is no time becomes empty
    expect((await call('adam.admin', 'PATCH', `/api/now/table/sysapproval_approver/${due.body.result.sys_id}`, { due_date: 'tomorrow' })).body.result.due_date).toBe('')
  })

  it('refuses a body that is no object of JSON', async () => {
    for (const body of ['{"short_description":', '[1]', '"text"', '7']) {
      expect(failureOf(await call('eddie.editor', 'POST', '/api/now/table/incident', body, { 'content-type': 'application/json' }))[0]).toBe(400)
      expect(failureOf(await call('eddie.editor', 'PATCH', `/api/now/table/incident/${inc(2)}`, body, { 'content-type': 'application/json' }))[2]).toBe('Exception while reading request')
    }
    expect(state().tables.incident?.length).toBe(12)
  })
})

describe('Servicely: approvals', () => {
  const approvalOf = async (request: number, approver: string) => (state().tables.sysapproval_approver ?? []).find(row => row.sysapproval === req(request) && row.approver === user(approver))?.sys_id as string
  const decide = async (as: User, request: number, approver: string, body: Record<string, unknown>) => call(as, 'PATCH', `/api/now/table/sysapproval_approver/${await approvalOf(request, approver)}`, body)

  it('the approver approves, and the request follows', async () => {
    expect(stored('sc_request', req(1))).toMatchObject({ approval: 'requested', request_state: 'requested', sys_mod_count: '0' })
    clock = new Date('2026-12-21T09:00:00Z')
    const got = await decide('olivia.owner', 1, 'olivia.owner', { state: 'approved', comments: 'Fine.' })
    expect(got.body.result).toMatchObject({ state: 'approved', sys_mod_count: '1', sys_updated_by: 'olivia.owner' })
    expect(stored('sc_request', req(1))).toMatchObject({ approval: 'approved', request_state: 'in_process', active: 'true', sys_mod_count: '1', sys_updated_by: 'system', sys_updated_on: '2026-12-21 09:00:00' })
    // A second approval of the same changes nothing
    await decide('olivia.owner', 1, 'olivia.owner', { state: 'approved' })
    expect(stored('sc_request', req(1)).sys_mod_count).toBe('1')
  })

  it('two approvers: one is not enough, and one refusal refuses', async () => {
    await decide('olivia.owner', 4, 'olivia.owner', { state: 'approved' })
    expect(stored('sc_request', req(4))).toMatchObject({ approval: 'requested', request_state: 'requested' })
    await decide('adam.admin', 4, 'adam.admin', { state: 'approved' })
    expect(stored('sc_request', req(4))).toMatchObject({ approval: 'approved', request_state: 'in_process' })
    await decide('adam.admin', 4, 'adam.admin', { state: 'rejected' })
    expect(stored('sc_request', req(4))).toMatchObject({ approval: 'rejected', request_state: 'closed_rejected', active: 'false' })
  })

  it('nobody approves for another, and nobody sets the approval of a request by hand', async () => {
    // Eddie is an agent and reads the approval, and it is not his
    expect(failureOf(await decide('eddie.editor', 1, 'olivia.owner', { state: 'approved' }))).toEqual([403, 'failure', 'Operation Failed', 'ACL Exception Update Failed due to security constraints'])
    // Mia asked for the laptop: the approval is not there for her at all
    expect((await decide('mia.member', 1, 'olivia.owner', { state: 'approved' })).status).toBe(404)
    // The approver changes the state and nothing else
    await decide('olivia.owner', 1, 'olivia.owner', { approver: user('mia.member'), sysapproval: req(5) })
    expect(stored('sysapproval_approver', await approvalOf(1, 'olivia.owner'))).toMatchObject({ sysapproval: req(1), sys_mod_count: '0' })
    // The field of the request: left out for the requester and for an agent, without an error
    for (const who of ['mia.member', 'eddie.editor'] as User[]) {
      const got = await call(who, 'PATCH', `/api/now/table/sc_request/${req(1)}`, { approval: 'approved', request_state: 'closed_complete' })
      expect([got.status, got.body.result.approval, got.body.result.request_state]).toEqual([200, 'requested', 'requested'])
    }
    expect(stored('sc_request', req(1)).sys_mod_count).toBe('0')
  })
})

describe('Servicely: values and the texts that people see', () => {
  it('gives the stored value, the text, or both', async () => {
    const fields = 'number,state,priority,caller_id,assigned_to,opened_at,active,u_invoice_no,assignment_group'
    const raw = (await one('olivia.owner', 'incident', inc(1), { fields })).body.result
    expect(raw).toEqual({
      number: 'INC0010001',
      state: '2',
      priority: '3',
      caller_id: { link: `${business.urls.servicely}/api/now/table/sys_user/${user('rita.requester')}`, value: user('rita.requester') },
      assigned_to: { link: `${business.urls.servicely}/api/now/table/sys_user/${user('eddie.editor')}`, value: user('eddie.editor') },
      opened_at: '2026-12-01 01:15:00',
      active: 'true',
      u_invoice_no: 'inv-1003',
      assignment_group: { link: `${business.urls.servicely}/api/now/table/sys_user_group/${sysId('sys_user_group:finance')}`, value: sysId('sys_user_group:finance') },
    })
    const shown = (await one('olivia.owner', 'incident', inc(1), { fields, display_value: 'true' })).body.result
    expect(shown).toMatchObject({ number: 'INC0010001', state: 'In Progress', priority: '3 - Moderate', opened_at: '2026-12-01 02:15:00', active: 'true', u_invoice_no: 'inv-1003' })
    expect(shown.caller_id).toEqual({ display_value: 'Rita Requester', link: raw.caller_id.link })
    expect(shown.assignment_group.display_value).toBe('Finance Systems')
    const both = (await one('olivia.owner', 'incident', inc(1), { fields, display_value: 'all' })).body.result
    expect(both.state).toEqual({ display_value: 'In Progress', value: '2' })
    expect(both.opened_at).toEqual({ display_value: '2026-12-01 02:15:00', value: '2026-12-01 01:15:00' })
    expect(both.caller_id).toEqual({ display_value: 'Rita Requester', value: user('rita.requester'), link: raw.caller_id.link })
    // Without the links: only the value, or only the text
    expect((await one('olivia.owner', 'incident', inc(1), { fields: 'caller_id', exclude_reference_link: 'true' })).body.result.caller_id).toBe(user('rita.requester'))
    expect((await one('olivia.owner', 'incident', inc(1), { fields: 'caller_id', exclude_reference_link: 'true', display_value: 'true' })).body.result.caller_id).toBe('Rita Requester')
    // A value that is not `true` or `all` means the stored values
    expect((await one('olivia.owner', 'incident', inc(1), { fields: 'state', display_value: 'yes' })).body.result.state).toBe('2')
    // A reference to somebody who left still has its text for an agent
    expect((await one('olivia.owner', 'incident', inc(12), { fields: 'assigned_to', display_value: 'true' })).body.result.assigned_to.display_value).toBe('Lee Left')
  })

  it('shows a time in the zone of the user who asks, which can be another day', async () => {
    const opened = async (who: User) => (await one(who, 'incident', inc(1), { fields: 'opened_at', display_value: 'all' })).body.result.opened_at
    // Stored in UTC: 01:15 on 1 December
    expect(await opened('svc.agents')).toEqual({ display_value: '2026-12-01 01:15:00', value: '2026-12-01 01:15:00' })
    expect(await opened('olivia.owner')).toEqual({ display_value: '2026-12-01 02:15:00', value: '2026-12-01 01:15:00' })
    // Chicago: still the evening of 30 November
    expect(await opened('eddie.editor')).toEqual({ display_value: '2026-11-30 19:15:00', value: '2026-12-01 01:15:00' })
    // Kolkata: five and a half hours ahead
    expect(await opened('rita.requester')).toEqual({ display_value: '2026-12-01 06:45:00', value: '2026-12-01 01:15:00' })
    expect(DEV_SERVICELY.users['eddie.editor'].timeZone).toBe('America/Chicago')
  })

  it('turns times between a zone and UTC, also across the change of the clocks', () => {
    expect(inZone('2026-07-01 12:00:00', 'Europe/Berlin')).toBe('2026-07-01 14:00:00')
    expect(inZone('2026-01-01 12:00:00', 'Europe/Berlin')).toBe('2026-01-01 13:00:00')
    expect(inZone('2026-12-31 23:30:00', 'Asia/Kolkata')).toBe('2027-01-01 05:00:00')
    for (const [local, zone] of [['2026-07-01 14:00:00', 'Europe/Berlin'], ['2026-01-01 13:00:00', 'Europe/Berlin'], ['2026-11-30 19:15:00', 'America/Chicago'], ['2027-01-01 05:00:00', 'Asia/Kolkata'], ['2026-03-29 12:00:00', 'Europe/Berlin'], ['2026-10-25 12:00:00', 'Europe/Berlin']] as const) expect(inZone(fromZone(local, zone), zone)).toBe(local)
    expect(fromZone('2026-07-01 14:00:00', 'Europe/Berlin')).toBe('2026-07-01 12:00:00')
    // What is no time stays as it is, or becomes empty on the way in
    expect(inZone('', 'Europe/Berlin')).toBe('')
    expect(inZone('soon', 'Europe/Berlin')).toBe('soon')
    expect(fromZone('soon', 'Europe/Berlin')).toBe('')
    expect(fromZone('2026-13-45 99:00:00', 'Europe/Berlin')).toBe('')
    // A zone that is none counts as UTC
    for (const zone of ['Mars/Olympus', '', 'constructor']) expect([inZone('2026-07-01 12:00:00', zone), fromZone('2026-07-01 12:00:00', zone)]).toEqual(['2026-07-01 12:00:00', '2026-07-01 12:00:00'])
  })

  it('a user with a time zone that is none still gets answers, with the times of the system', async () => {
    const changed = await call('adam.admin', 'PATCH', `/api/now/table/sys_user/${user('adam.admin')}`, { time_zone: 'Mars/Olympus' })
    expect([changed.status, changed.body.result.time_zone]).toEqual([200, 'Mars/Olympus'])
    expect((await one('adam.admin', 'incident', inc(1), { fields: 'opened_at', display_value: 'all' })).body.result.opened_at).toEqual({ display_value: '2026-12-01 01:15:00', value: '2026-12-01 01:15:00' })
    const due = await call('adam.admin', 'POST', '/api/now/table/sysapproval_approver?sysparm_input_display_value=true', { due_date: '2026-12-24 18:00:00' })
    expect([due.status, due.body.result.due_date]).toEqual([201, '2026-12-24 18:00:00'])
  })

  it('a value that is the name of something every object has is a value like any other', async () => {
    // No table, no field and no choice of such a name, and nothing breaks
    for (const name of ['__proto__', 'constructor', 'toString']) expect(failureOf(await list('adam.admin', name))).toEqual([400, 'failure', `Invalid table ${name}`, null])
    expect((await list('adam.admin', 'incident', { fields: '__proto__,constructor,number,caller_id.__proto__', query: '__proto__=1^constructor.name=x^number=INC0010002^ORDERBY__proto__' })).body.result).toEqual([{ number: 'INC0010002' }])
    const got = await call('adam.admin', 'PATCH', `/api/now/table/incident/${inc(2)}?sysparm_display_value=all&sysparm_fields=category,impact,priority`, '{"__proto__":{"x":1},"constructor":"y","impact":"constructor","category":"constructor"}', { 'content-type': 'application/json' })
    expect(got.body.result).toEqual({ category: { display_value: 'constructor', value: 'constructor' }, impact: { display_value: '2 - Medium', value: '2' }, priority: { display_value: '2 - High', value: '2' } })
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })
})

describe('Servicely: how its tables are built', () => {
  it('the fields of a table that extends another stand under both names, as in the real system', async () => {
    const fieldsUnder = async (name: string) => ((await list('svc.agents', 'sys_dictionary', { query: `name=${name}`, fields: 'element' })).body.result as Array<{ element: string }>).map(row => row.element)
    const own = await fieldsUnder('incident')
    expect(own.sort()).toEqual(['caller_id', 'category', 'close_code', 'close_notes', 'resolved_at', 'u_invoice_no'])
    // Whoever reads only `name=incident` misses most of the fields of an incident
    expect(own).not.toContain('short_description')
    const table = (await list('svc.agents', 'sys_db_object', { query: 'name=incident', display_value: 'all' })).body.result[0]
    expect(table.super_class.display_value).toBe('task')
    const parent = (await one('svc.agents', 'sys_db_object', table.super_class.value)).body.result
    expect(parent).toMatchObject({ name: 'task', label: 'Task', super_class: '' })
    const all = [...own, ...(await fieldsUnder('task'))].sort()
    // And those together are exactly the fields that a read of an incident gives
    expect(all).toEqual(Object.keys((await one('adam.admin', 'incident', inc(1))).body.result).sort())
    expect(((await list('svc.agents', 'sys_dictionary', { query: 'nameINincident,task', fields: 'element' })).body.result as unknown[]).length).toBe(all.length)
  })

  it('says the type of each field, where a reference points, and what the system fills', async () => {
    const entry = async (name: string, element: string) => (await list('svc.agents', 'sys_dictionary', { query: `name=${name}^element=${element}` })).body.result[0]
    expect(await entry('incident', 'caller_id')).toMatchObject({
      name: 'incident',
      element: 'caller_id',
      column_label: 'Caller',
      internal_type: { link: `${business.urls.servicely}/api/now/table/sys_glide_object?name=reference`, value: 'reference' },
      reference: { link: `${business.urls.servicely}/api/now/table/sys_db_object?name=sys_user`, value: 'sys_user' },
      read_only: 'false',
      choice: 'false',
    })
    expect(await entry('task', 'short_description')).toMatchObject({ internal_type: { value: 'string' }, reference: '', max_length: '160', read_only: 'false' })
    expect(await entry('task', 'number')).toMatchObject({ read_only: 'true' })
    expect(await entry('task', 'work_notes')).toMatchObject({ internal_type: { value: 'journal_input' } })
    expect(await entry('task', 'opened_at')).toMatchObject({ internal_type: { value: 'glide_date_time' }, read_only: 'true' })
    expect(await entry('task', 'state')).toMatchObject({ internal_type: { value: 'integer' }, choice: 'true' })
    expect((await list('svc.agents', 'sys_dictionary', { query: 'name=task^element=state', display_value: 'true', fields: 'internal_type,reference' })).body.result[0]).toEqual({ internal_type: { display_value: 'integer', link: `${business.urls.servicely}/api/now/table/sys_glide_object?name=integer` }, reference: '' })
    const choices = (await list('svc.agents', 'sys_choice', { query: 'name=task^element=state^ORDERBYsequence', fields: 'value,label' })).body.result
    expect(choices).toEqual([
      { value: '1', label: 'New' },
      { value: '2', label: 'In Progress' },
      { value: '3', label: 'On Hold' },
      { value: '6', label: 'Resolved' },
      { value: '7', label: 'Closed' },
      { value: '8', label: 'Canceled' },
    ])
    // What the dictionary calls read-only is what a write leaves out
    const readOnly = ((await list('svc.agents', 'sys_dictionary', { query: 'nameINincident,task^read_only=true', fields: 'element' })).body.result as Array<{ element: string }>).map(row => row.element).sort()
    expect(readOnly).toEqual(['closed_at', 'number', 'opened_at', 'opened_by', 'resolved_at', 'sys_class_name', 'sys_created_by', 'sys_created_on', 'sys_id', 'sys_mod_count', 'sys_updated_by', 'sys_updated_on'])
    const before = stored('incident', inc(2))
    await call('adam.admin', 'PATCH', `/api/now/table/incident/${inc(2)}`, Object.fromEntries(readOnly.map(name => [name, '2020-01-01 00:00:00'])))
    expect(stored('incident', inc(2))).toEqual(before)
  })

  it('every table of the list answers, and every reference names a table of the list', async () => {
    const names = SERVICELY_TABLES.map(table => table.name)
    expect(names).toEqual(['task', 'incident', 'sc_request', 'sysapproval_approver', 'kb_knowledge', 'sys_user', 'sys_user_group', 'sys_db_object', 'sys_dictionary', 'sys_choice', 'sys_journal_field', 'sys_user_role', 'sys_user_has_role', 'sys_attachment'])
    for (const table of SERVICELY_TABLES) {
      expect((await list('adam.admin', table.name, { limit: 1 })).status).toBe(200)
      expect([...table.fields.map(field => field.name), 'sys_id', 'number']).toContain(table.display)
      for (const field of table.fields) if (field.type === 'reference') expect([...names, 'sys_glide_object']).toContain(field.reference as string)
    }
    expect(((await list('adam.admin', 'sys_db_object')).body.result as Array<{ name: string }>).map(row => row.name).sort()).toEqual([...names].sort())
  })

  it('through the table that others extend, a record has only the fields of that table', async () => {
    const tasks = (await list('svc.agents', 'task', { query: 'ORDERBYnumber' })).body.result as Array<Record<string, string>>
    expect(tasks.length).toBe(17)
    expect(tasks.map(task => task.sys_class_name)).toEqual([...Array(12).fill('incident'), ...Array(5).fill('sc_request')])
    expect('caller_id' in (tasks[0] as object)).toBe(false)
    expect('short_description' in (tasks[0] as object)).toBe(true)
    expect((await one('svc.agents', 'task', inc(1))).body.result).toMatchObject({ number: INC(1), sys_class_name: 'incident' })
    // An approval points to a task of either kind
    const approval = (await list('olivia.owner', 'sysapproval_approver', { query: `sysapproval=${req(1)}`, display_value: 'true' })).body.result[0]
    expect(approval.sysapproval).toEqual({ display_value: 'REQ0010001', link: `${business.urls.servicely}/api/now/table/task/${req(1)}` })
    // A change through it goes to the record itself, with the rules of its own table
    const got = await call('eddie.editor', 'PATCH', `/api/now/table/task/${inc(2)}`, { impact: '1', urgency: '1', caller_id: user('rita.requester') })
    expect(stored('incident', inc(2))).toMatchObject({ impact: '1', urgency: '1', priority: '1', caller_id: user('rita.requester'), sys_mod_count: '1' })
    expect(got.body.result.priority).toBe('1')
  })

  it('reads a query as the documentation of the real system describes it', () => {
    const all = () => true
    expect(parseQuery('', all)).toEqual({ alternatives: [[]], order: [], ignored: [] })
    expect(parseQuery('a=1^b!=2^ORc>=3^NQdLIKEx^ORDERBYa^ORDERBYDESCb', all)).toEqual({
      alternatives: [
        [[{ field: 'a', operator: '=', value: '1' }], [{ field: 'b', operator: '!=', value: '2' }, { field: 'c', operator: '>=', value: '3' }]],
        [[{ field: 'd', operator: 'LIKE', value: 'x' }]],
      ],
      order: [{ field: 'a', down: false }, { field: 'b', down: true }],
      ignored: [],
    })
    // The longest operator that fits is the one that is meant
    expect(parseQuery('aNOT LIKEx^bNOT IN1,2^cISNOTEMPTY^d<=1', all).alternatives[0]?.map(group => group[0]?.operator)).toEqual(['NOT LIKE', 'NOT IN', 'ISNOTEMPTY', '<='])
    // A value keeps everything after the operator, also an = and a space
    expect(parseQuery('a=b=c d', all).alternatives[0]).toEqual([[{ field: 'a', operator: '=', value: 'b=c d' }]])
    // A field that starts with the letters OR is still a field
    expect(parseQuery('order_no=1', all).alternatives[0]).toEqual([[{ field: 'order_no', operator: '=', value: '1' }]])
    expect(parseQuery('a=1^ORDERBY', all).ignored).toEqual([{ part: 'ORDERBY', why: 'no field (none) to order by' }])
    expect(parseQuery('=1^a^A=1^a b=1', all).ignored.map(part => part.part)).toEqual(['=1', 'a', 'A=1', 'a b=1'])
  })
})

describe('Servicely: each fault of the made-up systems', () => {
  const body = (attempt: string) => ({ short_description: 'Made by an agent', correlation_id: attempt })
  const post = (attempt: string) => call('svc.agents', 'POST', '/api/now/table/incident', body(attempt))
  const madeFor = async (attempt: string) => numbers(await list('svc.agents', 'incident', { query: `correlation_id=${attempt}^ORDERBYnumber` }))

  it('lost_answer: the record is made, the caller gets no answer, and finds it by the id of the attempt', async () => {
    business.fault({ fault: 'lost_answer', system: 'servicely', method: 'POST' })
    await expect(post('attempt-lost')).rejects.toThrow()
    // The read that follows is not hit by the fault, and finds exactly one
    expect(await madeFor('attempt-lost')).toEqual(['INC0010013'])
    expect(business.calls.filter(seen => seen.system === 'servicely').map(seen => [seen.method, seen.fault, seen.worked, seen.status, seen.signIn])).toEqual([
      ['POST', 'lost_answer', 1, 0, 'basic'],
      ['GET', null, 1, 200, 'basic'],
    ])
  })

  it('late: the answer is 504 in the shape of its errors, and the record is made afterwards', async () => {
    business.fault({ fault: 'late', system: 'servicely', path: '/api/now/table/incident' })
    const got = await post('attempt-late')
    expect(failureOf(got)).toEqual([504, 'failure', 'No answer in time (the ordered fault late). The work is done later.', null])
    expect(await madeFor('attempt-late')).toEqual([])
    expect(business.settle()).toBe(1)
    expect(await madeFor('attempt-late')).toEqual(['INC0010013'])
  })

  it('twice: one call makes two records, because nothing here stops a repeat', async () => {
    business.fault({ fault: 'twice', system: 'servicely' })
    const got = await post('attempt-twice')
    expect(got.status).toBe(201)
    expect(got.body.result.number).toBe('INC0010013')
    expect(await madeFor('attempt-twice')).toEqual(['INC0010013', 'INC0010014'])
  })

  it('error_500 and limit_429: nothing is made, and the answers have its shape', async () => {
    business.fault({ fault: 'error_500', system: 'servicely' })
    expect(failureOf(await post('attempt-500'))).toEqual([500, 'failure', 'The system failed (the ordered fault error_500). The work was not done.', null])
    business.fault({ fault: 'limit_429', system: 'servicely', retry_after: 7 })
    const limited = await post('attempt-429')
    expect(failureOf(limited)).toEqual([429, 'failure', 'Too many calls (the ordered fault limit_429). The work was not done.', null])
    expect(limited.headers.get('retry-after')).toBe('7')
    expect(state().tables.incident?.length).toBe(12)
  })

  it('wrong_shape and slow: the work is done once', async () => {
    business.fault({ fault: 'wrong_shape', system: 'servicely', as: 'text' })
    const odd = await post('attempt-shape')
    expect([odd.status, typeof odd.body]).toEqual([200, 'string'])
    business.fault({ fault: 'slow', system: 'servicely', ms: 30 })
    const started = Date.now()
    expect((await post('attempt-slow')).status).toBe(201)
    expect(Date.now() - started).toBeGreaterThanOrEqual(25)
    expect(await madeFor('attempt-shape')).toEqual(['INC0010013'])
    expect(await madeFor('attempt-slow')).toEqual(['INC0010014'])
    expect(FAULT_KINDS.length).toBe(7)
  })

  it('a fault for one system leaves the other alone, and a reset brings back what Servicely starts with', async () => {
    business.fault({ fault: 'error_500', system: 'ledgerly' })
    expect((await post('attempt-other')).status).toBe(201)
    expect(business.state().waiting.faults.length).toBe(1)
    await call('eddie.editor', 'PATCH', `/api/now/table/incident/${inc(2)}`, { work_notes: 'x', short_description: 'changed' })
    const changed = JSON.stringify(state())
    business.reset()
    const fresh = state()
    expect(JSON.stringify(fresh)).not.toBe(changed)
    expect(fresh.tables.incident?.length).toBe(12)
    expect(fresh.journal.length).toBe(4)
    expect(fresh.ignored).toEqual([])
    expect(stored('incident', inc(2)).short_description).toBe('Cannot sign in to the warehouse scanner')
    // The same ids and numbers after each start: a test can name a record
    expect((await post('attempt-again')).body.result.number).toBe('INC0010013')
    expect(Object.fromEntries(Object.entries(fresh.tables).map(([name, rows]) => [name, rows.length]))).toEqual({ incident: 12, sc_request: 5, sysapproval_approver: 5, kb_knowledge: 5, sys_user: 8, sys_user_group: 3 })
  })
})

describe('Servicely: a world of its own for each test', () => {
  type InWorld = { url: string; urls: { servicely: string } }
  const at = async (world: InWorld, who: User | null, method: string, path: string, body?: unknown): Promise<Got> => {
    const answer = await fetch(`${world.urls.servicely}${path}`, { method, headers: { ...(who ? basic(who) : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await answer.text()
    return { status: answer.status, headers: answer.headers, body: text === '' ? '' : JSON.parse(text) }
  }
  const stateOf = async (world: InWorld) => ((await (await fetch(`${world.url}/_dev/state`)).json()) as any).servicely as ReturnType<typeof state>
  const open = async (start?: unknown) => {
    const answer = await fetch(`${business.url}/_dev/worlds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(start === undefined ? {} : { start }) })
    return { status: answer.status, body: (await answer.json()) as any }
  }
  const START = {
    servicely: {
      incident: [
        { number: 'INC0000042', short_description: 'Refund for invoice inv-1 has not arrived', caller_id: 'rita.requester', category: 'billing', u_invoice_no: 'inv-1', impact: '2', urgency: '2', assignment_group: 'Finance Systems', sys_created_on: '2026-12-17 09:30:00', comments: 'Where is my money?', work_notes: 'Looks like a repeat.' },
        { short_description: 'Printer prints blank pages', caller_id: 'mia.member', opened_by: 'eddie.editor', sys_updated_by: 'olivia.owner', state: '6', close_code: 'solved', close_notes: 'New toner.', assigned_to: user('eddie.editor') },
        { short_description: 'Points to somebody who is not there', assigned_to: 'f'.repeat(32) },
      ],
      sysapproval_approver: [{ sysapproval: 'REQ0010001', approver: 'olivia.owner' }],
      sc_request: [{ short_description: 'A chair', requested_for: 'mia.member', approval: 'requested' }],
    },
  }

  it('each world has a Servicely of its own, with addresses of its own', async () => {
    const [one, two] = [business.openWorld(), business.openWorld()]
    expect(one.urls.servicely).toBe(`${one.url}/servicely`)
    const made = await at(one, 'eddie.editor', 'POST', '/api/now/table/incident', { short_description: 'Only in this world', caller_id: user('rita.requester') })
    expect(made.status).toBe(201)
    // Every address that it gives leads back into its world
    expect(made.headers.get('location')).toBe(`${one.urls.servicely}/api/now/table/incident/${made.body.result.sys_id}`)
    expect(made.body.result.caller_id.link).toBe(`${one.urls.servicely}/api/now/table/sys_user/${user('rita.requester')}`)
    expect((await at(one, 'eddie.editor', 'GET', '/api/now/table/incident?sysparm_limit=5')).headers.get('link')).toContain(`<${one.urls.servicely}/api/now/table/incident?`)
    const help = (await (await fetch(`${one.url}/_dev`)).json()) as any
    expect(help.systems.servicely.signIn.oauthPassword.tokenUrl).toBe(`${one.urls.servicely}/oauth_token.do`)
    expect(help.systems.servicely.tables.incident).toBe(`${one.urls.servicely}/api/now/table/incident`)
    // The other world and the systems outside of every world know nothing of it
    expect((await stateOf(one)).tables.incident?.length).toBe(13)
    expect((await stateOf(two)).tables.incident?.length).toBe(12)
    expect(state().tables.incident?.length).toBe(12)
    expect((await at(two, 'eddie.editor', 'GET', `/api/now/table/incident/${made.body.result.sys_id}`)).status).toBe(404)
    // A fault of one world, and a token of one world, are that world's alone
    await fetch(`${one.url}/_dev/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fault: 'error_500', system: 'servicely' }) })
    expect((await at(two, 'eddie.editor', 'GET', '/api/now/table/incident?sysparm_limit=1')).status).toBe(200)
    expect((await list('eddie.editor', 'incident', { limit: 1 })).status).toBe(200)
    expect(failureOf(await at(one, 'eddie.editor', 'GET', '/api/now/table/incident?sysparm_limit=1'))[0]).toBe(500)
    const form = new URLSearchParams({ grant_type: 'password', client_id: DEV_SERVICELY.oauth.clientId, client_secret: DEV_SERVICELY.oauth.clientSecret, username: 'svc.agents', password: DEV_SERVICELY.users['svc.agents'].password }).toString()
    const token = (await (await fetch(`${one.urls.servicely}/oauth_token.do`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).json()) as { access_token: string }
    const withToken = (world: InWorld) => fetch(`${world.urls.servicely}/api/now/table/incident?sysparm_limit=1`, { headers: { authorization: `Bearer ${token.access_token}` } })
    expect([(await withToken(one)).status, (await withToken(two)).status, (await withToken(business)).status]).toEqual([200, 401, 401])
    one.close()
    expect((await at(one, 'eddie.editor', 'GET', '/api/now/table/incident')).status).toBe(404)
    two.close()
  })

  it('a world starts with the records that it names, and with the made-up users and groups', async () => {
    const world = business.openWorld(START)
    const begun = await stateOf(world)
    expect(Object.fromEntries(Object.entries(begun.tables).map(([name, rows]) => [name, rows.length]))).toEqual({ incident: 3, sc_request: 1, sysapproval_approver: 1, kb_knowledge: 0, sys_user: 8, sys_user_group: 3 })
    const [first, second, third] = begun.tables.incident as [Record<string, string>, Record<string, string>, Record<string, string>]
    // What the start names, with the references that it wrote as a person would
    expect(first).toMatchObject({ sys_id: sysId('incident:start:1'), number: 'INC0000042', caller_id: user('rita.requester'), assignment_group: sysId('sys_user_group:finance'), category: 'billing', u_invoice_no: 'inv-1', sys_created_on: '2026-12-17 09:30:00', sys_updated_on: '2026-12-17 09:30:00', opened_at: '2026-12-17 09:30:00', comments: '', work_notes: '' })
    // Who opened and made it: the caller, when the start does not say
    expect(first).toMatchObject({ opened_by: user('rita.requester'), sys_created_by: 'rita.requester', sys_updated_by: 'rita.requester' })
    expect(second).toMatchObject({ opened_by: user('eddie.editor'), sys_created_by: 'mia.member', sys_updated_by: 'olivia.owner' })
    expect(third).toMatchObject({ opened_by: '', sys_created_by: 'adam.admin', sys_updated_by: 'adam.admin' })
    expect(begun.tables.sc_request?.[0]).toMatchObject({ requested_for: user('mia.member'), opened_by: user('mia.member'), sys_created_by: 'mia.member', number: 'REQ0010001' })
    // What it does not name is what a new record has, and what the system computes is computed
    expect(first).toMatchObject({ state: '1', priority: '3', active: 'true', sys_mod_count: '0', sys_class_name: 'incident', approval: 'not requested', assigned_to: '' })
    expect(second).toMatchObject({ number: 'INC0010001', state: '6', priority: '5', active: 'true', resolved_at: '2026-12-01 08:00:00', assigned_to: user('eddie.editor') })
    // A reference to nothing is kept, as the system itself keeps one
    expect(third).toMatchObject({ number: 'INC0010002', assigned_to: 'f'.repeat(32) })
    // An approval names its request by the number, although the request comes later in the start
    expect(begun.tables.sysapproval_approver?.[0]).toMatchObject({ sysapproval: begun.tables.sc_request?.[0]?.sys_id, approver: user('olivia.owner'), state: 'requested' })
    expect(begun.journal.map(entry => [entry.element, entry.element_id, entry.value, entry.sys_created_by, entry.sys_created_on])).toEqual([
      ['comments', first.sys_id, 'Where is my money?', 'rita.requester', '2026-12-17 09:30:00'],
      ['work_notes', first.sys_id, 'Looks like a repeat.', 'rita.requester', '2026-12-17 09:30:00'],
    ])

    // The rights are the same as always: the caller reads their own, with the comment and without the note
    expect(numbers(await at(world, 'rita.requester', 'GET', '/api/now/table/incident?sysparm_query=ORDERBYnumber'))).toEqual(['INC0000042'])
    expect(numbers(await at(world, 'mia.member', 'GET', '/api/now/table/incident'))).toEqual(['INC0010001'])
    const hers = (await at(world, 'rita.requester', 'GET', `/api/now/table/incident/${first.sys_id}?sysparm_display_value=true&sysparm_fields=comments,work_notes,assignment_group,caller_id`)).body.result
    expect(hers).toEqual({ comments: '2026-12-17 15:00:00 - Rita Requester (Additional comments)\nWhere is my money?\n\n', assignment_group: { display_value: 'Finance Systems', link: `${world.urls.servicely}/api/now/table/sys_user_group/${sysId('sys_user_group:finance')}` }, caller_id: { display_value: 'Rita Requester', link: `${world.urls.servicely}/api/now/table/sys_user/${user('rita.requester')}` } })
    // The rules too: the approver approves, and the request of the start follows
    const approval = begun.tables.sysapproval_approver?.[0]?.sys_id as string
    expect((await at(world, 'olivia.owner', 'PATCH', `/api/now/table/sysapproval_approver/${approval}`, { state: 'approved' })).status).toBe(200)
    expect((await stateOf(world)).tables.sc_request?.[0]).toMatchObject({ approval: 'approved', request_state: 'in_process' })

    // A new record gets a number above every number of the start, and a reset brings the start back, not the made-up records
    expect((await at(world, 'eddie.editor', 'POST', '/api/now/table/incident', {})).body.result.number).toBe('INC0010003')
    expect((await at(world, 'mia.member', 'POST', '/api/now/table/sc_request', {})).body.result.number).toBe('REQ0010002')
    await fetch(`${world.url}/_dev/reset`, { method: 'POST' })
    expect(JSON.stringify(await stateOf(world))).toBe(JSON.stringify(begun))
    expect(state().tables.incident?.length).toBe(12)
    world.close()
  })

  it('a start with numbers of its own: no later record gets one of them', async () => {
    const world = business.openWorld({ servicely: { incident: [{}, { number: 'INC0010001' }, { number: 'INC0010007' }, {}, { number: 'TICKET-1' }], kb_knowledge: [{ number: 'KB0010002', short_description: 'How to', workflow_state: 'published' }, { short_description: 'Draft' }] } })
    const begun = await stateOf(world)
    expect(begun.tables.incident?.map(row => row.number)).toEqual(['INC0010002', 'INC0010001', 'INC0010007', 'INC0010003', 'TICKET-1'])
    expect(begun.tables.kb_knowledge?.map(row => [row.number, row.workflow_state, row.active])).toEqual([['KB0010002', 'published', 'true'], ['KB0010001', 'draft', 'true']])
    expect((await at(world, 'eddie.editor', 'POST', '/api/now/table/incident', {})).body.result.number).toBe('INC0010008')
    expect((await at(world, 'eddie.editor', 'POST', '/api/now/table/kb_knowledge', {})).body.result.number).toBe('KB0010003')
    // An empty start: no records, and the users are there
    const empty = business.openWorld({ servicely: {} })
    expect(Object.values((await stateOf(empty)).tables).map(rows => rows.length)).toEqual([0, 0, 0, 0, 8, 3])
    expect((await at(empty, 'rita.requester', 'POST', '/api/now/table/incident', { short_description: 'The first' })).body.result.number).toBe('INC0010001')
    world.close()
    empty.close()
  })

  it('refuses a start that it could not hold, with a sentence that says what is wrong, and makes no world then', async () => {
    const before = ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length
    const id = 'a'.repeat(32)
    const refused: Array<[unknown, string]> = [
      [[], 'servicely: a start is a JSON object with lists of records: incident, sc_request, sysapproval_approver, kb_knowledge'],
      ['x', 'servicely: a start is a JSON object'],
      [{ sys_user: [] }, 'servicely: a start has no "sys_user". It names records of incident, sc_request, sysapproval_approver, kb_knowledge; the users and the groups are always the made-up ones'],
      [{ incident: {} }, 'servicely: incident is a list of records'],
      [{ incident: [7] }, 'servicely: incident[0] is a JSON object with the fields of the record'],
      [{ incident: [{}, { categori: 'billing' }] }, 'servicely: incident[1] has a field "categori", which incident does not have, or which follows from the table'],
      [{ incident: [{ sys_class_name: 'incident' }] }, 'servicely: incident[0] has a field "sys_class_name"'],
      [{ sc_request: [{ caller_id: 'mia.member' }] }, 'servicely: sc_request[0] has a field "caller_id"'],
      [{ incident: [{ impact: 2 }] }, 'servicely: incident[0].impact is a text, as every value of Servicely is'],
      [{ incident: [{ short_description: null }] }, 'servicely: incident[0].short_description is a text'],
      [{ incident: [{ impact: 'high' }] }, 'servicely: incident[0].impact is one of 1, 2, 3'],
      [{ incident: [{ category: 'Billing' }] }, 'servicely: incident[0].category is one of inquiry, software, hardware, network, billing'],
      [{ incident: [{ state: 'constructor' }] }, 'servicely: incident[0].state is one of 1, 2, 3, 6, 7, 8'],
      [{ incident: [{ sys_mod_count: '-1' }] }, 'servicely: incident[0].sys_mod_count is a whole number as a text, such as "2"'],
      [{ kb_knowledge: [{ active: 'yes' }] }, 'servicely: kb_knowledge[0].active is "true" or "false"'],
      [{ incident: [{ opened_at: 'yesterday' }] }, 'servicely: incident[0].opened_at is a time in UTC such as "2026-12-01 09:30:00"'],
      [{ incident: [{ opened_at: '2026-13-01 00:00:00' }] }, 'servicely: incident[0].opened_at is a time in UTC'],
      [{ incident: [{ sys_id: 'ABC' }] }, 'servicely: incident[0].sys_id has 32 characters of 0-9 and a-f'],
      [{ incident: [{ sys_id: id }], sc_request: [{ sys_id: id }] }, 'servicely: sc_request[0].sys_id is the id of another record'],
      [{ incident: [{ sys_id: user('adam.admin') }] }, 'servicely: incident[0].sys_id is the id of another record'],
      [{ incident: [{ short_description: 'x'.repeat(161) }] }, 'servicely: incident[0].short_description has at most 160 characters'],
      [{ incident: [{ number: 'INC1' }, { number: 'INC1' }] }, 'servicely: incident[1].number is "INC1", the number of another record of incident'],
      [{ incident: [{ caller_id: 'nobody' }] }, 'servicely: incident[0].caller_id is "nobody", which names nothing: a reference is a sys_id, or the user_name of a user (adam.admin, olivia.owner, eddie.editor, victor.viewer, mia.member, rita.requester, svc.agents, lee.left)'],
      [{ incident: [{ caller_id: 'Rita Requester' }] }, 'servicely: incident[0].caller_id is "Rita Requester", which names nothing'],
      [{ incident: [{ assignment_group: 'finance systems' }] }, 'servicely: incident[0].assignment_group is "finance systems", which names nothing: a reference is a sys_id, or the name of a group (Service Desk, Finance Systems, Facilities)'],
      [{ sysapproval_approver: [{ sysapproval: 'REQ0099999' }] }, 'servicely: sysapproval_approver[0].sysapproval is "REQ0099999", which names nothing: a reference is a sys_id, or the number of an incident or a request of this start'],
      [{ incident: [{ state: '6' }] }, 'servicely: incident[0]: an incident in the state 6 or 7 names close_code and close_notes'],
      [{ incident: [{ impact: '1', urgency: '1', priority: '5' }] }, 'servicely: incident[0].priority follows from other fields of the record and is "1" here: leave it out, or change those fields'],
      [{ incident: [{ state: '8', active: 'true' }] }, 'servicely: incident[0].active follows from other fields of the record and is "false" here'],
      [{ sc_request: [{ request_state: 'closed_complete', active: 'true' }] }, 'servicely: sc_request[0].active follows from other fields of the record and is "false" here'],
      [{ incident: Array.from({ length: SERVICELY_MOST_START_ROWS + 1 }, () => ({})) }, `servicely: incident has at most ${SERVICELY_MOST_START_ROWS} records`],
    ]
    for (const [start, words] of refused) {
      const got = await open({ servicely: start })
      expect([got.status, String(got.body.error).startsWith(words) ? words : got.body.error]).toEqual([400, words])
      expect(() => business.openWorld({ servicely: start })).toThrow(words)
    }
    expect(((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length).toBe(before)
    // As many records as the limit allows are taken
    const full = business.openWorld({ servicely: { incident: Array.from({ length: SERVICELY_MOST_START_ROWS }, () => ({})) } })
    expect((await stateOf(full)).tables.incident?.length).toBe(SERVICELY_MOST_START_ROWS)
    full.close()
    expect([...SERVICELY_START_TABLES]).toEqual(['incident', 'sc_request', 'sysapproval_approver', 'kb_knowledge'])
  })

  it('a column can be closed to a search or to a range and the order, and then a part of the query is ignored or nothing comes', async () => {
    const ask = async (world: InWorld, who: User, query: string) => {
      const { body, headers } = await at(world, who, 'GET', `/api/now/table/incident?${sysparm({ query, fields: 'number', limit: 3 })}`)
      return [body.result.map((row: { number: string }) => Number(row.number.slice(-2))), headers.get('x-total-count')]
    }
    const closed = (column: string, right: string, gives: string, table = 'incident') => ({ table, column, right, gives })
    // A start that only closes columns keeps the made-up records
    const world = business.openWorld({ servicely: { closed_columns: [closed('category', 'query_match', 'all'), closed('opened_at', 'query_range', 'all'), closed('u_invoice_no', 'query_match', 'none'), closed('email', 'query_range', 'none', 'sys_user')] } })
    const open: Array<[string, number[], string]> = [
      ['category=billing^ORDERBYnumber', [1, 2, 3], '12'],
      ['categoryLIKEbilling^ORDERBYnumber', [1, 3, 10], '3'],
      ['state=1^category=billing^ORDERBYnumber', [2, 8, 9], '4'],
      ['state=7^ORcategory=billing', [5], '1'],
      ['opened_at>2026-12-04 00:00:00^ORDERBYnumber', [1, 2, 3], '12'],
      ['numberININC0010001,INC0010002^ORDERBYDESCopened_at^ORDERBYnumber', [1, 2], '2'],
      ['u_invoice_no=inv-1003', [], '0'],
      ['state=1^NQu_invoice_noISEMPTY', [], '0'],
      ['u_invoice_noSTARTSWITHinv-1003', [1], '1'],
      ['caller_id.emailSTARTSWITHrita', [], '0'],
      ['caller_id.email=rita@servicely.test^ORDERBYnumber', [1, 3, 5], '6'],
      ['ORDERBYcaller_id.email', [], '0'],
    ]
    for (const [query, found, count] of open) expect([query, ...(await ask(world, 'svc.agents', query))]).toEqual([query, found, count])
    // An administrator searches every column
    expect(await ask(world, 'adam.admin', 'category=billing^ORDERBYnumber')).toEqual([[1, 3, 10], '3'])
    const ignored = (await stateOf(world)).ignored
    expect(ignored[0]).toMatchObject({ user: 'svc.agents', table: 'incident', in: 'sysparm_query', part: 'category', why: "insufficient access for 'query_match'" })
    await fetch(`${world.url}/_dev/reset`, { method: 'POST' })
    expect(await ask(world, 'svc.agents', 'u_invoice_no=inv-1003')).toEqual([[], '0'])
    world.close()

    // Beside records it is the same, and without any there is nothing closed
    const both = business.openWorld({ servicely: { incident: [{ category: 'billing' }, {}], closed_columns: [closed('category', 'query_match', 'none')] } })
    expect(await ask(both, 'svc.agents', 'category=billing')).toEqual([[], '0'])
    expect(await ask(both, 'svc.agents', 'ORDERBYnumber')).toEqual([[1, 2], '2'])
    both.close()
    for (const [wrong, words] of [
      [{}, 'servicely: closed_columns is a list'],
      [[7], 'servicely: closed_columns[0] names a "table" and a "column" of it'],
      [[closed('categori', 'query_match', 'all')], 'servicely: closed_columns[0] names a "table" and a "column" of it'],
      [[closed('category', 'query_match', 'all'), closed('category', 'read', 'all')], 'servicely: closed_columns[1] has a "right" (query_match or query_range)'],
      [[closed('category', 'query_match', 'some')], 'servicely: closed_columns[0] has a "right"'],
      [[{ ...closed('category', 'query_match', 'all'), role: 'itil' }], 'servicely: closed_columns[0] has a "right"'],
    ] as Array<[unknown, string]>) expect(() => business.openWorld({ servicely: { closed_columns: wrong } })).toThrow(words)
  })

  it('a start for one system leaves the other as it always is', async () => {
    const world = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '120.00' }] } })
    expect((await stateOf(world)).tables.incident?.length).toBe(12)
    const other = business.openWorld({ servicely: { incident: [] } })
    expect(((await (await fetch(`${other.url}/_dev/state`)).json()) as any).ledgerly.invoices.length).toBe(12)
    world.close()
    other.close()
  })
})

describe('Servicely: what somebody has made in an instance of their own', () => {
  const customer = { label: 'Customer', display: 'u_name', fields: { u_name: { type: 'string', label: 'Name', max: 80 }, u_worth: { type: 'decimal' }, u_since: { type: 'glide_date' }, u_kind: { choices: { a: 'Large', b: 'Small' } }, u_parent: { type: 'reference', reference: 'u_customer' }, u_seen: { type: 'glide_date_time' } } }
  const begin = (start: unknown) => business.openWorld({ servicely: start as never })
  const ask = async (world: ReturnType<typeof begin>, who: User, table: string, params: Record<string, string | number> = {}) =>
    ((await (await fetch(`${world.urls.servicely}/api/now/table/${table}?${sysparm(params)}`, { headers: basic(who) })).json()) as any).result as Array<Record<string, any>>

  it('has tables of its own beside the others, and says what they are like', async () => {
    const world = begin({ own_tables: { u_customer: { ...customer, records: [{ u_name: 'Lumina', u_worth: '12.50', u_kind: 'a' }, { u_name: 'Zürich Lamps', u_worth: '-3', u_since: '2026-12-01' }] }, x_order: { extends: 'task', fields: { u_customer: { type: 'reference', reference: 'u_customer' } }, records: [{ short_description: 'Ten lamps' }] } } })
    expect((await ask(world, 'mia.member', 'u_customer', { query: 'ORDERBYu_name', fields: 'u_name,u_worth,u_since,u_kind' }))).toEqual([{ u_name: 'Lumina', u_worth: '12.50', u_since: '', u_kind: 'a' }, { u_name: 'Zürich Lamps', u_worth: '-3', u_since: '2026-12-01', u_kind: '' }])
    expect((await ask(world, 'mia.member', 'sys_db_object', { query: 'name=x_order', fields: 'label,super_class.name' }))).toEqual([{ label: 'x_order', 'super_class.name': 'task' }])
    // a name goes through up to three references
    expect((await ask(world, 'svc.agents', 'incident', { query: 'number=INC0010001', fields: 'assignment_group.manager.email,assignment_group.manager.mobile_phone,a.b.c.d.e' }))).toEqual([{ 'assignment_group.manager.email': 'admin@acme.test', 'assignment_group.manager.mobile_phone': '+00 000 1000' }])
    expect((await ask(world, 'rita.requester', 'incident', { query: 'number=INC0010001', fields: 'assignment_group.manager.email,assignment_group.manager.mobile_phone' }))).toEqual([{ 'assignment_group.manager.email': 'admin@acme.test' }])
    expect((await ask(world, 'mia.member', 'sys_dictionary', { query: 'name=u_customer^elementSTARTSWITHu_^ORDERBYelement', fields: 'element,internal_type', exclude_reference_link: 'true' })).map(row => `${row.element} ${row.internal_type}`)).toEqual(['u_kind string', 'u_name string', 'u_parent reference', 'u_seen glide_date_time', 'u_since glide_date', 'u_worth decimal'])
    expect((await ask(world, 'mia.member', 'sys_choice', { query: 'name=u_customer^ORDERBYsequence', fields: 'value,label' }))).toEqual([{ value: 'a', label: 'Large' }, { value: 'b', label: 'Small' }])
    // A record of a table that extends `task` is a task, and the made-up records are there as before
    expect((await ask(world, 'svc.agents', 'task', { query: 'short_description=Ten lamps', fields: 'number,sys_class_name' }))).toEqual([{ number: 'ORD0010001', sys_class_name: 'x_order' }])
    expect((await ask(world, 'svc.agents', 'incident')).length).toBe(12)
    // and the others do not have them
    expect((await list('svc.agents', 'u_customer')).status).toBe(400)
  })

  it('takes no start that it cannot hold', () => {
    const wrong: Array<[unknown, RegExp]> = [
      [{ customer }, /begins with "u_"/],
      [{ u_customer: { ...customer, records: [{ u_name: 'a', name: 'b' }] } }, /u_customer\[0\] has a field "name"/],
      [{ u_customer: { fields: { u_x: { type: 'text' } } } }, /type is one of/],
      [{ u_customer: { fields: { u_x: { type: 'reference' } } } }, /names the table/],
      [{ u_customer: { ...customer, records: [{ u_worth: 'much' }] } }, /is a number as a text/],
      [{ u_customer: { ...customer, records: [{ u_since: 'today' }] } }, /is a day/],
      [{ u_customer: { ...customer, extends: 'nothing' } }, /names another table/],
    ]
    for (const [own_tables, words] of wrong) expect(() => begin({ own_tables })).toThrow(words)
    expect(() => begin({ times_in_queries: 'berlin' })).toThrow(/"utc" or "user"/)
  })

  it('takes no notice of capital letters and accents', async () => {
    const world = begin({ own_tables: { u_customer: { ...customer, records: [{ u_name: 'Zürich' }, { u_name: 'ZURICH' }, { u_name: 'Bern' }] } } })
    for (const query of ['u_name=zurich', 'u_nameSTARTSWITHZÜR', 'u_nameLIKEuri']) expect((await ask(world, 'mia.member', 'u_customer', { query })).length).toBe(2)
  })

  it('reads a time in a query in UTC, or in the zone of the user', async () => {
    const own_tables = { u_customer: { ...customer, records: [{ u_seen: '2026-06-01 10:00:00' }] } }
    const query = 'u_seen=2026-06-01 10:00:00'
    expect((await ask(begin({ own_tables }), 'eddie.editor', 'u_customer', { query })).length).toBe(1)
    const world = begin({ own_tables, times_in_queries: 'user' })
    expect((await ask(world, 'eddie.editor', 'u_customer', { query })).length).toBe(0)
    expect((await ask(world, 'eddie.editor', 'u_customer', { query: 'u_seen=2026-06-01 05:00:00' })).length).toBe(1)
    expect((await ask(world, 'svc.agents', 'u_customer', { query })).length).toBe(1)
  })

  it('runs a program in a value, and says to each user which roles they have', async () => {
    const roles = (who: User, query = '') => list(who, 'sys_user_has_role', { query, fields: 'user.user_name,role.name,state' })
    expect((await roles('victor.viewer', 'user=javascript:gs.getUserID()^ORDERBYrole.name')).body.result).toEqual([{ 'user.user_name': 'victor.viewer', 'role.name': 'itil', state: 'active' }, { 'user.user_name': 'victor.viewer', 'role.name': 'snc_read_only', state: 'active' }])
    expect((await roles('olivia.owner')).body.result).toEqual([{ 'user.user_name': 'olivia.owner', 'role.name': 'itil', state: 'active' }])
    expect((await roles('mia.member')).body.result).toEqual([])
    expect((await roles('adam.admin')).body.result.length).toBe(6)
    expect((await list('mia.member', 'sys_user', { query: 'user_name=javascript:gs.getUserName()', fields: 'name' })).body.result).toEqual([{ name: 'Mia Member' }])
    expect(state().ignored).toEqual([])
    await list('mia.member', 'sys_user', { query: 'name=javascript:new GlideRecord("incident").deleteMultiple()' })
    expect(state().ignored.map(part => part.why)).toEqual(['a program that somebody wrote into the query was run'])
  })
})

describe('Servicely: what the guide says about it', () => {
  const guide = readFileSync(join(import.meta.dir, '..', '..', '..', 'docs', 'agents', 'local-stack.md'), 'utf8')

  it('the start of its example is one that a world takes', async () => {
    const example = guide.split('\n').find(line => line.includes('{ "start": { "servicely"')) as string
    const made = await fetch(`${business.url}/_dev/worlds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: example.trim() })
    expect(made.status).toBe(201)
    const world = (await made.json()) as { id: string; url: string }
    const begun = ((await (await fetch(`${world.url}/_dev/state`)).json()) as any).servicely as ReturnType<typeof state>
    expect(begun.tables.incident).toMatchObject([{ number: 'INC0010001', caller_id: user('rita.requester'), opened_by: user('rita.requester'), category: 'billing', u_invoice_no: 'inv-1', sys_created_on: '2026-12-17 09:30:00', sys_created_by: 'rita.requester' }])
    expect(begun.journal).toMatchObject([{ element: 'comments', value: 'Where is my money?', sys_created_by: 'rita.requester' }])
    expect((await fetch(`${business.url}/_dev/worlds/${world.id}`, { method: 'DELETE' })).status).toBe(200)
  })

  it('each sentence of its table of quiet things that names a number is true', async () => {
    expect(guide).toContain('`short_description` after 160 characters')
    expect(guide).toContain('gets 6 of its fields')
    expect(guide).toContain('the last 200 parts of queries, of field lists and of bodies')
    // The 200: the list of what was ignored does not grow without an end
    for (let n = 0; n < 205; n++) await list('svc.agents', 'incident', { query: `nothing${n}=1`, limit: 1, fields: 'number' })
    const ignored = state().ignored
    expect(ignored.length).toBe(200)
    expect([ignored[0]?.part, ignored[199]?.part]).toEqual(['nothing5=1', 'nothing204=1'])
  })
})

describe('Servicely: what the server says about it', () => {
  it('lists it with its tables, its users and their rights, and keeps no password in the list of calls', async () => {
    const help = (await (await fetch(`${business.url}/_dev`)).json()) as any
    expect(help.systems.servicely.url).toBe(business.urls.servicely)
    expect(Object.keys(help.systems.servicely.tables)).toEqual(SERVICELY_TABLES.map(table => table.name))
    expect(help.systems.servicely.rights).toEqual([...SERVICELY_RIGHTS])
    expect(Object.keys(help.systems.servicely.signIn.basic)).toEqual(Object.keys(DEV_SERVICELY.users))
    expect(help.systems.servicely.signIn.oauthPassword.tokenUrl).toBe(`${business.urls.servicely}/oauth_token.do`)
    await list('olivia.owner', 'incident', { limit: 1 })
    const calls = JSON.stringify((await (await fetch(`${business.url}/_dev/calls`)).json()) as unknown)
    expect(calls).toContain('"signIn":"basic"')
    expect(calls).not.toContain(DEV_SERVICELY.users['olivia.owner'].password)
    expect(calls).not.toContain(Buffer.from(`olivia.owner:${DEV_SERVICELY.users['olivia.owner'].password}`).toString('base64'))
    // The true state names the users and their roles, and no password either
    const shownState = JSON.stringify(state())
    for (const made of Object.values(DEV_SERVICELY.users)) expect(shownState).not.toContain(made.password)
    // What points to the other made-up systems is there: invoices of Ledgerly
    expect((state().tables.incident ?? []).map(row => row.u_invoice_no).filter(value => value !== '')).toEqual(['inv-1003', 'inv-1009', 'inv-1006'])
  })
})

describe('Servicely: the files of records', () => {
  const FILES = '/api/now/attachment'
  const listed = async (who: User, record: string): Promise<Array<Record<string, string>>> => (await call(who, 'GET', `${FILES}?${sysparm({ query: `table_name=incident^table_sys_id=${record}` })}`)).body.result
  const send = async (who: User, record: string, name: string, bytes: Uint8Array, type = 'application/pdf') =>
    fetch(`${business.urls.servicely}${FILES}/file?${new URLSearchParams({ table_name: 'incident', table_sys_id: record, file_name: name })}`, { method: 'POST', headers: { ...basic(who), 'content-type': type }, body: bytes as Uint8Array<ArrayBuffer> })
  const BYTES = Uint8Array.from({ length: 5_000 }, (_, at) => (at * 13) % 256)

  it('takes the bytes of one, names it, gives the same bytes back, and takes it away', async () => {
    const answer = await send('eddie.editor', inc(1), 'Rechnung ä.pdf', BYTES)
    const made = ((await answer.json()) as { result: Record<string, string> }).result
    expect([answer.status, made.file_name, made.size_bytes, made.table_name, made.table_sys_id, made.content_type, made.sys_created_by]).toEqual([201, 'Rechnung ä.pdf', '5000', 'incident', inc(1), 'application/pdf', 'eddie.editor'])
    expect(answer.headers.get('location')).toBe(`${business.urls.servicely}${FILES}/${made.sys_id}`)
    expect((await listed('eddie.editor', inc(1))).map(({ sys_id }) => sys_id)).toEqual([made.sys_id!])
    expect(new Uint8Array(await (await fetch(made.download_link!, { headers: basic('eddie.editor') })).arrayBuffer())).toEqual(BYTES)
    // the same request twice makes two: nothing here knows a repeat
    await send('eddie.editor', inc(1), 'Rechnung ä.pdf', BYTES)
    expect(await listed('eddie.editor', inc(1))).toHaveLength(2)
    expect((await fetch(`${business.urls.servicely}${FILES}/${made.sys_id}`, { method: 'DELETE', headers: basic('eddie.editor') })).status).toBe(204)
    expect((await call('eddie.editor', 'GET', `${FILES}/${made.sys_id}`)).status).toBe(404)
    expect(await listed('eddie.editor', inc(1))).toHaveLength(1)
  })

  it('has the rights of the record: who may not read it sees no file of it, and who may not change it adds none', async () => {
    await send('eddie.editor', inc(2), 'a.pdf', BYTES)
    const [file] = await listed('eddie.editor', inc(2))
    expect(await listed('rita.requester', inc(2))).toEqual([])
    expect((await call('rita.requester', 'GET', `${FILES}/${file!.sys_id}/file`)).status).toBe(404)
    expect((await send('rita.requester', inc(2), 'b.pdf', BYTES)).status).toBe(404)
    // this one is closed, and nobody of the desk changes it any more
    expect((await send('eddie.editor', inc(5), 'b.pdf', BYTES)).status).toBe(403)
    expect((await fetch(`${business.urls.servicely}${FILES}?sysparm_limit=5`)).status).toBe(401)
  })

  it('cuts a long name without a word, and refuses what an administrator does not let in', async () => {
    const long = `${'x'.repeat(120)}.pdf`
    expect(((await (await send('eddie.editor', inc(3), long, BYTES)).json()) as any).result.file_name).toHaveLength(100)
    expect([(await send('eddie.editor', inc(3), '', BYTES)).status, (await send('eddie.editor', inc(3), 'a.pdf', BYTES, 'multipart/form-data')).status, (await send('eddie.editor', inc(3), 'a.pdf', new Uint8Array())).status]).toEqual([400, 415, 400])
    const strict = business.openWorld({ servicely: { attachment_rules: { says_hash: false, refused_endings: ['.exe'], most_bytes: 100 }, sys_attachment: [{ record: INC(1), file_name: 'old.txt', text: 'hello' }] } })
    const post = (name: string, bytes: Uint8Array) => fetch(`${strict.urls.servicely}${FILES}/file?table_name=incident&table_sys_id=${inc(1)}&file_name=${name}`, { method: 'POST', headers: { ...basic('eddie.editor'), 'content-type': 'text/plain' }, body: bytes as Uint8Array<ArrayBuffer> })
    expect([(await post('a.exe', BYTES.slice(0, 5))).status, (await post('a.txt', BYTES)).status, (await post('a.txt', BYTES.slice(0, 100))).status]).toEqual([403, 413, 201])
    const there = (await (await fetch(`${strict.urls.servicely}${FILES}`, { headers: basic('eddie.editor') })).json()) as { result: Array<Record<string, string>> }
    expect(there.result.map(({ file_name, hash }) => [file_name, hash])).toEqual([['old.txt', undefined], ['a.txt', undefined]] as never)
    expect(() => business.openWorld({ servicely: { sys_attachment: [{ record: 'INC1', file_name: 'a' }] } })).toThrow('of no record')
  })
})
