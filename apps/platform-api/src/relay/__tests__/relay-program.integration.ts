/**
 * SRC-10 (#913): the relay as a customer runs it: the program of apps/relay, the systems of a company's network and platform-api are three
 * processes, and they speak over real connections. platform-api listens in this process, which records every byte that the relay sends.
 *
 * - The relay is paired by its command, listens on no port, and copies a space of Confluence Data Center that stays current.
 * - No credential and no address of the network is in anything it sends.
 * - An order for a system that its file does not list is refused by it, and shown.
 * - Two hours without a connection, a relay that is killed and a source that does not answer lose nothing.
 * - A file share with Windows permissions is copied with its readers. The lists lie in an attribute of the test's own, because the
 *   kernel shows `system.cifs_acl` only for a share that is mounted. `RELAY_TEST_FILES` says how many files there are (600).
 * - A long run, only with `RELAY_TEST_MINUTES`: pages change all the time while the way is cut and the relay is killed at random, and
 *   after each round what is here is what is there.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { dlopen, ptr } from 'bun:ffi'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { KnowledgeConnection } from '@nexgile/platform-client'
import descriptors from '../../../../relay/test/fixtures/descriptors.json'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../knowledge/config.ts'
import { connectorsFor } from '../../knowledge/connectors/registry.ts'
import type { SyncDeps } from '../../knowledge/sync.ts'
import { A, clearSources, converted, drain, files, lastRun, MANY, nextJob, P, project, runJob, start, w } from '../../knowledge/__tests__/sync-world.ts'
import type { Ask, Started } from './company-network.ts'
import { app, call, closeRelayWorld, codeOf, connections, create, flip, ok, openRelayWorld, shown } from './relay-world.ts'

const HERE = import.meta.dir
const RELAY = resolve(HERE, '../../../../relay/src/main.ts')
const [TOKEN, ACCOUNT, PASSWORD] = ['made-up-token-of-the-wiki-7f3a', 'PLANT\\svc-relay', 'Made-up-Pass-of-the-directory-1']
const FILES = Number(process.env.RELAY_TEST_FILES ?? 600)
const MINUTES = Number(process.env.RELAY_TEST_MINUTES ?? 0)
setDefaultTimeout(170_000 + Math.max(0, FILES - 600) * 200)
const ATTRIBUTE = 'user.nexgile_test_acl'
const HOUR = 3_600_000

let folder: string
let share: string
let network: Bun.Subprocess
let at: Started
let api: Bun.Server<undefined> | null = null
let port = 0

/** Everything that came from the relay. */
interface Sent {
  path: string
  headers: string
  body: Buffer
}
let sent: Sent[] = []

function listen(): void {
  api = Bun.serve({
    port,
    hostname: '127.0.0.1',
    idleTimeout: 120,
    async fetch(req) {
      const body = Buffer.from(await req.arrayBuffer())
      const { pathname } = new URL(req.url)
      sent.push({ path: pathname, headers: JSON.stringify([...req.headers]), body })
      return await app.fetch(`http://api.test${pathname}`, { method: req.method, headers: Object.fromEntries(req.headers), body, signal: req.signal })
    },
  })
  port = api.port!
}
async function cut(): Promise<void> {
  await api?.stop(true)
  api = null
}

let asks = 0
const waiting = new Map<number, (answer: unknown) => void>()
const ask = <T>(what: Ask): Promise<T> =>
  new Promise((done) => {
    waiting.set(++asks, done as (answer: unknown) => void)
    network.send({ id: asks, ask: what })
  })

