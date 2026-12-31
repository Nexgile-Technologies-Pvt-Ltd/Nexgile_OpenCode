/**
 * A release that Studio sends to a trial (HST-2), on a real PostgreSQL (TEST_DATABASE_URL), with a made-up Studio and the made-up systems that the machine of a trial has: it is installed
 * and active with everything that it needs, and nobody has set anything up.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { filesOfReady, READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import { verifyRelease } from '@nexgile/agent-spec/release'
import { examplesOf, TRIAL_APPS, trialOf } from '@nexgile/agent-spec/trial'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { testKey, type TestKey, testRelease, type TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import { sha256 } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { startSystems, type TrialSystems } from '../../../../../infra/dev/trial-systems.ts'
import type { Log } from '../../log.ts'
import { dropDatabase } from '../database.ts'
import { DOOR_KEY_HEADER, PERSON_HEADER } from '../gate.ts'
import { type Machine, readMachine, startMachine, type SystemsBeside } from '../machine.ts'
import type { SendAnswer } from '../releases.ts'

const ADDRESS = 'http://abc.trials.localhost:4100'
const [door, models] = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')]
const adminUrl = process.env.TEST_DATABASE_URL!
const name = `trial_test_${randomBytes(6).toString('hex')}`
const studio = new MadeUpStudio(systemClock)
let [server, systems, folder, key]: [ReturnType<MadeUpStudio['serve']>, TrialSystems, string, TestKey] = [] as never
let lines: Array<Record<string, unknown>> = []
const say = (level: string) => (event: string, more?: object) => void lines.push({ level, event, ...more })
const log = { info: say('info'), warn: say('warn'), error: say('error') } as Log
let machine: Machine
/** This test breaks something on purpose. */
let isBroken = false

/** `code`: only the first machine of a trial gets one. */
async function start(beside: SystemsBeside = systems): Promise<Machine> {
  const code = studio.keys.size === 0 ? 'ABCD-EFGH-JKMN-PQRS' : null
  if (code) studio.codes.set(code, 'Acme GmbH')
  const secret = join(folder, 'given.json')
  await writeFile(secret, JSON.stringify({ door, models, code }))
  const env = {
    NEXGILE_RUNNER_CREDENTIAL_FILE: secret, NEXGILE_TRIAL_ADDRESS: ADDRESS, NEXGILE_TRIAL_STUDIO: server.url, NEXGILE_TRIAL_MODELS: 'main=claude-sonnet-5-6:2:10', NEXGILE_TRIAL_FOLDER: join(folder, 'trial'),
    NEXGILE_TRIAL_DATABASE_URL: adminUrl, NEXGILE_TRIAL_DATABASE_NAME: name, NEXGILE_RPC_PORT: '0',
  }
  machine = await startMachine(await readMachine(env, beside), log)
  await machine.ready
  return machine
}
beforeAll(async () => {
  ;[server, systems, folder, key] = [studio.serve(), await startSystems(), await mkdtemp(join(tmpdir(), 'nexgile-trial-releases-')), await testKey('Acme, all releases')]
  await start()
}, 60_000)
beforeEach(() => {
  lines = []
})
afterEach(() => {
  // also of the record: every hour, and at each start, the Runtime checks it
  if (!isBroken) expect(lines.filter(({ level }) => level === 'error')).toEqual([])
  isBroken = false
})
afterAll(async () => {
  await machine?.stop()
  await systems?.stop()
  await server?.stop()
  await dropDatabase(adminUrl, name)
  await rm(folder, { recursive: true, force: true })
})

