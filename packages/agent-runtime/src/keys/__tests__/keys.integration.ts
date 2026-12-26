/**
 * A key of the settings over its life (RTM-8, #1643): what needs it, what a program says that starts without it, and how everything goes over to
 * another one while people and programs work on.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sameValueKey } from '../../content-checks/find.ts'
import { storedHiddenValues } from '../../content-checks/stored-hidden-values.ts'
import type { RunScope } from '../../contracts/index.ts'
import { finished, type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { type RuntimeKeys, wrapCaseKey } from '../../record/case-keys.ts'
import { deletePersonalData } from '../../record/deletion.ts'
import { RecordLists } from '../../record/lists.ts'
import { StoredRunRecord } from '../../record/run-record.ts'
import { marksOf, signersOf } from '../../record/signing.ts'
import { openSecret, sealSecret, type SealedPlace } from '../../secrets/stored.ts'
import {
  addAttempt, addSignIn, addStudioLink, askWorkers, getPersonAccess, getStudioLink, listKnownKeys, putConnection, putPerson, putPersonAccess, putSecret, type Store,
} from '../../store/index.ts'
import { checkKeys, type KeyInUse, keysInUse, type NotOpened, renewOnce } from '../index.ts'

const at = new Date('2027-01-04T09:00:00Z')
const FILL = { test: 7, next: 8, third: 9 }
const keysOf = (...names: Array<keyof typeof FILL>): RuntimeKeys => ({ current: names[0]!, keys: new Map(names.map((name) => [name, new Uint8Array(32).fill(FILL[name])])) })
const [OLD, BOTH, NEW] = [keysOf('test'), keysOf('next', 'test'), keysOf('next')]

let w: RecordWorld
let store: Store
beforeEach(async () => {
  w = await recordWorld({ connections: 8 })
  store = w.t.store
})
afterEach(() => w?.drop())

const inUse = async (keys: RuntimeKeys, lost: string[] = []): Promise<Array<[string | null, KeyInUse['place'], KeyInUse['needs']]>> => (await keysInUse({ store, keys, lost })).map(({ name, place, needs }) => [name, place, needs])
const check = (keys: RuntimeKeys, lost: string[] = []) => checkKeys({ store, keys, lost })
const known = async () => Object.fromEntries((await store.asAdministrator(listKnownKeys)).map(({ name, mark }) => [name, mark]))

/** What the sign-in keeps for a session is its own business: here, the name of the key, a zero byte and the text. */
const session = ({ current }: RuntimeKeys, text: string) => new Uint8Array(Buffer.from(`${current}\0${text}`))
const sessionAnew = (keys: RuntimeKeys) => (_id: string, sealed: Uint8Array) => {
  const [, text] = Buffer.from(sealed).toString().split('\0')
  return text === 'changed' ? null : session(keys, text!)
}
async function renew(keys: RuntimeKeys): Promise<{ renewed: number; notOpened: NotOpened[] }> {
  const notOpened: NotOpened[] = []
  return { renewed: await renewOnce({ store, keys, renewSession: sessionAnew(keys) }, { notOpened: (one) => void notOpened.push(one) }), notOpened }
}

const recordWith = (keys: RuntimeKeys) => new StoredRunRecord({ store, clock: w.clock, keys })
const write = (scope: RunScope, keys: RuntimeKeys, text: string) => recordWith(keys).append(finished(scope, text, text))
const textsOf = async ({ areaId, runId }: RunScope, keys: RuntimeKeys) => (await recordWith(keys).read({ areaId, runId, after: 0, limit: 100 })).map(({ event }) => (event as { output?: unknown }).output)
const hide = async (scope: RunScope, keys: RuntimeKeys, value = 'DE89 3704 0044 0532 0130 00') => (await storedHiddenValues({ store, keys }).signsFor(scope, [{ kind: 'iban', key: sameValueKey({ kind: 'iban', value }), value }]))[0]!
const sign = (keys: RuntimeKeys) => new RecordLists({ store, clock: w.clock, signer: signersOf(keys)[0] }).sign('finance')
const CALL: SealedPlace = ['worker_call', 'finance', 'call-1', 'input']