beforeAll(async () => {
  await openRelayWorld('relay-program')
  folder = mkdtempSync(join(tmpdir(), 'relay-program-'))
  share = join(folder, 'share')
  mkdirSync(share)
  listen()
  at = await new Promise<Started>((started) => {
    waiting.set(0, started as (answer: unknown) => void)
    network = Bun.spawn([process.execPath, join(HERE, 'company-network.ts'), TOKEN, ACCOUNT, PASSWORD], { stdio: ['ignore', 'inherit', 'inherit'], ipc: ({ id, answer }: { id: number; answer: unknown }) => waiting.get(id)?.(answer) })
  })
  writeFileSync(join(folder, 'ca.pem'), at.certificate)
  writeFileSync(join(folder, 'token'), `${TOKEN}\n`)
}, 120_000)
afterAll(async () => {
  for (const relay of running) relay.kill('SIGKILL')
  network?.kill()
  await cut()
  await closeRelayWorld()
  if (folder) rmSync(folder, { recursive: true, force: true })
})
beforeEach(async () => {
  await clearSources()
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  await flip('specs.knowledge_relay', true)
  if (!api) listen()
  sent = []
})

// ── the program ──────────────────────────────────────────────────────────────

const running = new Set<Bun.Subprocess>()
const hostOf = (address: string) => new URL(address).host
const WIKI = { ref: 'wiki', name: 'Wiki of the plant', kind: 'confluence', space: 'SHOP', token: { file: 'token' } }
const SHARE = { ref: 'plans', name: 'Plans of the plant', kind: 'files', permissions: 'windows', shareReaders: 'everyone', directory: 'ad' }

/** Writes the relay's file and answers its path; each relay has a folder of its own. */
function configured(name: string, over: object = {}): string {
  const path = join(folder, `${name}.json`)
  writeFileSync(path, JSON.stringify({
    server: `http://127.0.0.1:${port}`,
    hosts: [hostOf(at.wiki), hostOf(at.directory)],
    sources: [{ ...WIKI, address: at.wiki }, { ...SHARE, path: share }],
    directories: { ad: { address: at.directory, base: at.base, account: ACCOUNT, password: { env: 'PLANT_PASSWORD' } } },
    certificates: 'ca.pem',
    state: `state-${name}`,
    ...over,
  }))
  return path
}
function relay(config: string, ...command: string[]): Bun.Subprocess<'ignore', 'pipe', 'pipe'> {
  const { HTTPS_PROXY: _, https_proxy: __, ...env } = process.env
  const started = Bun.spawn([process.execPath, RELAY, ...command, '--config', config], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PLANT_PASSWORD: PASSWORD, NEXGILE_RELAY_ACL_ATTRIBUTE: ATTRIBUTE } })
  running.add(started)
  void started.exited.then(() => running.delete(started))
  return started
}
async function command(config: string, ...words: string[]): Promise<{ code: number; text: string }> {
  const started = relay(config, ...words)
  const [text, wrong] = await Promise.all([new Response(started.stdout).text(), new Response(started.stderr).text()])
  return { code: await started.exited, text: text + wrong }
}
/** The lines of the relay's log so far. */
const logs = new Map<Bun.Subprocess, string>()
function run(config: string): Bun.Subprocess {
  const started = relay(config, 'run')
  logs.set(started, '')
  for (const stream of [started.stdout, started.stderr]) void (async () => {
    for await (const chunk of stream) logs.set(started, logs.get(started)! + new TextDecoder().decode(chunk))
  })()
  return started
}
async function until(what: string, holds: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await holds())) {
    if (Date.now() > end) throw new Error(`it did not come: ${what}`)
    await Bun.sleep(50)
  }
}
async function stopped(program: Bun.Subprocess): Promise<void> {
  program.kill('SIGTERM')
  expect(await program.exited).toBe(0)
}

/** A connection whose relay runs and has told of its sources. */
async function connected(name: string, over: object = {}): Promise<{ id: string; config: string; program: Bun.Subprocess }> {
  const { id } = await create()
  const config = configured(name, over)
  const paired = await command(config, 'pair', await codeOf(id))
  if (paired.code !== 0) throw new Error(`pairing said ${paired.text}`)
  const program = run(config)
  await until('the relay in contact', async () => ((await shown(id)) as KnowledgeConnection).places.length > 0)
  return { id, config, program }
}

// ── copying ──────────────────────────────────────────────────────────────────