/** Studio has signed it, and tells the trial of it. */
async function publish(options: TestReleaseOptions, by = key, state: 'published' | 'taken_back' = 'published'): Promise<string> {
  const file = await testRelease(by, { report: null, ...options })
  const read = await verifyRelease(file, { keys: [by.trust], test_report: 'optional' })
  if (!read.ok) throw new Error(read.message)
  const { name: pkg, version, digest } = read.statement
  studio.files.set(digest, file)
  studio.publish([...studio.releases.releases.filter((one) => one.digest !== digest), { package: pkg, version, digest, file: { digest: sha256(file), bytes: file.length }, state }])
  return digest
}
const go = (path: string, init: RequestInit = {}, more: Record<string, string> = {}) => fetch(`http://127.0.0.1:${machine.port}${path}`, { redirect: 'manual', ...init, headers: { [DOOR_KEY_HEADER]: door, ...more } })
const send = async (digest: string, keys = [key], by = 'Zoë Zürich'): Promise<SendAnswer> => {
  const answer = await go('/.nexgile/releases', { method: 'POST', body: JSON.stringify({ digest, by, keys: keys.map(({ trust }) => ({ name: trust.name, publicKey: trust.public_key })) }) })
  expect(answer.status).toBe(200)
  return (await answer.json()) as SendAnswer
}
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((one) => one.split(';')[0]!).filter((one) => !one.endsWith('=')).join('; ')
/** What somebody reads who opened the trial from Studio. */
async function reader(leads = false): Promise<(path: string, init?: RequestInit) => Promise<any>> {
  const who = { [PERSON_HEADER]: Buffer.from(JSON.stringify({ id: leads ? 'person-2' : 'person-1', name: 'Zoë Zürich', leads })).toString('base64url') }
  const pathOf = (res: Response) => res.headers.get('location')!.replace(ADDRESS, '')
  const begun = await go('/sign-in?to=%2F', {}, who)
  const cookie = cookiesOf(begun)
  const back = await go(pathOf(await go(pathOf(begun), {}, { ...who, cookie })), {}, { ...who, cookie })
  const signedIn = { ...who, cookie: cookiesOf(back) }
  return async (path, init) => (await go(`/api/v1/areas/trial${path}`, init, { ...signedIn, ...(init && { origin: ADDRESS, 'content-type': 'application/octet-stream' }) })).json()
}
const started = () => lines.filter(({ event }) => event === 'trial_changed').length
/** Of one package, and which is active. */
const versions = async (pkg: string): Promise<Array<[string, boolean]>> => (await (await reader())('/releases')).releases.filter((one: any) => one.package === pkg).map((one: any) => [one.version, one.isActive])

describe('every ready project', () => {
  // An agent at a shell needs a sealed box, which a trial does not have
  const NEEDS_A_BOX: readonly string[] = ['repair-mistake']
  test.each(NEEDS_A_BOX)('%s cannot be here, and Studio hears why', async (id) => {
    expect(await send(await publish({ files: await filesOfReady(id as (typeof READY_IDS)[number]) }))).toMatchObject({ ok: false, why: 'cannot', obstacles: ['code'] })
  }, 30_000)

  test.each(READY_IDS.filter((id) => !NEEDS_A_BOX.includes(id)))('%s is installed and active, and each of its made-up systems answers', async (id) => {
    const digest = await publish({ files: await filesOfReady(id) })
    const answer = await send(digest)
    expect(answer).toMatchObject({ ok: true })
    if (!answer.ok) return
    expect(answer.systems.filter(({ ok }) => !ok)).toEqual([])
    const read = await reader()
    const release = await read(`/releases/${answer.release}`)
    expect(release).toMatchObject({ digest, isActive: true })
    // whoever opens the trial finds something to start, or somebody to talk with, and may do so
    const [{ starts }, { agents }] = [await read('/starts'), await read('/chat-agents')]
    expect([...starts.map((one: any) => one.id.split('.')[0]), ...agents.map((one: any) => one.package)]).toContain(release.package)
  }, 30_000)
})

