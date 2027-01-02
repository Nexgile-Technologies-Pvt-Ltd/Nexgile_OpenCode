/** A key of `encryptionKeys` is changed (RTM-8, #1643): what the program says at its start, and the commands `keys list` and `keys renew`, with the login of the program. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addSignIn, listKnownKeys, putPerson, putSecret, sha256 } from '@nexgile/agent-runtime/store'
import { openSecret, sealSecret } from '@nexgile/agent-runtime/secrets'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { main } from '../main.ts'
import { enginePart } from '../engine-part.ts'
import { keysPart } from '../keys-part.ts'
import type { Part } from '../parts.ts'
import type { PartsBase, Program } from '../program.ts'
import { SettingsError } from '../settings.ts'
import { refreshPlace } from '../sign-in/checks.ts'
import { open, seal } from '../sign-in/sealed.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const ADA = 'Ada Example'
const LINES = { first: '  - { id: key-1, key: { env: ENCRYPTION_KEY } }\n', second: '  - { id: key-2, key: { env: SECOND_KEY } }\n', changed: '  - { id: key-1, key: { env: SECOND_KEY } }\n', lost: '  - { id: key-1, lost: true }\n' }
type Line = keyof typeof LINES
const withKeys = (...lines: Line[]) => (text: string) => text.replace(/encryptionKeys:\n(  - .*\n)+/, `encryptionKeys:\n${lines.map((line) => LINES[line]).join('')}`)

let t: TestInstallation
let release: string
const said: string[] = []
beforeAll(async () => {
  t = await createInstallation()
  t.env.SECOND_KEY = Buffer.alloc(32, 9).toString('base64')
  const program = await start('first')
  release = await addTestRelease(program.runtime.store, 'finance')
  await everything(program)
  await program.stop()
})
afterAll(() => t.drop())

/** The parts that a change of the keys goes through: the engine says who works, and with which keys. */
const parts = (base: PartsBase): Part[] => [enginePart(base.engine, base.clock), keysPart(base)]
const start = (...lines: Line[]): Promise<Program> => t.start({ parts }, t.settings(withKeys(...lines)))
/** Another program of this installation, as the engine tells it. */
const another = async (keys: string | null) => {
  await t.owner`delete from agent_engine.workers where worker_id = 'agents-7'`
  if (keys !== null) await t.owner`insert into agent_engine.workers (worker_id, code_version, programs, keys) values ('agents-7', '0', '{}', string_to_array(${keys}, ','))`
}
const until = async (what: string, holds: () => Promise<boolean> | boolean) => {
  const end = performance.now() + 10_000
  while (!(await holds())) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}