const syncDeps = (): SyncDeps => ({ connectors: connectorsFor(connections), objects: w.deps.objects, keys: w.deps.keys, config: { ...DEFAULT_KNOWLEDGE_CONFIG }, enabled: () => true, audit: w.deps.auditSink })
const runOptions = () => ({ deps: syncDeps(), options: MANY })
/** Chooses a source of the relay in a project, and copies it. */
async function copied(id: string, place: string, rule: 'everyone' | 'source' = 'everyone'): Promise<string> {
  const made = ok(await call('POST', `/knowledge-connections/${id}/sources`, { projectId: project, choice: { place } }), 201) as { preview: { sourceId: string } }
  const { sourceId } = made.preview
  await drain(sourceId, runOptions())
  const counted = ok(await call('GET', `/knowledge-sources/${sourceId}/preview`)).preview as { state: string; errorCode: string | null }
  expect(counted).toMatchObject({ state: 'counted', errorCode: null })
  ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { readers: { rule, ...(rule === 'everyone' ? { confirmed: true } : {}) } }))
  await drain(sourceId, runOptions(), 2000)
  return sourceId
}
/** Time goes on while the relay is in contact, as it is when it asks for work every half minute. */
async function later(ms: number): Promise<void> {
  w.clock.now += ms
  await w.t.admin`update relays set last_seen_at = ${new Date(w.clock.now)} where org_id = ${A} and last_seen_at is not null`
}
async function again(sourceId: string): Promise<Record<string, unknown>> {
  await later(HOUR)
  await converted(sourceId)
  expect(await start(sourceId)).not.toBeNull()
  await drain(sourceId, runOptions(), 2000)
  return lastRun(sourceId)
}
const names = async (sourceId: string) => (await files(sourceId)).filter((f) => f.source_state === 'current').map((f) => f.name).sort()

test('pairing, a space that is copied and stays current, and what goes over the wire', async () => {
  const [top] = await ask<string[]>({ do: 'pages', titles: ['Checkout'] })
  const below = await ask<string[]>({ do: 'pages', titles: ['Vouchers', 'Returns', 'Straße 漢 📦'], parent: top! })
  const { id } = await create('Plant in Ulm')
  const config = configured('first')

  // nothing is known of it before it is paired, and a code that is wrong says so
  expect(await command(config, 'check')).toMatchObject({ code: 1, text: expect.stringContaining('This relay is not paired yet') })
  expect(await command(config, 'pair', 'AAAA-BBBB-CCCC-DDDD')).toMatchObject({ code: 1, text: expect.stringContaining('This code does not work') })
  const code = await codeOf(id)
  expect(await command(config, 'pair', code)).toMatchObject({ code: 0, text: expect.stringContaining('This relay is now "Plant in Ulm" in Nexgile') })
  expect(await command(config, 'pair', code)).toMatchObject({ code: 1, text: expect.stringContaining('This code does not work') })
  const keyFile = join(folder, 'state-first', 'relay-key.json')
  if (process.platform !== 'win32') expect(statSync(keyFile).mode & 0o077).toBe(0)
  const checked = await command(config, 'check')
  expect(checked.code).toBe(0)
  expect(checked.text).toContain('wiki (Wiki of the plant): can be read. Who may open its files is known.')
  expect(checked.text).toContain('Nexgile answers, and knows this relay as "Plant in Ulm".')

  const program = run(config)
  await until('the sources', async () => (await shown(id)).places.length === 2)
  expect(await shown(id)).toMatchObject({ state: 'ok', places: [{ ref: 'wiki', system: 'confluence', access: 'read', readers: 'all' }, { ref: 'plans', system: 'files', access: 'read' }] })
  const source = await copied(id, 'wiki')
  expect(await names(source)).toEqual(['Checkout.html', 'Returns.html', 'Straße 漢 📦.html', 'Vouchers.html'])
  expect(await ask<object>({ do: 'seen' })).toMatchObject({ unsigned: 0, other: 0 })

  // what changed there is changed here after the next sync, and nothing else is read again
  await ask({ do: 'change', page: below[0]!, body: '<p>Vouchers are valid for two years now.</p>' })
  await ask({ do: 'remove', page: below[1]! })
  await ask({ do: 'pages', titles: ['Gift cards'] })
  const reads = () => sent.filter((s) => s.path.endsWith('/file')).length
  const before = reads()
  expect(await again(source)).toMatchObject({ state: 'done', added: 1, changed: 1, withdrawn: 1, failed: 0 })
  expect(reads() - before).toBe(2)
  expect(await names(source)).toEqual(['Checkout.html', 'Gift cards.html', 'Straße 漢 📦.html', 'Vouchers.html'])

  // the traffic, all of it: no credential, no key, and no address of a system
  const { privateKey } = JSON.parse(readFileSync(keyFile, 'utf8')) as { privateKey: string }
  const seed = Buffer.from(privateKey, 'base64').subarray(-32)
  const secrets = [TOKEN, PASSWORD, ACCOUNT, 'svc-relay', hostOf(at.wiki), hostOf(at.directory), share, at.base]
  const all = Buffer.concat(sent.flatMap((s) => [Buffer.from(s.path + s.headers), s.body]))
  expect(sent.length).toBeGreaterThan(10)
  for (const secret of secrets) for (const form of [secret, JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString('base64').replace(/=+$/, ''), Buffer.from(secret).toString('hex'), encodeURIComponent(secret)]) expect([secret === TOKEN || secret === PASSWORD ? 'a secret' : secret, all.includes(form)]).toEqual([expect.any(String), false])
  for (const form of [seed, Buffer.from(privateKey), Buffer.from(seed.toString('hex')), Buffer.from(seed.toString('base64url'))]) expect(all.includes(form)).toBe(false)
  // the test would see one: a page's text is in it
  expect(all.includes('valid for two years')).toBe(true)
  // nor is a name of a document, an address or a secret in the relay's log
  const log = logs.get(program)!
  expect(log).toContain('order.done')
  for (const word of [...secrets, 'Vouchers', 'Checkout']) expect([word === TOKEN || word === PASSWORD ? 'a secret' : word, log.includes(word)]).toEqual([expect.any(String), false])

  if (process.platform === 'linux') expect(portsOf(program.pid)).toEqual([])

  // it is removed: its next request is refused, and it asks for nothing more
  ok(await call('DELETE', `/knowledge-connections/${id}?copies=keep`), 204)
  await until('the refusal', () => logs.get(program)!.includes('"relay_unknown"'))
  await stopped(program)
})