describe('one release', () => {
  test('its made-up systems begin with the rows that its examples need', async () => {
    const files = await filesOfReady('maker-reviewer')
    const opened = readPackage(files)
    if (!opened.ok) throw new Error('maker-reviewer')
    const { start } = examplesOf(opened.package.model)
    expect(Object.keys(start)).not.toEqual([])
    expect(await send(await publish({ files }))).toMatchObject({ ok: true })
    const [last] = JSON.parse(await readFile(join(folder, 'trial', 'sent.json'), 'utf8')).packages
    expect(Object.fromEntries(last.systems.map((one: any) => [one.name, one.begins]))).toEqual(start)
  }, 30_000)

  test('sent twice, also at the same moment: it is there once, and the Runtime does not start again for it', async () => {
    const digest = await publish({ files: await filesOfReady('leave-request'), version: '1.1.0' })
    const [first, second] = await Promise.all([send(digest), send(digest)])
    expect(first).toMatchObject({ ok: true })
    expect(second).toEqual(first)
    // leave-request was sent before, and the newer version needs nothing else
    expect(started()).toBe(0)
    expect((await versions('leave-request')).filter(([version]) => version === '1.1.0')).toEqual([['1.1.0', true]])
  }, 30_000)

  test('a newer version takes the place of the active one, and an older one can come back', async () => {
    const [older, newer] = [await publish({ files: await filesOfReady('leave-request'), version: '2.0.0' }), await publish({ files: await filesOfReady('leave-request'), version: '2.1.0' })]
    const active = async () => (await versions('leave-request')).filter(([, isActive]) => isActive).map(([version]) => version)
    await send(older)
    expect(await active()).toEqual(['2.0.0'])
    await send(newer)
    expect(await active()).toEqual(['2.1.0'])
    await send(older)
    expect(await active()).toEqual(['2.0.0'])
  }, 30_000)

  test('the record says who pressed and what did it, and the key of that is over', async () => {
    const answer = await send(await publish({ files: await filesOfReady('offer'), version: '1.2.0' }), [key], 'Olivia Owner')
    if (!answer.ok) throw new Error(answer.message)
    const url = new URL(adminUrl)
    url.pathname = `/${name}`
    const db = new SQL(url.href, { max: 1 })
    try {
      const events = await db`select type, actor_kind, details::text as details from area_events order by number desc limit 4`
      expect(events.map(({ type }: any) => type)).toEqual(['key.revoked', 'release.activated', 'release.installed', 'key.created'])
      expect(events[1].details).toContain('Olivia Owner pressed “Try it hosted” in Studio.')
      expect(events[3].details).toContain('Nexgile Studio')
      const [{ open }] = await db`select count(*)::int as open from access_keys where revoked_at is null`
      expect(open).toBe(0)
    } finally {
      await db.close()
    }
  }, 30_000)

  test('each ready connection that a trial has made up answers, with the sign-in that it has over there', async () => {
    const files = new Map(await filesOfReady('leave-request'))
    files.set('connections.yaml', new TextEncoder().encode(JSON.stringify({ connections: Object.fromEntries(TRIAL_APPS.map((app) => [app, { title: app, kind: 'app', app, access: 'itself' }])) })))
    const answer = await send(await publish({ files, version: '2.9.0' }))
    expect(answer).toMatchObject({ ok: true })
    if (answer.ok) expect(answer.systems.map(({ name, ok }) => [name, ok]).sort()).toEqual(TRIAL_APPS.map((app) => [app, true]))
  }, 60_000)

  test('a system that is not made up is left out, and the release is active without it', async () => {
    const files = new Map(await filesOfReady('leave-request'))
    files.set('connections.yaml', new TextEncoder().encode('connections:\n  erp: { title: The orders, kind: http, access: itself }\n'))
    const answer = await send(await publish({ files, version: '3.0.0' }))
    expect(answer).toMatchObject({ ok: true, systems: [] })
  }, 30_000)

  test('what no trial can have is refused before anything changes', async () => {
    const files = new Map(await filesOfReady('leave-request'))
    files.set('connections.yaml', new TextEncoder().encode('connections:\n  rules: { title: The rules, kind: knowledge, base: rules, access: itself }\n'))
    expect(await send(await publish({ files, version: '4.0.0' }))).toMatchObject({ ok: false, why: 'cannot', obstacles: ['knowledge_base'] })
    expect(started()).toBe(0)
    expect(await versions('leave-request')).not.toContainEqual(['4.0.0', expect.anything()])
  }, 30_000)
})