/** One of everything that a key encrypts. */
async function everything(keys: RuntimeKeys): Promise<RunScope> {
  const scope = await w.newRun()
  await write(scope, keys, 'Ada Example')
  await hide(scope, keys)
  await store.asAdministrator(async (tx) => {
    await putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 's-1', email: 'ada@example.test', name: 'Ada', at })
    await addSignIn(tx, { id: 'sign-in-1', personId: 'ada', tokenHash: 'a'.repeat(64), groups: [], refreshToken: session(keys, 'refresh'), at, endsAt: new Date(at.getTime() + 3_600_000) })
    const { ciphertext, keyId } = sealSecret(keys, ['studio', 'runtime-1'], 'the key for Studio')
    await addStudioLink(tx, { runtimeId: 'runtime-1', name: 'Agents', organization: 'Acme', publicKey: 'p'.repeat(43), privateKey: ciphertext, keyId, pairedBy: 'otto', pairedAt: at })
  })
  await store.inArea('finance', async (tx) => {
    await putSecret(tx, { name: 'desk-key', source: 'stored', ...sealSecret(keys, ['secret', 'finance', 'desk-key'], 'the password of the desk'), by: 'otto', at })
    await putSecret(tx, { name: 'file-key', source: 'file', reference: '/run/secrets/x', by: 'otto', at })
    await putConnection(tx, { name: 'desk', kind: 'mcp', settings: {}, secret: 'desk-key', by: 'otto', at })
    await putPersonAccess(tx, { connection: 'desk', personId: 'ada', sealed: sealSecret(keys, ['access', 'finance', 'desk', 'ada'], 'the tokens of Ada'), at })
    await askWorkers(tx, { id: 'call-1', runId: scope.runId, question: 'q', step: 's', connection: 'desk', name: 'computeTax', version: '1', kind: 'read', input: sealSecret(keys, CALL, 'the input'), outputSchema: null, endsWithRun: true, at }, null)
  })
  return scope
}
const ONE_OF_EACH = { case: 1, hidden_value: 1, secret: 1, account: 1, worker_call: 1, session: 1, studio: 1 }