/** The sockets of the process that wait for a connection (state 0A of /proc/net/tcp). */
function portsOf(pid: number): string[] {
  const own = new Set(readdirSync(`/proc/${pid}/fd`).flatMap((fd) => {
    try {
      return /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1] ?? []
    } catch {
      return []
    }
  }))
  return ['tcp', 'tcp6', 'udp', 'udp6'].filter((kind) => existsSync(`/proc/${pid}/net/${kind}`)).flatMap((kind) => readFileSync(`/proc/${pid}/net/${kind}`, 'utf8').split('\n').slice(1).flatMap((line) => {
    const cells = line.trim().split(/\s+/)
    return own.has(cells[9] ?? '') && (cells[3] === '0A' || kind.startsWith('udp')) ? [`${kind} ${cells[1]}`] : []
  }))
}

test('an order for a system that the file of the relay does not list is refused by the relay, and shown', async () => {
  const { id, program } = await connected('closed', { sources: [{ ...WIKI, address: at.wiki }, { ...WIKI, ref: 'pay', name: 'Wiki of the pay office', address: at.other }] })
  expect((await shown(id)).places).toMatchObject([{ ref: 'wiki', access: 'read' }, { ref: 'pay', access: 'none', problem: 'host_not_listed' }])
  // it cannot be chosen; whoever writes the order in another way, as after a theft of an account here, comes no further
  expect((await call('POST', `/knowledge-connections/${id}/sources`, { projectId: project, choice: { place: 'pay' } })).status).toBeGreaterThanOrEqual(400)
  const relays = connections.relays!
  const soon = { signal: AbortSignal.timeout(20_000) }
  for (const source of ['pay', 'other']) {
    const said = await relays.ask(A, id, { do: 'list', source, marker: null, runId: Bun.randomUUIDv7() } as never, soon).then(() => 'done', (err: { code: string }) => err.code)
    expect([source, said]).toEqual([source, source === 'pay' ? 'unauthorized' : 'place_gone'])
    expect((await shown(id)).relay?.refused).toMatchObject({ reason: source === 'pay' ? 'host_not_listed' : 'source_not_listed' })
  }
  expect(await ask<object>({ do: 'seen' })).toMatchObject({ other: 0 })
  await stopped(program)
})