const refusal = async (...lines: Line[]): Promise<string> => {
  const err = await start(...lines).then(() => null, (err: unknown) => err)
  expect(err).toBeInstanceOf(SettingsError)
  said.push(String(err))
  return String(err)
}
async function keys(what: string, ...lines: Line[]) {
  const [out, err] = [[] as string[], [] as string[]]
  writeFileSync(join(t.folder, 'runtime.yaml'), withKeys(...lines)(SOUND))
  const code = await main(['keys', what, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env)
  said.push(...out, ...err)
  return { code, out, err }
}

/** A case with personal data, a stored secret and a session, with the key that the program encrypts with. */
async function everything({ runtime: { store, record, settings } }: Program): Promise<void> {
  const runId = await addTestRun(store, 'finance', { releaseId: release })
  const [{ caseId }] = (await t.owner`select case_id as "caseId" from runs where id = ${runId}`) as [{ caseId: string }]
  await record.append({ scope: { areaId: 'finance', runId, caseId, releaseDigest: sha256('refunds 1.0.0') }, eventKey: 'step.finished:read', actor: { kind: 'agent', id: 'a' }, event: { type: 'step.finished', v: 1, step: 'read', result: 'done', output: ADA, problem: null, observationIds: [] } })
  const [at, id] = [new Date(), Bun.randomUUIDv7()]
  await store.inArea('finance', (tx) => putSecret(tx, { name: 'desk-key', source: 'stored', ...sealSecret(settings.encryptionKeys, ['secret', 'finance', 'desk-key'], 'the password of the desk'), by: 'otto', at }))
  await store.asAdministrator(async (tx) => {
    await putPerson(tx, { id: 'ada', issuer: 'https://sign-in.example.com', subject: 's-1', email: 'ada@example.test', name: 'Ada', at })
    await addSignIn(tx, { id, personId: 'ada', tokenHash: id.replaceAll('-', '').padEnd(64, '0'), groups: [], refreshToken: seal(settings.encryptionKeys, refreshPlace(id), 'the refresh token'), at, endsAt: new Date(at.getTime() + 3_600_000) })
  })
}

/** What each of them still says, read by a program with these keys. */
async function readAll({ runtime: { record, settings } }: Program) {
  const runs = (await t.owner`select id from runs order by created_at, id`) as Array<{ id: string }>
  const outputs = await Promise.all(runs.map(async ({ id }) => (await record.read({ areaId: 'finance', runId: id, after: 0, limit: 10 })).map(({ event }) => (event as { output?: unknown }).output)))
  const sessions = (await t.owner`select id, refresh_token as token from sign_ins order by started_at`) as Array<{ id: string; token: Uint8Array }>
  const [secret] = (await t.owner`select ciphertext, key_id as "keyId" from secrets`) as [{ ciphertext: Uint8Array; keyId: string }]
  return { outputs: outputs.flat(), secret: openSecret(settings.encryptionKeys, ['secret', 'finance', 'desk-key'], secret), sessions: sessions.map(({ id, token }) => open(settings.encryptionKeys, refreshPlace(id), token)) }
}

const NEEDS = '    1 case, 1 secret of a connection and 1 session of a person'

test('with one key: it says what the key encrypts, and there is nothing to do', async () => {
  expect(await keys('list', 'first')).toEqual({ code: 0, out: ['key-1: the first key. It encrypts what is new.', NEEDS], err: [] })
  expect(await keys('renew', 'first')).toEqual({ code: 0, out: ['Nothing was left to encrypt anew with the key "key-1".'], err: [] })
})

test('a program does not start without a key that something needs, and changes nothing', async () => {
  expect(await refusal('second')).toContain('encryptionKeys: lacks the key "key-1". 1 case, 1 secret of a connection and 1 session of a person need it. Put it back behind the others: there it does no harm, also when it has leaked. If nobody has it any more, write { id: key-1, lost: true }: then what it has encrypted can never be read again')
  expect(await keys('list', 'second')).toEqual({ code: 1, out: ['key-2: the first key. It encrypts what is new.', 'key-1: is not in the settings, and something needs it. No program starts like this.', NEEDS], err: [] })
  await (await start('first')).stop()
})

test('nor without one with which another program encrypts now, also when nothing needs it yet; and none begins beside one that it cannot read', async () => {
  const store = await start('first')
  await store.stop()
  await another('key-9')
  await t.owner`insert into encryption_keys (name, mark, in_use_since) values ('key-9', '0123456789abcdef', now())` // gitleaks:allow: a test value, not a secret (OPS-05)
  expect(await refusal('first')).toContain('encryptionKeys: lacks the key "key-9". Another program that works now encrypts with it. Put it in, also when only this program shall have other settings')
  await t.owner`delete from encryption_keys where name = 'key-9'`
  // it begins to encrypt between the look at the start and the moment in which the others can see this one
  const late = await t.start({ parts: (base) => [enginePart(base.engine, base.clock), { name: 'in between', start: async () => void (await t.owner`insert into encryption_keys (name, mark, in_use_since) values ('key-9', '0123456789abcdef', now())`), stop: async () => {} }, keysPart(base)] }, t.settings(withKeys('first'))).then(() => 'it started', String) // gitleaks:allow: a test value, not a secret (OPS-05)
  expect(late).toContain('lacks the key "key-9". Another program that works now encrypts with it.')
  await another(null)
  await (await start('first')).stop()
  expect(((await t.owner`select name from encryption_keys`) as Array<{ name: string }>).map(({ name }) => name)).toEqual(['key-1'])
})

test('nor with another key under the same name', async () => {
  expect(await refusal('changed')).toContain('encryptionKeys: has another key under the name "key-1" than before, and it does not open what that one has encrypted. Give the new key a name of its own, and put the old one back behind it')
  await (await start('first')).stop()
})

test('a new key goes in front, everything goes over to it while the program works, and then the old one goes', async () => {
  // as in a rollout: another program works with the settings from before
  await another('key-1')
  const program = await start('second', 'first')
  const { store, settings } = program.runtime
  expect(settings.encryptionKeys.current).toBe('key-1')
  expect(t.lines.filter(({ event }) => event === 'first_key_waits')).toEqual([expect.objectContaining({ level: 'info', key: 'key-2', encryptsNow: 'key-1', programsWithoutIt: 'agents-7' })])
  expect(await keys('renew', 'second', 'first')).toEqual({ code: 1, out: [], err: ['These programs work now and do not have the first key "key-2": agents-7. Put the same settings into every program, start them again, and give the command then.'] })
  expect((await keys('list', 'second', 'first')).out.filter((line) => !line.startsWith(' '))).toEqual(['key-2: the first key. It encrypts nothing yet, because not every program that works now has it. It begins by itself when they all have.', 'key-1: encrypts what is new until then.'])
  await another(null)
  await until('the new key encrypts', () => settings.encryptionKeys.current === 'key-2')
  expect(t.lines.filter(({ event, key }) => event === 'first_key_encrypts' && key === 'key-2')).toHaveLength(1)
  expect((await store.asAdministrator(listKnownKeys)).map(({ name, isInUse }) => [name, isInUse])).toEqual([['key-1', true], ['key-2', true]])

  await everything(program)
  // the secret has one row
  expect(await keys('list', 'second', 'first')).toEqual({
    code: 0, err: [],
    out: ['key-2: the first key. It encrypts what is new.', NEEDS, 'key-1: opens what is older. "keys renew" encrypts that anew with the first key.', '    1 case and 1 session of a person'],
  })
  const all = { outputs: [ADA, ADA], secret: 'the password of the desk', sessions: ['the refresh token', 'the refresh token'] }
  expect(await readAll(program)).toEqual(all)
  expect(await keys('renew', 'second', 'first')).toEqual({ code: 0, out: ['2 encrypted anew with the key "key-2".', 'key-1: nothing needs it any more. Take it out of the settings.'], err: [] })
  // the program that works meanwhile, and one that starts without the old key
  expect(await readAll(program)).toEqual(all)
  await program.stop()
  const next = await start('second')
  expect(await readAll(next)).toEqual(all)
  await next.stop()
})

test('a key that nobody has any more: the settings say so, the program starts and warns, and all that is not encrypted with it goes on', async () => {
  // what the old key still opens is nothing. So this one is lost now
  t.env.THIRD_KEY = Buffer.alloc(32, 11).toString('base64')
  const third = (lost: boolean) => (text: string) => text.replace(/encryptionKeys:\n(  - .*\n)+/, `encryptionKeys:\n  - { id: key-3, key: { env: THIRD_KEY } }\n${lost ? '  - { id: key-2, lost: true }\n' : ''}`)
  const without = await t.start({ parts }, t.settings(third(false))).then(() => 'it started', String)
  expect(without).toContain('lacks the key "key-2". 2 cases, 1 secret of a connection and 2 sessions of people need it.')
  const program = await t.start({ parts }, t.settings(third(true)))
  expect(t.lines.filter(({ event }) => event === 'keys_lost')).toEqual([expect.objectContaining({ level: 'warn', keys: 'key-2', why: 'what they have encrypted cannot be read' })])
  await everything(program)
  await program.stop()
  writeFileSync(join(t.folder, 'runtime.yaml'), third(true)(SOUND))
  const out: string[] = []
  expect(await main(['keys', 'list', '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => out.push(line) }, t.env)).toBe(0)
  expect(out).toEqual(['key-3: the first key. It encrypts what is new.', NEEDS, 'key-2: lost, as the settings say. What it has encrypted cannot be read.', '    2 cases and 2 sessions of people'])
})

test('no key is in what the programs and the commands said', () => {
  const all = `${said.join('\n')}\n${t.lines.map((line) => JSON.stringify(line)).join('\n')}`
  for (const name of ['ENCRYPTION_KEY', 'SECOND_KEY', 'THIRD_KEY']) {
    const bytes = Buffer.from(t.env[name]!, 'base64')
    for (const text of [t.env[name]!, bytes.toString('hex'), bytes.toString('base64url')]) expect(all).not.toContain(text)
  }
  expect(all).not.toContain('the password of the desk')
})