describe('nothing goes around the rules of a Runtime', () => {
  test('a signature of somebody whom the organisation does not trust is refused, and the trial works on', async () => {
    const stranger = await testKey('Stranger')
    const answer = await send(await publish({ files: await filesOfReady('leave-request'), version: '5.0.0' }, stranger))
    expect(answer).toMatchObject({ ok: false, why: 'refused' })
    expect((await versions('leave-request')).map(([version]) => version)).not.toContain('5.0.0')
    expect(await (await go('/.nexgile/state')).json()).toMatchObject({ answers: true })
  }, 30_000)

  test('one that was taken back, and one that Studio cannot give, are not installed', async () => {
    expect(await send(await publish({ files: await filesOfReady('leave-request'), version: '5.1.0' }, key, 'taken_back'))).toMatchObject({ ok: false, why: 'taken_back' })
    const digest = await publish({ files: await filesOfReady('leave-request'), version: '5.2.0' })
    const file = studio.files.get(digest)!
    studio.files.delete(digest)
    expect(await send(digest)).toMatchObject({ ok: false, why: 'away' })
    // and whoever tries again goes on
    studio.files.set(digest, file)
    expect(await send(digest)).toMatchObject({ ok: true })
  }, 60_000)

  test('one that Studio does not tell of is not there', async () => {
    expect(await send('f'.repeat(64))).toMatchObject({ ok: false, why: 'not_there' })
  }, 40_000)
})

describe('a knowledge base', () => {
  const changed = async (more: Record<string, (text: string) => string>) => {
    const files = new Map(await filesOfReady('help-desk'))
    for (const [path, change] of Object.entries(more)) files.set(path, new TextEncoder().encode(change(new TextDecoder().decode(files.get(path)))))
    return files
  }
  const answering = async (read: (path: string) => Promise<any>) => {
    const { bases } = await read('/knowledge-bases')
    const { version, documents } = await read('/knowledge-bases/help-desk/documents')
    return { state: bases.map((one: any) => [one.id, one.title, one.state]), version, documents: documents.map((one: any) => one.name).sort() }
  }

  test('is made from the documents of the release, a later release brings its own, and what somebody has changed there stays', async () => {
    const read = await reader()
    const first = await send(await publish({ files: await changed({}), version: '2.0.0' }))
    expect(first).toMatchObject({ ok: true, systems: [{ name: 'guides', ok: true, ownData: false }, { name: 'desk', ok: true, ownData: false }] })
    const before = await answering(read)
    expect(before).toMatchObject({ state: [['help-desk', 'The guides of the help desk', 'ready']], documents: ['laptops', 'network', 'printers'] })
    // the ticket of the first talk is in the made-up service desk
    const [last] = JSON.parse(await readFile(join(folder, 'trial', 'sent.json'), 'utf8')).packages
    expect(last.systems).toEqual([{ name: 'desk', system: 'servicenow', begins: { incident: [expect.objectContaining({ number: 'INC0020001' })] } }])

    expect(await send(await publish({ files: await changed({ 'connections.yaml': (text) => text.replace('[laptops, network, printers]', '[laptops, printers]') }), version: '2.1.0' }))).toMatchObject({ ok: true })
    const second = await answering(read)
    expect(second).toMatchObject({ documents: ['laptops', 'printers'], version: before.version + 1 })

    // everybody who opens the trial may bring a document
    const text = '# Screens\n\nA second screen comes from the store on floor 2.'
    const brought = await read(`/knowledge-bases/help-desk/documents?name=screens&file=screens.md&wait=20&size=${text.length}`, { method: 'PUT', body: text })
    expect(brought).toMatchObject({ put: 1, unreadable: 0 })
    expect(await send(await publish({ files: await changed({}), version: '2.1.1' }))).toMatchObject({ ok: true })
    const latest = (await read('/knowledge-bases/help-desk/versions')).versions[0].number
    expect(latest).toBe(second.version + 1)
    expect((await read(`/knowledge-bases/help-desk/documents?version=${latest}`)).documents.map((one: any) => one.name).sort()).toEqual(['laptops', 'printers', 'screens'])
  }, 60_000)

  test('that nothing of the package can stand in for is an obstacle, and nothing is made', async () => {
    const answer = await send(await publish({ files: await changed({ 'connections.yaml': (text) => text.replace(/^ +test_documents: .*\n/m, '').replace('base: help-desk', 'base: other-guides') }), version: '2.2.0' }))
    expect(answer).toMatchObject({ ok: false, why: 'cannot', obstacles: ['knowledge_base'] })
    expect((await answering(await reader())).state.map(([id]: string[]) => id)).toEqual(['help-desk'])
  }, 30_000)
})