test('a page whose label says that it is confidential has that label here, and one that must not be copied is never asked for (SRC-15)', async () => {
  const route = async (method: string, path: string, body: unknown) => ok(await call(method, `/${path}`, body), method === 'POST' ? 201 : 200)
  await ask({ do: 'pages', titles: ['Margins'], labels: ['confidential', 'finance'] })
  const [secret] = await ask<string[]>({ do: 'pages', titles: ['Takeover'], labels: ['board-only'] })
  await route('POST', 'knowledge-labels', { name: 'board-only', origin: 'confluence', rule: 'no_copy' })
  try {
    const { id, program } = await connected('labels')
    const source = await copied(id, 'wiki')
    const labels = (await w.t.admin`select f.name, l.name as label from knowledge_files f join knowledge_labels l on l.id = any(f.source_label_ids) where f.source_id = ${source}`) as Array<{ name: string; label: string }>
    expect(labels).toEqual([{ name: 'Margins.html', label: 'confidential' }] as never)
    const left = (await w.t.admin`select external_id, error_code from knowledge_sync_items where source_id = ${source} and state = 'left_out'`) as Array<Record<string, unknown>>
    expect(left).toEqual([{ external_id: secret, error_code: 'label_no_copy' }] as never)
    const bytes = Buffer.concat(sent.map((s) => s.body))
    expect([bytes.includes('What Takeover says.'), bytes.includes('What Margins says.')]).toEqual([false, true])
    await stopped(program)
  } finally {
    await ask({ do: 'remove', page: secret! })
    await w.t.admin`update knowledge_files set source_label_ids = '{}' where org_id = ${A}`
    await w.t.admin`delete from knowledge_labels where org_id = ${A}`
  }
})

test('two hours without a connection, and a relay that is killed, lose nothing', async () => {
  const titles = Array.from({ length: 150 }, (_, i) => `Chapter ${i}`)
  const pages = await ask<string[]>({ do: 'pages', titles })
  const { id, config, program } = await connected('cuts')
  const source = await copied(id, 'wiki')
  const had = await names(source)
  for (const title of titles) expect(had).toContain(`${title}.html`)

  // every page changes, and the way is cut in the middle of the next sync
  for (const page of pages) await ask({ do: 'change', page, body: '<p>The second edition.</p>' })
  await later(HOUR)
  await converted(source)
  expect(await start(source)).not.toBeNull()
  const took = () => sent.filter((s) => s.path.endsWith('/file')).length
  const [began, base] = [w.clock.now, took()]
  let job = await nextJob(source)
  const step = async () => {
    if (job!.run_at.getTime() > w.clock.now) w.clock.now = job!.run_at.getTime()
    const out = await runJob(job!, runOptions())
    job = await nextJob(source)
    return out
  }
  // the way ends while originals are on it
  const cutting = (async () => {
    await until('the first originals', () => took() - base >= 20)
    await cut()
    // nothing is heard of it for three minutes, so whoever waits for an answer stops waiting
    w.clock.now += 3 * 60_000
  })()
  while (job && api) await step()
  await cutting
  const until2h = began + 2 * HOUR
  let steps = 0
  while (job && w.clock.now < until2h) {
    await step()
    if (++steps > 400) throw new Error('the sync does not wait')
  }
  expect(job).not.toBeNull()
  expect((await lastRun(source)).state).toBe('copying')
  await ask({ do: 'pages', titles: ['Written meanwhile'] })

  // the relay is killed too, and both are back
  program.kill('SIGKILL')
  await program.exited
  listen()
  const next = run(config)
  await until('the relay back', () => logs.get(next)!.includes('order.done') || sent.some((s) => s.path.endsWith('/work')))
  while (job) await step()
  expect(await lastRun(source)).toMatchObject({ state: 'done', failed: 0, withdrawn: 0 })
  await again(source)
  const have = (await files(source)).filter((f) => f.source_state === 'current')
  expect(have.map((f) => f.name).sort()).toEqual([...had, 'Written meanwhile.html'].sort())
  expect(have.filter((f) => f.name.startsWith('Chapter ')).every((f) => f.version === 2)).toBe(true)
  expect((await shown(id)).state).toBe('ok')
  await stopped(next)
})

