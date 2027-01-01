/** The account of an area at the made-up Todoist (CNX-3), on a real PostgreSQL: agreed, used, renewed, ended, taken back. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_TODOIST } from '../../../../../../infra/dev/fake-apps.ts'
import { AreaAccess } from '../index.ts'
import { PersonAccess } from '../../person/index.ts'
import { deleteConnection, holdArea } from '../../../store/index.ts'
import { type AreaWorld, areaWorld, startOf } from './world.ts'

const MINUTE = 60_000
const LASTS = DEV_TODOIST.lasts * 1000
let w: AreaWorld
beforeAll(async () => void (w = await areaWorld()))
afterAll(() => w?.drop())
beforeEach(() => w.reset())

const tokenOf = async (via = w.access, refused: string | null = null) => (await via.accessOf('finance', 'to-dos', refused)).token
const standing = async (via = w.access) => (await via.list('finance')).find(({ connection }) => connection === 'to-dos')!
const rowOf = async () => (await w.sql`select state, ciphertext, key_id from area_access where connection = 'to-dos' and area_id = 'finance'`)[0] as { state: string; ciphertext: Uint8Array | null; key_id: string | null } | undefined

test('an administrator agrees once, and everything of the area works with that account, and nothing of another area', async () => {
  expect(await standing()).toEqual({ connection: 'to-dos', state: 'none', agreedBy: null, connectedAt: null, scope: null })
  expect(await w.tasks()).toBe('not_sent no_secret')
  expect(await w.agree('nora', { by: 'olivia' })).toBe('connected')
  expect(await w.tasks()).toEqual(startOf('nora'))
  expect(await w.make('Order the chairs')).toBe('done')
  expect(await w.tasks()).toContain('Order the chairs')
  expect(await standing()).toEqual({ connection: 'to-dos', state: 'ready', agreedBy: 'olivia', connectedAt: w.clock.now(), scope: 'data:delete,data:read_write' })
  expect(await w.events()).toEqual([['connection.account_connected', 'olivia', { connection: 'to-dos' }]])

  // it lies encrypted and bound to this area and this connection
  const row = (await rowOf())!
  expect(Buffer.from(row.ciphertext!).toString('latin1')).not.toContain('made-up-todoist')
  await w.put('notes')
  await w.put('to-dos', w.consent(), 'sales')
  expect([await w.tasks('to-dos', { area: 'sales' }), await w.tasks('notes')]).toEqual(['not_sent no_secret', 'not_sent no_secret'])
  await w.sql`insert into area_access select 'sales', connection, state, ciphertext, key_id, agreed_by, connected_at, changed_at from area_access where area_id = 'finance'`
  await w.sql`insert into area_access select area_id, 'notes', state, ciphertext, key_id, agreed_by, connected_at, changed_at from area_access where area_id = 'finance'`
  expect([await w.tasks('to-dos', { area: 'sales' }), await w.tasks('notes')]).toEqual(['not_sent sign_in_needed', 'not_sent sign_in_needed'])
  expect(await w.tasks()).toContain('Order the chairs')
})

test('two connections to one system are two accounts, and each keeps to its own', async () => {
  await w.put('notes')
  await w.agree('nora')
  await w.agree('mia', { connection: 'notes', by: 'adam' })
  expect(await w.make('For Nora')).toBe('done')
  expect([await w.tasks(), await w.tasks('notes')]).toEqual([[...startOf('nora'), 'For Nora'].sort(), startOf('mia')])
  expect((await w.access.list('finance')).map(({ connection, agreedBy }) => [connection, agreedBy]).sort()).toEqual([['notes', 'adam'], ['to-dos', 'olivia']])
  await w.access.takeBack('finance', 'notes', 'olivia')
  expect([await w.tasks('notes'), (await w.tasks()).includes('For Nora')]).toEqual(['not_sent no_secret', true])
})

test('the account of the area is not used in the name of a person, and that of a person not for the area', async () => {
  await w.agree('nora')
  expect(await w.tasks('to-dos', { forPerson: 'sam' })).toBe('not_sent bad_connection')
  const persons = new PersonAccess({ ...w.deps, questions: w.people.questions, linkTo: () => 'http://127.0.0.1/connect' })
  await w.put('notes', w.consent({ sign_in: { person: { client_id: DEV_TODOIST.clientId } } }))
  expect(await w.tasks('notes')).toBe('not_sent bad_connection')
  // each kind has its own list and its own way, also when somebody asks for the other one
  expect([(await w.access.list('finance')).map(({ connection }) => connection), (await persons.list('finance', 'sam')).map(({ connection }) => connection)]).toEqual([['to-dos'], ['notes']])
  const asks = { state: 's', challenge: 'c'.repeat(43) }
  expect([await w.access.begin('finance', 'notes', asks), await persons.begin('finance', 'to-dos', asks), await w.access.begin('finance', 'nothing', asks), await w.access.begin('sales', 'to-dos', asks)]).toEqual([null, null, null, null])
  expect((await w.access.complete('finance', 'notes', 'olivia', { code: 'c', verifier: 'v' })).kind).toBe('gone')
})

/** Starts `what` while somebody takes the connection away, and lets that end only when `what` waits for it. As a change of the settings does it: the area first, and then what it changes. */
async function whileGoing<T>(what: () => Promise<T>): Promise<T> {
  const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const going = w.inArea(async (tx) => {
    await holdArea(tx)
    reached.resolve()
    await goOn.promise
    return deleteConnection(tx, 'to-dos')
  })
  await reached.promise
  const answer = what()
  while ((await w.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
  goOn.resolve()
  expect(await going).toBe(true)
  return answer
}

test('the connection is taken away at the moment in which an account is connected to it, or taken back: nobody waits for the other one, and the answer says that it is gone', async () => {
  expect(await whileGoing(() => w.agree('nora'))).toBe('gone')
  expect([await rowOf(), await w.events()]).toEqual([undefined, []])

  await w.put('to-dos')
  expect(await w.agree('nora')).toBe('connected')
  expect(await whileGoing(() => w.access.takeBack('finance', 'to-dos', 'olivia'))).toBe(false)
  expect([await rowOf(), (await w.events()).map(([type]) => type)]).toEqual([undefined, ['connection.account_connected']])
}, 20_000)

describe('lent to the program that runs the tests of a draft', () => {
  test('it signs in there without a question to the service, and the account goes on here as if nothing had been', async () => {
    await expect(w.access.lend('finance', 'to-dos')).rejects.toMatchObject({ code: 'no_secret', message: expect.stringContaining('No account of the area is connected to "to-dos" yet') })
    await w.agree('nora')
    const row = await rowOf()
    const lent = await w.access.lend('finance', 'to-dos')
    expect(lent).toEqual({ access: await tokenOf(), refresh: null, seconds: null, scope: 'data:delete,data:read_write', others: {} })
    expect(await rowOf()).toEqual(row)
    // the other program has a database of its own: another area stands for it
    await w.put('to-dos', w.consent(), 'sales')
    w.asked.length = 0
    expect(await w.access.give('sales', 'to-dos', 'tests', lent)).toBe(true)
    expect(await w.tasks('to-dos', { area: 'sales' })).toEqual(startOf('nora'))
    expect((await w.access.list('sales')).map(({ connection, state, scope }) => [connection, state, scope])).toEqual([['to-dos', 'ready', lent.scope!]])
    // it ends there, and nobody there can renew it
    w.clock.forward(LASTS + MINUTE)
    expect(await w.tasks('to-dos', { area: 'sales' })).toBe('not_sent sign_in_needed')
    expect(w.asked).toEqual([])
    expect(await w.tasks()).toEqual(startOf('nora'))
    expect(w.asked).toEqual(['refresh_token'])
  })

  test('what has ended is renewed before it is lent, and what cannot be renewed is not lent', async () => {
    await w.agree('nora')
    const old = await tokenOf()
    w.clock.forward(LASTS + MINUTE)
    expect((await w.access.lend('finance', 'to-dos')).access).not.toBe(old)
    await w.access.takeBack('finance', 'to-dos', 'olivia')
    await expect(w.access.lend('finance', 'to-dos')).rejects.toMatchObject({ code: 'no_secret' })
  })

  test('with its token for another interface of the vendor, when the settings need one and the account may go there', async () => {
    const THERE = 'https://contoso.sharepoint.com/.default'
    let refused = false
    const asked: Array<string | null> = []
    const access = new AreaAccess({
      ...w.deps,
      async fetch(_, init) {
        const scope = new URLSearchParams(String(init?.body)).get('scope')
        asked.push(scope)
        return refused ? Response.json({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented' }, { status: 400 }) : Response.json({ access_token: `for-${scope!.split(' ').at(-1)}`, token_type: 'Bearer', expires_in: 3600, refresh_token: 'next' })
      },
    })
    const settings = (actions: string[]) => ({ app: 'microsoft-365', fields: { tenant: 'contoso.onmicrosoft.com', sharepoint: 'contoso' }, sign_in: { area: { client_id: 'ours' } }, actions })
    const own = { access: 'for Graph', refresh: 'first', seconds: 3600 }
    w.secrets.office = 'the word of our program there'
    await w.put('office', settings(['find-files']))
    await access.give('finance', 'office', 'olivia', own)
    expect([await access.lend('finance', 'office'), asked]).toMatchObject([{ access: 'for Graph', others: {} }, []])
    await w.put('office', settings(['find-files', 'read-who-may-open']))
    await access.give('finance', 'office', 'olivia', own)
    refused = true
    expect([await access.lend('finance', 'office'), asked]).toMatchObject([{ access: 'for Graph', others: {} }, [expect.stringContaining(THERE)]])
    refused = false
    const lent = await access.lend('finance', 'office')
    expect(Object.entries(lent.others!)).toEqual([[THERE, `for-${THERE}`]])
    expect([lent.access, lent.refresh]).toEqual(['for Graph', null])
    // and there it is used, without a question to the service
    await w.put('office', settings(['find-files', 'read-who-may-open']), 'sales')
    await access.give('sales', 'office', 'tests', lent)
    asked.length = 0
    expect([(await access.accessOf('sales', 'office', null, THERE)).token, asked]).toEqual([lent.others![THERE]!, []])
  })
})

describe('the way back from the page', () => {
  test('a wrong half of PKCE and a code that is too old give nothing, and the account of before stays', async () => {
    await w.agree('nora')
    const before = await rowOf()
    const { code } = await w.codeOf('mia')
    expect((await w.access.complete('finance', 'to-dos', 'olivia', { code, verifier: 'x'.repeat(43) })).kind).not.toBe('connected')
    const late = await w.codeOf('mia')
    w.clock.forward(2 * MINUTE)
    expect((await w.access.complete('finance', 'to-dos', 'olivia', late)).kind).not.toBe('connected')
    expect(await rowOf()).toEqual(before)
    expect(await w.tasks()).toEqual(startOf('nora'))
  })

  test('the same code twice: at the same moment both hear that it went well, and later the second one is refused', async () => {
    const came = await w.codeOf('nora')
    // somebody loads the page again while it is still coming
    const both = await Promise.all([1, 2].map(() => w.access.complete('finance', 'to-dos', 'olivia', came)))
    expect([both.map(({ kind }) => kind), w.asked]).toEqual([['connected', 'connected'], ['authorization_code']])
    expect(await w.tasks()).toEqual(startOf('nora'))

    const before = await rowOf()
    expect(await w.access.complete('finance', 'to-dos', 'olivia', came)).toMatchObject({ kind: expect.stringMatching(/^(ended|wrong)$/), message: expect.any(String) })
    expect(await rowOf()).toEqual(before)
    // the service ends what it gave for this code: somebody else may have it. Whoever agrees again repairs that
    expect(await w.tasks()).toBe('not_sent sign_in_needed')
    expect([await w.agree('nora'), await w.tasks()]).toEqual(['connected', startOf('nora')])
  })

  test('the service is away or refuses the program: nothing is kept, and it is known which of the two it was', async () => {
    for (const [answer, kind] of [
      [() => new Response('busy', { status: 503 }), 'down'],
      [() => Promise.reject(Object.assign(new Error('no connection'), { code: 'ECONNREFUSED' })), 'down'],
      [() => Response.json({ error: 'incorrect_application_credentials' }, { status: 400 }), 'wrong'],
      [() => Response.json({ error: 'invalid_grant' }, { status: 400 }), 'ended'],
      [() => new Response('<html>', { headers: { 'content-type': 'text/html' } }), 'wrong'],
    ] as const) {
      w.instead = answer
      expect(await w.agree('nora')).toBe(kind)
    }
    expect([await rowOf(), await w.events()]).toEqual([undefined, []])
    w.instead = null
    w.secrets['to-dos'] = 'another secret'
    expect(await w.agree('nora')).toBe('wrong')
    delete w.secrets['to-dos']
    expect(await w.agree('nora')).not.toBe('connected')
  })

  test('two administrators at the same time: one of the two accounts, whole, and never a mixture', async () => {
    const [first, second] = [await w.codeOf('nora'), await w.codeOf('mia')]
    const ends = await Promise.all([w.access.complete('finance', 'to-dos', 'olivia', first), new AreaAccess(w.deps).complete('finance', 'to-dos', 'adam', second)])
    expect(ends.map(({ kind }) => kind)).toEqual(['connected', 'connected'])
    const { agreedBy } = await standing()
    expect(await w.tasks()).toEqual(startOf(agreedBy === 'olivia' ? 'nora' : 'mia'))
  })

  test('another account in place of the first: the next call has it, also in a program that knew the old one', async () => {
    const other = new AreaAccess(w.deps)
    await w.agree('nora')
    expect(await w.tasks('to-dos', { via: other })).toEqual(startOf('nora'))
    await w.agree('mia', { by: 'adam' })
    expect(await w.tasks('to-dos', { via: other })).toEqual(startOf('mia'))
    expect(await standing()).toMatchObject({ state: 'ready', agreedBy: 'adam' })
  })
})

describe('a new secret of the client while the one before goes on', () => {
  const goesOn = (value: string = DEV_TODOIST.clientSecret) => {
    let uses = 0
    w.before['to-dos'] = { value, used: () => void uses++ }
    return () => uses
  }

  test('the service does not know the new one yet: an administrator agrees and the access is renewed, with one code and one renewal', async () => {
    w.secrets['to-dos'] = 'a secret of tomorrow'
    const uses = goesOn()
    expect([await w.agree('nora'), await w.tasks()]).toEqual(['connected', startOf('nora')])
    expect([w.asked, uses()]).toEqual([['authorization_code', 'authorization_code'], 1])
    w.clock.forward(LASTS - 60_000)
    expect(await w.tasks()).toEqual(startOf('nora'))
    // the one before is tried first again after some minutes only
    expect(w.asked.slice(2)).toEqual(['refresh_token', 'refresh_token'])
    expect((await rowOf())).toMatchObject({ state: 'ready' })
  })

  test('the service knows the new one, or none of the two', async () => {
    const uses = goesOn('a secret of last year')
    expect([await w.agree('nora'), uses(), w.asked]).toEqual(['connected', 0, ['authorization_code']])
    w.secrets['to-dos'] = 'a secret of tomorrow'
    expect([await w.agree('nora'), await w.tasks()]).toEqual(['wrong', startOf('nora')])
    // a code that is over is no matter of the client: the other secret does not help
    w.asked.length = 0
    w.instead = () => Response.json({ error: 'invalid_grant' }, { status: 400 })
    expect([await w.agree('nora'), w.asked]).toEqual(['ended', ['authorization_code']])
  })
})

describe('the access is renewed', () => {
  test('before it ends and after the system has refused it, once for all who wait', async () => {
    await w.agree('nora')
    const first = await tokenOf()
    w.clock.forward(LASTS - 62_000)
    expect(await tokenOf()).toBe(first)
    w.clock.forward(2_000)
    const all = new Set(await Promise.all(Array.from({ length: 10 }, () => tokenOf())))
    expect([all.size, all.has(first), w.asked]).toEqual([1, false, ['authorization_code', 'refresh_token']])
    // the system ends the token before its time: one more renewal, and the call goes out again
    await w.apps.do('todoist', 'expire_tokens')
    expect(await w.tasks()).toEqual(startOf('nora'))
    expect(w.asked).toHaveLength(3)
    expect((await standing()).state).toBe('ready')
  })

  test('four programs at the same moment, three times: no refresh token is used twice, although Todoist would end everything for that', async () => {
    const programs = Array.from({ length: 4 }, () => new AreaAccess(w.deps))
    await w.agree('nora')
    for (let round = 1; round <= 3; round++) {
      w.clock.forward(LASTS + MINUTE)
      expect(new Set(await Promise.all(programs.map((one) => tokenOf(one)))).size).toBe(1)
    }
    expect(w.asked).toEqual(['authorization_code', 'refresh_token', 'refresh_token', 'refresh_token'])
    w.clock.forward(LASTS + MINUTE)
    expect(await w.tasks()).toEqual(startOf('nora'))
  })

  test('a service that is away ends nothing: the old token is used to its end, and then the call can come again', async () => {
    await w.agree('nora')
    const first = await tokenOf()
    w.instead = () => new Response('busy', { status: 503 })
    w.clock.forward(LASTS - 30_000)
    expect(await tokenOf()).toBe(first)
    w.clock.forward(MINUTE)
    await expect(tokenOf()).rejects.toMatchObject({ kind: 'not_sent', code: 'sign_in_not_possible', mayPass: true })
    expect((await standing()).state).toBe('ready')
    w.instead = null
    expect(await w.tasks()).toEqual(startOf('nora'))
  })
})

describe('the access ends', () => {
  test('somebody takes it back at Todoist: the call fails with a word for an administrator, nobody asks again and again, and a new consent repairs it', async () => {
    await w.agree('nora')
    await w.apps.do('todoist', 'revoke', { person: 'nora' })
    expect(await w.tasks()).toBe('not_sent sign_in_needed')
    expect(await rowOf()).toMatchObject({ state: 'over', ciphertext: null, key_id: null })
    const { length } = w.asked
    expect([await w.tasks(), await w.make('Nothing')]).toEqual(['not_sent sign_in_needed', 'not_sent sign_in_needed'])
    expect(w.asked).toHaveLength(length)
    expect((await standing()).state).toBe('over')
    // there is nothing left that somebody could take back here
    expect(await w.access.takeBack('finance', 'to-dos', 'olivia')).toBe(false)
    expect(await w.agree('nora')).toBe('connected')
    expect(await w.tasks()).toEqual(startOf('nora'))
  })

  test('an administrator takes it back here: nothing leaves any more, and the tokens are gone', async () => {
    await w.agree('nora')
    expect(await w.access.takeBack('finance', 'to-dos', 'adam')).toBe(true)
    w.calls.length = 0
    expect([await w.tasks(), await w.make('Nothing'), w.calls]).toEqual(['not_sent no_secret', 'not_sent no_secret', []])
    expect(await rowOf()).toMatchObject({ state: 'taken_back', ciphertext: null, key_id: null })
    expect((await w.events()).map(([type, by]) => [type, by])).toEqual([['connection.account_connected', 'olivia'], ['connection.account_taken_back', 'adam']])
    expect(await w.access.takeBack('finance', 'to-dos', 'adam')).toBe(false)
    expect(await w.access.takeBack('sales', 'to-dos', 'adam')).toBe(false)
  })

  test('taken back while it is renewed: the new tokens do not come after it', async () => {
    await w.agree('nora')
    const { promise: isAsked, resolve: asked } = Promise.withResolvers<void>()
    const { promise: mayAnswer, resolve: answer } = Promise.withResolvers<void>()
    w.instead = async () => {
      asked()
      await mayAnswer
      return Response.json({ access_token: 'made-up-late', refresh_token: 'made-up-late-refresh', token_type: 'Bearer', expires_in: 3600 })
    }
    w.clock.forward(LASTS + MINUTE)
    const renewing = tokenOf().catch((error: Error) => error)
    await isAsked
    const taking = w.access.takeBack('finance', 'to-dos', 'olivia')
    answer()
    expect([await taking, await renewing]).toEqual([true, 'made-up-late'])
    expect(await rowOf()).toMatchObject({ state: 'taken_back', ciphertext: null })
    await expect(tokenOf()).rejects.toMatchObject({ code: 'no_secret' })
  })

  test('the settings name another address or another program: nothing goes there with what somebody agreed to before', async () => {
    await w.agree('nora')
    const other = await w.apps.openWorld()
    try {
      await w.put('to-dos', w.consent({ made_up: other.url }))
      expect([(await standing()).state, await w.tasks()]).toEqual(['over', 'not_sent sign_in_needed'])
      await w.put('to-dos', w.consent({ sign_in: { area: { client_id: 'another-program' } } }))
      expect((await standing()).state).toBe('over')
      // the first one again: nobody has to do anything
      await w.put('to-dos')
      expect([(await standing()).state, await w.tasks()]).toEqual(['ready', startOf('nora')])
    } finally {
      other.close()
    }
  })

  test('the connection goes from the settings and comes back: the account does not', async () => {
    await w.agree('nora')
    await w.sql`delete from connections where name = 'to-dos'`
    expect(await w.access.list('finance')).toEqual([])
    await w.put('to-dos')
    expect((await standing()).state).toBe('none')
  })

  test('a program that does not have the key says so for the moment, and ends nothing', async () => {
    await w.agree('nora')
    const without = new AreaAccess({ ...w.deps, keys: { current: 'k2', keys: new Map([['k2', new Uint8Array(32).fill(2)]]) } })
    await expect(tokenOf(without)).rejects.toThrow()
    expect((await standing(without)).state).toBe('ready')
    expect((await rowOf())!.state).toBe('ready')
    expect(await w.tasks()).toEqual(startOf('nora'))
  })
})

describe('what the account may do', () => {
  test('only what the settings allow is asked for, and a right for more is missing without a call', async () => {
    await w.put('to-dos', w.consent({ actions: ['find-tasks'] }))
    const url = new URL((await w.access.begin('finance', 'to-dos', { state: 's', challenge: 'c'.repeat(43) }))!)
    expect(url.searchParams.get('scope')).toBe('data:read')
    await w.agree('nora')
    expect((await standing()).scope).toBe('data:read')
    expect(await w.tasks()).toEqual(startOf('nora'))
    // the area allows more by now, and nobody has agreed to that yet. What the account may do still works
    await w.put('to-dos')
    w.calls.length = 0
    expect([await w.make('Not yet'), w.calls]).toEqual(['not_sent right_missing', []])
    expect([await w.tasks(), (await standing()).state]).toEqual([startOf('nora'), 'ready'])
    // a renewal does not bring more than somebody agreed to
    w.clock.forward(LASTS + MINUTE)
    expect(await w.make('Not yet')).toBe('not_sent right_missing')
    expect(await w.agree('nora')).toBe('connected')
    expect(await w.make('Now')).toBe('done')
  })

  test('a renewal that gives less than before counts as that', async () => {
    await w.agree('nora')
    w.instead = async () => Response.json({ access_token: DEV_TODOIST.personalToken('nora'), refresh_token: 'made-up-next', token_type: 'Bearer', expires_in: 3600, scope: 'data:read' })
    w.clock.forward(LASTS + MINUTE)
    expect(await w.make('No right any more')).toBe('not_sent right_missing')
    expect((await standing()).scope).toBe('data:read')
    expect(await w.tasks()).toEqual(startOf('nora'))
  })
})