test('the next machine of the trial has everything again, and what a failed change had left behind harms nothing', async () => {
  const before = await versions('it-tickets')
  expect(before).toEqual([['1.0.0', true]])
  // a system that does not start: the release is not there, and the Runtime goes on with what it had
  let fails = false
  isBroken = true
  await machine.stop()
  await start({ connect: async (wanted) => (fails && wanted.some(({ name }) => name === 'crm') ? Promise.reject(new Error('no such system')) : systems.connect(wanted)) })
  expect(await versions('it-tickets')).toEqual(before)
  fails = true
  const files = new Map(await filesOfReady('leave-request'))
  files.set('connections.yaml', new TextEncoder().encode('connections:\n  crm: { title: Customers, kind: app, app: hubspot, access: itself }\n'))
  const digest = await publish({ files, version: '6.0.0' })
  expect(await send(digest)).toMatchObject({ ok: false, why: 'failed' })
  expect(lines.filter(({ level }) => level === 'error').map(({ event }) => event)).toEqual(['trial_not_changed', 'trial_not_sent'])
  expect(await versions('it-tickets')).toEqual(before)
  expect(JSON.parse(await readFile(join(folder, 'trial', 'sent.json'), 'utf8')).packages.flatMap((one: any) => one.systems.map(({ name: of }: any) => of))).not.toContain('crm')
  fails = false
  expect(await send(digest)).toMatchObject({ ok: true, systems: [{ name: 'crm', ok: true }] })
}, 60_000)

describe('every example of the format', () => {
  // people write such projects themselves: none of them was made for a trial
  const at = (...parts: string[]) => join(import.meta.dir, '../../../../../packages', ...parts)
  const folders = [at('agent-spec/fixtures/v1'), at('agent-runtime/examples')].flatMap((root) => readdirSync(root).map((folder) => join(root, folder))).filter((folder) => existsSync(join(folder, 'agent-package.yaml')))
  const filesIn = (folder: string) =>
    new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map(({ parentPath, name: file }) => [relative(folder, join(parentPath, file)), new Uint8Array(readFileSync(join(parentPath, file)))]))

  test.each(folders.map((folder, i): [string, string, string] => [relative(at(), folder), folder, `9.0.${i}`]))('%s is active, or it says before anything changes why it cannot be', async (_, folder, version) => {
    const files = filesIn(folder)
    const opened = readPackage(files)
    if (!opened.ok) throw new Error(JSON.stringify(opened.problems))
    const answer = await send(await publish({ files, version }))
    const { obstacles } = trialOf(opened.package.model)
    if (obstacles.length > 0) expect(answer).toMatchObject({ ok: false, why: 'cannot', obstacles })
    else expect(answer).toMatchObject({ ok: true })
    if (answer.ok) expect(answer.systems.filter(({ ok }) => !ok)).toEqual([])
  }, 30_000)

  test('data that a made-up system cannot hold: it begins with its own, and the answer says so', async () => {
    const files = filesIn(at('agent-spec/fixtures/v1/refund'))
    expect(new TextDecoder().decode(files.get('tests/small-refund.yaml'))).toContain('invoiceId')
    expect(await send(await publish({ files, version: '9.1.0' }))).toMatchObject({ ok: true, systems: [{ name: 'ledgerly', ok: true, ownData: true }] })
    expect(lines).toContainEqual({ level: 'info', event: 'trial_own_data', connections: 'ledgerly' })
    // the systems of a ready project take what its examples bring
    expect(await send(await publish({ files: await filesOfReady('maker-reviewer'), version: '9.1.0' }))).toMatchObject({ ok: true, systems: [{ ownData: false }] })
  }, 30_000)
})