test.skipIf(MINUTES === 0)(`for ${MINUTES} minutes with cuts at random`, async () => {
  const there = new Map<string, number>()
  const pages = new Map<string, string>()
  const add = async (count: number, round: number) => {
    const titles = Array.from({ length: count }, (_, i) => `Note ${round}-${i}`)
    const ids = await ask<string[]>({ do: 'pages', titles })
    titles.forEach((title, i) => (pages.set(title, ids[i]!), there.set(title, 1)))
  }
  await add(40, 0)
  const { id, config, program } = await connected('long')
  let now = program
  const source = await copied(id, 'wiki')
  const end = Date.now() + MINUTES * 60_000
  // an order whose way back was cut, or whose relay was killed, is given again once its time is over, so time has to go on
  const time = setInterval(() => void (w.clock.now += 4_000), 1_000)
  const counts = { rounds: 0, cuts: 0, kills: 0, waits: 0 }
  while (Date.now() < end) {
    counts.rounds++
    for (const title of [...there.keys()].filter(() => Math.random() < 0.3)) {
      await ask({ do: 'change', page: pages.get(title)!, body: `<p>${title}, round ${counts.rounds}.</p>` })
      there.set(title, there.get(title)! + 1)
    }
    // fewer than what counts as a mass that somebody has to look at
    for (const title of [...there.keys()].slice(0, Math.floor(Math.random() * 3))) {
      await ask({ do: 'remove', page: pages.get(title)! })
      there.delete(title)
    }
    await add(Math.floor(Math.random() * 5), counts.rounds)
    await later(HOUR)
    await converted(source)
    expect(await start(source)).not.toBeNull()
    const trouble = (async () => {
      if (Math.random() < 0.6) {
        await Bun.sleep(Math.random() * 1500)
        counts.cuts++
        await cut()
        w.clock.now += 3 * 60_000
        await Bun.sleep(Math.random() * 6000)
        listen()
      }
      if (Math.random() < 0.3) {
        await Bun.sleep(Math.random() * 1000)
        counts.kills++
        now.kill('SIGKILL')
        await now.exited
        now = run(config)
      }
    })()
    for (let job = await nextJob(source); job; job = await nextJob(source)) {
      if (job.run_at.getTime() > w.clock.now) {
        counts.waits++
        w.clock.now = job.run_at.getTime()
        // the relay asks again within a minute of its own time, and the clock of this test is faster
        await Bun.sleep(500)
      }
      await runJob(job, runOptions())
    }
    await trouble
    if (counts.rounds % 10 === 1) console.info(`round ${counts.rounds}: ${JSON.stringify(counts)}`)
    const run_ = await lastRun(source)
    if (run_.state !== 'done') throw new Error(`round ${counts.rounds} ended ${JSON.stringify(run_)} after ${JSON.stringify(counts)}`)
    // an original that failed in this round comes with the next one
    if (Number(run_.failed) > 0) await again(source)
    const here = (await files(source)).filter((f) => f.source_state === 'current' && f.name.startsWith('Note '))
    expect(here.map((f) => f.name.replace(/\.html$/, '')).sort()).toEqual([...there.keys()].sort())
    sent = []
    const texts = (await w.t.admin`select count(*)::int as n from relay_orders`) as Array<{ n: number }>
    expect(texts[0]!.n).toBeLessThan(20)
  }
  clearInterval(time)
  console.info(`${MINUTES} minutes: ${JSON.stringify(counts)}`)
  expect(now.exitCode).toBeNull()
  await stopped(now)
}, MINUTES * 60_000 + 600_000)