/** What a program with these keys reads of all that. */
async function readAll(scope: RunScope, keys: RuntimeKeys): Promise<unknown[]> {
  const [link, access] = [await store.asAdministrator(getStudioLink), await store.inArea('finance', (tx) => getPersonAccess(tx, 'desk', 'ada'))]
  const [secret] = (await w.sql`select ciphertext, key_id as "keyId" from secrets where name = 'desk-key'`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [call] = (await w.sql`select input as ciphertext, input_key as "keyId" from worker_calls`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [{ token }] = (await w.sql`select refresh_token as token from sign_ins`) as [{ token: Uint8Array }]
  const iban = await hide(scope, keys)
  return [
    await textsOf(scope, keys), iban.replace(/ \w+\]$/, ']'), [...(await storedHiddenValues({ store, keys }).valuesOf(scope, [iban])).values()],
    openSecret(keys, ['secret', 'finance', 'desk-key'], secret), openSecret(keys, ['access', 'finance', 'desk', 'ada'], access!.sealed!), openSecret(keys, ['studio', 'runtime-1'], { ciphertext: link!.privateKey, keyId: link!.keyId }), openSecret(keys, CALL, call),
    Buffer.from(token).toString(),
  ]
}
const readWith = (key: string) => [['Ada Example'], '[iban 1]', ['DE89 3704 0044 0532 0130 00'], 'the password of the desk', 'the tokens of Ada', 'the key for Studio', 'the input', `${key}\0refresh`]

/** An action whose case was forgotten: its name was made with this key. */
async function forgottenAction(scope: RunScope, key: string): Promise<void> {
  await store.inArea(scope.areaId, (tx) => addAttempt(tx, { id: `attempt-${key}`, runId: scope.runId, caseId: scope.caseId, releaseDigest: 'x', requestKey: 'refund/1', action: 'book-refund', key: `forgotten:${key}:${'b'.repeat(64)}`, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at }))
}

describe('what needs a key', () => {
  test('all that is encrypted with it, the actions of forgotten cases and the lists that it signed, and whether the settings have it', async () => {
    const scope = await everything(OLD)
    await sign(OLD)
    await forgottenAction(scope, 'test')
    // a second area counts too, and what a newer key made
    await write(await w.newRun('sales'), OLD, 'Bo')
    await write(await w.newRun('sales'), BOTH, 'Cy')

    const all = { ...ONE_OF_EACH, case: 2, forgotten_action: 1, signed_list: 1 }
    expect(await inUse(BOTH)).toEqual([['next', 'first', { case: 1 }], ['test', 'behind', all]])
    expect(await inUse(NEW, ['test'])).toEqual([['next', 'first', { case: 1 }], ['test', 'lost', { ...all, signed_list: undefined as never }], [null, 'missing', { signed_list: 1 }]])
    // once a program had it, the list of keys knows whose signature it is
    expect(await check(BOTH)).toEqual([])
    expect(await inUse(NEW)).toEqual([['next', 'first', { case: 1 }], ['test', 'missing', all]])
    expect(await inUse(keysOf('third', 'next', 'test'))).toEqual([['third', 'first', {}], ['next', 'behind', { case: 1 }], ['test', 'behind', all]])
  })
})

describe('everything goes over to the first key', () => {
  test('after that the old one opens nothing and is not needed, and nothing is lost', async () => {
    const scope = await everything(OLD)
    expect(await renew(OLD)).toEqual({ renewed: 0, notOpened: [] })
    expect(await renew(BOTH)).toEqual({ renewed: 7, notOpened: [] })

    expect(await inUse(BOTH)).toEqual([['next', 'first', ONE_OF_EACH], ['test', 'behind', {}]])
    expect(await readAll(scope, NEW)).toEqual(readWith('next'))
    expect(await textsOf(scope, OLD).catch((err: Error) => err.message)).toContain('lack the key "next"')
    // a second time there is nothing left
    expect(await renew(BOTH)).toEqual({ renewed: 0, notOpened: [] })
    // who gave a secret, when, and which version it is, stays as it was
    expect(await w.sql`select version, changed_by from secrets where name = 'desk-key'`).toEqual([{ version: 1, changed_by: 'otto' }] as never)
  })

  test('from several old keys at once, and back again', async () => {
    const scope = await everything(OLD)
    const later = await w.newRun()
    await write(later, BOTH, 'Bo Other')
    expect((await renew(keysOf('third', 'next', 'test'))).renewed).toBe(8)
    expect([await textsOf(later, keysOf('third')), await readAll(scope, keysOf('third'))]).toEqual([['Bo Other'], readWith('third')])
    expect((await renew(keysOf('test', 'third'))).renewed).toBe(8)
    expect(await readAll(scope, OLD)).toEqual(readWith('test'))
  })

  test('each part of a call of a function has the key of its time', async () => {
    const scope = await everything(OLD)
    const [output, secrets] = [sealSecret(NEW, ['worker_call', 'finance', 'call-1', 'output'], 'the output'), sealSecret(OLD, ['worker_call', 'finance', 'call-1', 'secrets'], 'the secrets')]
    await w.sql`update worker_calls set output = ${output.ciphertext}, output_key = 'next', secrets = ${secrets.ciphertext}, secrets_key = 'test'`
    expect((await inUse(BOTH)).map(([name, , { worker_call: calls }]) => [name, calls])).toEqual([['next', 1], ['test', 1]])
    await renew(BOTH)
    const [call] = (await w.sql`select output, output_key as "outputKey", secrets, secrets_key as "secretsKey" from worker_calls`) as [{ output: Uint8Array; outputKey: string; secrets: Uint8Array; secretsKey: string }]
    expect(openSecret(NEW, ['worker_call', 'finance', 'call-1', 'output'], { ciphertext: call.output, keyId: call.outputKey })).toBe('the output')
    expect(openSecret(NEW, ['worker_call', 'finance', 'call-1', 'secrets'], { ciphertext: call.secrets, keyId: call.secretsKey })).toBe('the secrets')
    expect(await readAll(scope, NEW)).toEqual(readWith('next'))
  })

  test('in pages, and what does not open is named, stays as it is and holds up nothing', async () => {
    const scope = await everything(OLD)
    const ids = Array.from({ length: 1_203 }, (_, i) => `many-${String(i).padStart(4, '0')}`)
    await w.sql`insert into cases (area_id, id, package, workflow, key, run_id, created_at, key_until) select 'finance', id, 'refunds', 'refund', id, id, now(), now() from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) id`
    // of the case 700, somebody copied the bytes from another one
    const wrapped = (caseId: string) => Buffer.from(wrapCaseKey(OLD, { areaId: 'finance', caseId: caseId === 'many-0700' ? 'many-0001' : caseId }, new Uint8Array(32).fill(1))).toString('hex')
    await w.sql`update cases c set data_key = decode(n.key, 'hex') from jsonb_to_recordset(${JSON.stringify(ids.map((id) => ({ id, key: wrapped(id) })))}::text::jsonb) n (id text, key text) where c.id = n.id`
    await w.sql`update secrets set ciphertext = '\\x0102' where name = 'desk-key'`
    await w.sql`update sign_ins set refresh_token = ${Buffer.from('test\0changed')}`

    const { renewed, notOpened } = await renew(BOTH)
    expect(notOpened).toEqual([{ areaId: 'finance', use: 'case', id: 'many-0700' }, { areaId: 'finance', use: 'secret', id: 'desk-key' }, { areaId: null, use: 'session', id: 'sign-in-1' }])
    expect(renewed).toBe(1_202 + 5)
    expect(await inUse(BOTH)).toMatchObject([['next', 'first', { case: 1_203 }], ['test', 'behind', { case: 1, secret: 1, session: 1 }]])
    expect(await w.sql`select encode(ciphertext, 'hex') as bytes, key_id from secrets where name = 'desk-key'`).toEqual([{ bytes: '0102', key_id: 'test' }] as never)
    expect(await textsOf(scope, NEW)).toEqual(['Ada Example'])
  })

  test('what somebody holds is left for the next time, and nobody waits', async () => {
    const scope = await everything(OLD)
    const { promise: isHeld, resolve: hold } = Promise.withResolvers<void>()
    const { promise: over, resolve: letGo } = Promise.withResolvers<void>()
    // a program that renews the tokens of Ada at the sign-in service
    const holding = store.inArea('finance', async (tx) => {
      await getPersonAccess(tx, 'desk', 'ada', { hold: true })
      hold()
      await over
      await putPersonAccess(tx, { connection: 'desk', personId: 'ada', sealed: sealSecret(OLD, ['access', 'finance', 'desk', 'ada'], 'newer tokens of Ada'), at })
    })
    await isHeld
    expect((await renew(BOTH)).renewed).toBe(6)
    letGo()
    await holding
    expect((await inUse(BOTH))[1]).toEqual(['test', 'behind', { account: 1 }])
    expect((await renew(BOTH)).renewed).toBe(1)
    expect((await readAll(scope, NEW))[4]).toBe('newer tokens of Ada')
  })

  test('while programs with the old and the new settings write, a case is forgotten, and a second one does the same', async () => {
    const scopes = await Promise.all(Array.from({ length: 24 }, () => w.newRun()))
    await Promise.all(scopes.map((scope, i) => write(scope, OLD, `text ${i}`)))
    const [forgotten, ...others] = scopes
    await w.sql`update runs set state = 'done', ended_at = now() where id = ${forgotten!.runId}`
    let more = 0
    const writing = Promise.all(others.map(async (scope, i) => {
      for (let n = 0; n < 6; n++) {
        // a program with the old settings alone can lose the key of a case in the middle: the others go on
        await write(scope, BOTH, `more ${i} ${n}`).then(() => more++)
        if (n === 2) await write(await w.newRun(), OLD, 'of an older program')
      }
    }))
    const [one, other] = await Promise.all([renew(BOTH), renew(BOTH), deletePersonalData({ store, clock: w.clock, keys: BOTH }, 'finance', forgotten!.caseId, { actor: { kind: 'system' }, reason: 'Request 17' })])
    await writing
    const last = await renew(BOTH)

    expect([one, other, last].flatMap(({ notOpened }) => notOpened)).toEqual([])
    // each of them once: the 23 that were there, and those of the older program. The forgotten one may have gone over before it was forgotten
    expect([0, 1]).toContain(one.renewed + other.renewed + last.renewed - 23 - 23)
    expect(more).toBe(23 * 6)
    for (const [i, scope] of others.entries()) expect((await textsOf(scope, NEW)).sort()).toEqual([`text ${i + 1}`, ...Array.from({ length: 6 }, (_, n) => `more ${i} ${n}`)].sort())
    expect(await textsOf(forgotten!, NEW)).not.toContain('text 0')
    expect((await inUse(BOTH))[1]).toEqual(['test', 'behind', {}])
  }, 30_000)

  test('a value that a case hid twice, because an older program did not know the new key, keeps both signs', async () => {
    const scope = await w.newRun()
    const first = await hide(scope, BOTH)
    const second = await hide(scope, OLD)
    expect(second).not.toBe(first)
    expect(await renew(BOTH)).toEqual({ renewed: 1, notOpened: [] })
    expect([...(await storedHiddenValues({ store, keys: NEW }).valuesOf(scope, [first, second])).values()]).toEqual(['DE89 3704 0044 0532 0130 00', 'DE89 3704 0044 0532 0130 00'])
    expect(await hide(scope, NEW)).toBe(first)
  })
})

describe('a program looks at its keys when it starts', () => {
  test('without one that something needs it says which one and what needs it, and it notes nothing', async () => {
    await everything(OLD)
    expect([await check(OLD), await known()]).toEqual([[], { test: marksOf(OLD).get('test')! }])
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: ONE_OF_EACH }])
    expect(Object.keys(await known())).toEqual(['test'])
    expect(await check(BOTH)).toEqual([])
    await renew(BOTH)
    // now it can go, and nobody asks for it again
    expect([await check(NEW), Object.keys(await known())]).toEqual([[], ['next']])
  })

  test('one that signed lists, or with which actions were forgotten, is needed too', async () => {
    const scope = await w.newRun()
    await write(scope, OLD, 'Ada Example')
    await sign(OLD)
    await forgottenAction(scope, 'test')
    await check(BOTH)
    await renew(BOTH)
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: { forgotten_action: 1, signed_list: 1 } }])
    expect(await check(NEW, ['test'])).toEqual([])
    // it stays in the list, for the day on which somebody takes the word "lost" away
    expect(Object.keys(await known())).toEqual(['next', 'test'])
  })

  test('another key under the same name is refused, also in a database that has no list of keys yet', async () => {
    const other: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(1)]]) }
    await write(await w.newRun('sales'), OLD, 'Ada Example')
    expect(await check(other)).toEqual([{ kind: 'other', name: 'test' }])
    expect(await known()).toEqual({})
    expect(await check(OLD)).toEqual([])
    expect(await check(other)).toEqual([{ kind: 'other', name: 'test' }])
    expect(await check({ current: 'next', keys: new Map([...NEW.keys, ...other.keys]) })).toEqual([{ kind: 'other', name: 'test' }])
    expect(await known()).toEqual({ test: marksOf(OLD).get('test')! })
  })

  test('an empty database takes any key, and several programs may start at once', async () => {
    expect(await Promise.all([check(BOTH), check(BOTH), check(OLD)])).toEqual([[], [], []])
    expect(await known()).toEqual(Object.fromEntries(marksOf(BOTH)))
  })

  test('a database from before there was a list is asked what it needs', async () => {
    await write(await w.newRun(), OLD, 'Ada Example')
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: { case: 1 } }])
    expect(await check(NEW, ['test'])).toEqual([])
  })
})