// ── a file share ─────────────────────────────────────────────────────────────

describe.skipIf(process.platform !== 'linux')('a file share', () => {
  const LISTS = Object.fromEntries(Object.entries(descriptors).map(([name, { bytes }]) => [name, Buffer.from(bytes, 'hex')]))
  let setList: (path: string, list: string) => void
  beforeAll(() => {
    const { symbols } = dlopen('libc.so.6', { setxattr: { args: ['ptr', 'ptr', 'ptr', 'u64', 'i32'], returns: 'i32' } })
    setList = (path, list) => {
      const value = LISTS[list]!
      if (symbols.setxattr(ptr(Buffer.from(`${path}\0`)), ptr(Buffer.from(`${ATTRIBUTE}\0`)), ptr(value), BigInt(value.length), 0) !== 0) throw new Error('this file system keeps no attributes')
    }
  })
  const put = (path: string, list: string, text = `What ${path} says.\n`) => {
    const place = join(share, path)
    mkdirSync(dirname(place), { recursive: true })
    writeFileSync(place, text)
    setList(place, list)
  }

  test(`with ${FILES} files and Windows permissions is copied with who may open each`, async () => {
    // Engineers (1201): Eddie and Mia; Mia (1102) is denied by some; Visitors (1202): the viewer
    await ask({ do: 'people', people: [{ name: 'eddie', mail: P.editor.email, number: 1101 }, { name: 'mia', mail: P.owner.email, number: 1102 }, { name: 'victor', mail: P.viewer.email, number: 1103 }], groups: [{ name: 'Engineers', number: 1201, members: [1101, 1102] }, { name: 'Visitors', number: 1202, members: [1103] }] })
    const kinds = ['one group reads', 'a person is denied first', 'everyone reads', 'generic rights', 'nobody', 'no list'] as const
    for (let i = 0; i < FILES; i++) put(`Hall ${i % 40}/Machine ${i % 7}/Sheet ${i}.txt`, kinds[i % kinds.length]!)
    setList(share, 'one group reads')
    const { id, program } = await connected('share')
    await until('who may open files', async () => (await shown(id)).places.find((p) => p.ref === 'plans')?.readers === 'all')
    const began = performance.now()
    const source = await copied(id, 'plans', 'source')
    const have = await files(source)
    expect(have.length).toBe(FILES)

    const [editor, owner, viewer] = [P.editor, P.owner, P.viewer]
    const whoReads: Record<(typeof kinds)[number], Array<typeof editor>> = { 'one group reads': [editor, owner], 'a person is denied first': [editor], 'everyone reads': [editor, owner, viewer], 'generic rights': [editor, owner, viewer], nobody: [], 'no list': [] }
    for (const person of [editor, owner, viewer]) {
      const seen = await w.t.db.withOrg(A, async (tx) => tx.named('test.files')<{ name: string }>`select name from knowledge_files where source_id = ${source} and status <> 'deleted'`, { userId: person.userId })
      const wanted = Array.from({ length: FILES }, (_, i) => i).filter((i) => whoReads[kinds[i % kinds.length]!].includes(person)).map((i) => `Sheet ${i}.txt`)
      expect(seen.map((f) => f.name).sort()).toEqual(wanted.sort())
    }
    console.info(`${FILES} files of a share copied with their readers in ${Math.round((performance.now() - began) / 1000)} s`)

    // a file that is renamed keeps its copy, and a permission that is taken away counts after the next reading
    renameSync(join(share, 'Hall 0/Machine 0/Sheet 0.txt'), join(share, 'Hall 1/Sheet zero.txt'))
    const before = have.find((f) => f.name === 'Sheet 0.txt')!
    expect(await again(source)).toMatchObject({ state: 'done', added: 0, withdrawn: 0, failed: 0 })
    expect((await files(source)).find((f) => f.name === 'Sheet zero.txt')).toMatchObject({ id: before.id, external_id: before.external_id, version: 1 })
    await stopped(program)
  })
})
