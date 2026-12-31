/**
 * A hosted Runtime whose copies are real (RDY-7): its program with a PostgreSQL of its own, a second service with buckets, and a finance system outside that counts what was booked. Back to a moment while the work goes on, and a new
 * version while 200 runs and 20 conversations are open. How the platform keeps the copies, with a made-up machine: copies.integration.ts and updates.integration.ts.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { testRelease } from '@nexgile/agent-runtime/releases/testing'
import { SQL } from 'bun'
import { DEV_LEDGERLY } from '../../../../../../../../infra/dev/fake-business.ts'
import { filesOfArea, HELPER, HelpdeskWorld, type Took } from '../../../../../../../agent-runtime/src/__tests__/helpdesk.ts'
import { ADA, type AtRuntime, BO, copiesSteps, freePort, type Refunds, refundsWorld } from '../../__tests__/real-hosted-world.ts'

/** All of them together are less than the 5,000 euros that may be booked in a day. */
const SMALL = '1.00'
/** A person says yes to it. */
const LARGE = '500.01'
const OPEN = 200
let all: Refunds
/** The model with which people talk. */
const desk = new HelpdeskWorld()
beforeAll(async () => {
  const reaches = `desk.test:${new URL(desk.origin).port}`
  const model = (name: string) => `{ connection: own, model: ${name}, prices: { input: "3.00", output: "15.00" } }`
  all = await refundsWorld({
    hasCopies: true, invoices: { before: 40, after: 5, open: OPEN, stopped: 5, taken: 6 },
    more: {
      reaches,
      settings: (text) => `${text.replace('administrator: {', 'employee: { groups: [agents-admins] }\n      administrator: {')}models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "http://${reaches}/v1", key: none } }
  areas: { service: { main: ${model('made-up')}, reserve: ${model('made-up-too')} } }
`,
    },
  })
  const { release } = await all.ada.here('POST', '/releases', await testRelease(all.key, { files: filesOfArea(), models: { main: 'made-up', reserve: 'made-up-too' } }))
  await all.ada.here('POST', `/releases/${release.id}/activate`, { reason: 'People talk with it.', instead: null })
  const { id: sponsor } = await all.ada.call('GET', '/me')
  await all.ada.here('PUT', `/identities/agent/${HELPER.package}/${HELPER.agent}`, { sponsor, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' }, seen: null })
}, 120_000)
afterAll(async () => {
  await all?.close()
  await desk.stop()
}, 60_000)

const { change, copies, restoreIs, until, updateNow } = copiesSteps(() => all.world, () => all.id)

/** Every run with its state, and what waits for a person. */
async function workAt(at: AtRuntime, who: AtRuntime): Promise<{ runs: Record<string, string>; waiting: number }> {
  const runs: Record<string, string> = {}
  for (let next: string | null = ''; next !== null; ) {
    const page: { runs: Array<{ id: string; state: string }>; next: string | null } = await at.here('GET', `/runs?limit=100${next && `&before=${encodeURIComponent(next)}`}`)
    for (const { id, state } of page.runs) runs[id] = state
    next = page.next
  }
  return { runs, waiting: (await who.here('GET', '/inbox')).entries.length }
}

test('back to a moment: beside the Runtime first, where nothing goes out, and then in its place, with what was done outside since', async () => {
  const { ada, allDone, bo, booked, books, signIn, start, statesOf, address, world: { call, c } } = all
  const { owner, admin } = c.members.A
  const early = await Promise.all(Array.from({ length: 30 }, (_, n) => start(`before-${n}`, SMALL)))
  await allDone(early, 60_000)
  await until('a whole copy', async () => (await copies()).whole !== null)
  // some of it is in the whole copy, and some only in the log after it
  const late = await Promise.all(Array.from({ length: 10 }, (_, n) => start(`before-${30 + n}`, n < 7 ? SMALL : LARGE)))
  await allDone(late.slice(0, 7), 60_000)
  while ((await statesOf(late.slice(7))).some((state) => state !== 'waiting')) await Bun.sleep(100)
  const then = await workAt(ada, bo)
  expect([Object.keys(then.runs).length, then.waiting]).toEqual([40, 3])
  await Bun.sleep(1_100)
  const moment = new Date().toISOString()
  await Bun.sleep(1_100)

  // and after it: five more are booked, and one that waited
  const gone = await Promise.all(Array.from({ length: 5 }, (_, n) => start(`after-${n}`, SMALL)))
  const [first] = (await bo.here('GET', '/inbox')).entries as Array<{ id: string }>
  await bo.here('POST', `/approvals/${first!.id}/decide`, { answer: 'yes' })
  await allDone(gone, 60_000)
  while (booked('before').length < 38) await Bun.sleep(100)
  await until('everything is copied', async () => (await copies()).copiedUntil! > new Date(Date.parse(moment) + 1_000).toISOString())

  const { status, body } = await call('POST', '/restores', { hostedId: all.id, to: { at: moment }, reason: 'The release of today booked nonsense.' }, owner)
  expect([status, body.restore.state]).toEqual([201, 'asked'])
  const { restore } = await change('POST', `/restores/${body.restore.id}/answer`, { yes: true }, admin)
  const began = performance.now()
  const ready = await restoreIs(['ready'])
  const made = Math.round(performance.now() - began)
  expect(ready).toMatchObject({ id: restore!.id, moment, problem: null })

  // people sign in there as they always do, and find everything as it was
  const [adaThere, boThere] = [await signIn(ADA, ready.address!), await signIn(BO, ready.address!)]
  expect(await workAt(adaThere, boThere)).toEqual(then)
  const { calls } = books.state()
  expect((await adaThere.here('GET', '/recovery')).isLook).toBe(true)
  const [asked] = (await boThere.here('GET', '/inbox')).entries as Array<{ id: string }>
  for (const [who, rest, sent] of [[boThere, `/approvals/${asked!.id}/decide`, { answer: 'yes' }], [adaThere, '/recovery/open', { reason: 'Looked at.' }], [adaThere, `/runs/${late[9]}/stop`, { reason: 'No.' }]] as const) {
    await expect(who.here('POST', rest, sent)).rejects.toThrow(/403.*only_look/)
  }
  // nothing went out of it, and the Runtime itself works on
  await Bun.sleep(3_000)
  expect(books.state().calls).toEqual(calls)
  expect((await workAt(ada, bo)).runs[gone[0]!]).toBe('done')

  // in its place, while somebody asks all the time
  let isOver = false
  const answers: Array<{ status: number; ms: number }> = []
  const asking = Array.from({ length: 4 }, async () => {
    while (!isOver) {
      const at = performance.now()
      const { status } = await ada.browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
      answers.push({ status, ms: performance.now() - at })
    }
  })
  await change('POST', `/restores/${restore!.id}/use`, {}, owner)
  const done = await restoreIs(['done'])
  await until('it works again', async () => (await all.world.ok('GET', '')).state === 'ready')
  await Bun.sleep(1_500)
  isOver = true
  await Promise.all(asking)
  // nobody is refused: whoever was signed in has to sign in again
  expect([...new Set(answers.map(({ status }) => status))].sort()).toEqual([200, 401])
  const pause = Math.round(Math.max(...answers.map(({ ms }) => ms)))
  console.log(`beside it after ${made} ms, the longest wait of a person was ${pause} ms`)
  expect(pause).toBeLessThan(60_000)
  expect(done.found!.doneSince).toBe(6)

  const [adaNow, boNow] = [await signIn(ADA), await signIn(BO)]
  expect(await workAt(adaNow, boNow)).toEqual(then)
  // what was done outside since is listed, and nothing leaves before a person has compared
  const { recovery, since } = await adaNow.here('GET', '/recovery')
  expect(recovery).toMatchObject({ why: 'by_hand', backTo: moment, openedAt: null })
  expect([since.count, since.actions.length]).toEqual([6, 6])
  const waiting = (await boNow.here('GET', '/inbox')).entries as Array<{ id: string }>
  for (const { id } of waiting) await boNow.here('POST', `/approvals/${id}/decide`, { answer: 'yes' })
  await Bun.sleep(3_000)
  expect(booked('before')).toHaveLength(38)
  await until('the area can be opened', async () => (await adaNow.here('GET', '/recovery')).otherRuns === 'no')
  await adaNow.here('POST', '/recovery/open', { reason: 'Compared with the finance system.' })
  await allDone(late, 90_000, adaNow)
  // the one that was booked after that moment is not booked once more
  expect(booked('before')).toEqual(all.everyInvoice('before'))
  // nothing is left of the machine beside it
  await until('one machine', async () => (await all.world.machines.list()).length === 1)
}, 300_000)

test('a new version while 200 runs, 20 conversations and people are at work: nobody is refused, and nothing is lost or done twice', async () => {
  const { signIn, allDone, booked, business, everyInvoice, start, statesOf, address, world: { c, config } } = all
  const [ada, bo] = [await signIn(ADA), await signIn(BO)]
  // three wait for a person, and the system of the others is away
  const large = await Promise.all(Array.from({ length: 3 }, (_, n) => start(`open-${n}`, LARGE, ada)))
  while ((await statesOf(large, ada)).some((state) => state !== 'waiting')) await Bun.sleep(200)
  await business.pause()
  const small: string[] = []
  while (small.length < OPEN - large.length) small.push(...(await Promise.all(Array.from({ length: Math.min(15, OPEN - large.length - small.length) }, (_, n) => start(`open-${large.length + small.length + n}`, SMALL, ada)))))
  // the model is in the middle of twenty answers
  const goesOn = Promise.withResolvers<void>()
  desk.script = () => ({ pieces: ['The invoice ', () => goesOn.promise, 'was paid.'] })
  const talks = await Promise.all(Array.from({ length: 20 }, (_, n) => ada.here<Took>('POST', '/conversations', { ...HELPER, text: `Is INV-${n} paid?` })))
  const open = (await statesOf([...large, ...small], ada)).filter((state) => !['done', 'failed'].includes(state)).length
  expect(open).toBe(OPEN)

  config.image = 'made-up:1.8.3'
  config.version = '1.8.3'
  let isOver = false
  const answers = { good: 0, other: [] as number[], longest: 0 }
  const asking = Array.from({ length: 24 }, async () => {
    while (!isOver) {
      const at = performance.now()
      const { status } = await ada.browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
      if (status === 200) answers.good++
      else answers.other.push(status)
      answers.longest = Math.max(answers.longest, performance.now() - at)
    }
  })
  const began = performance.now()
  const { lastUpdate, version } = await updateNow('1.8.3')
  const took = Math.round(performance.now() - began)
  while (answers.good + answers.other.length < 10_000 && performance.now() - began < 90_000) await Bun.sleep(100)
  isOver = true
  await Promise.all(asking)
  console.log(`the update took ${took} ms; ${answers.good + answers.other.length} requests, ${answers.other.length} refused, the longest waited ${Math.round(answers.longest)} ms`)
  expect(answers.other).toEqual([])
  expect(answers.good).toBeGreaterThanOrEqual(10_000)
  expect(answers.longest).toBeLessThan(60_000)
  expect([version, lastUpdate]).toEqual(['1.8.3', expect.objectContaining({ state: 'done', from: '1.8.2', work: { runs: OPEN, conversations: talks.length, lost: 0 } })])

  goesOn.resolve()
  await business.resume()
  for (const { id } of (await bo.here('GET', '/inbox')).entries) await bo.here('POST', `/approvals/${id}/decide`, { answer: 'yes' })
  await allDone([...large, ...small], 180_000, ada)
  expect(booked('open')).toEqual(everyInvoice('open'))
  for (const { conversation } of talks) {
    const said = async () => (await ada.here('GET', `/conversations/${conversation}/messages?after=0&limit=5`)).messages as Array<{ from: string; state?: string; text?: string | null }>
    while ((await said()).some(({ state }) => state !== undefined && !['answered', 'failed'].includes(state))) await Bun.sleep(100)
    const messages = await said()
    expect([messages.length, messages[1]]).toEqual([2, expect.objectContaining({ state: 'answered' })])
    expect(JSON.stringify(messages[1])).toContain('The invoice was paid.')
  }
}, 420_000)

test('somebody stops the area while a new version is made: it holds there, and after a way back to that time it holds again, and nothing is done twice', async () => {
  const { signIn, allDone, booked, business, everyInvoice, start, statesOf, address, world: { c, call, config } } = all
  const { owner, admin } = c.members.A
  const ada = await signIn(ADA)
  await business.pause()
  const runs = await Promise.all(Array.from({ length: 5 }, (_, n) => start(`stopped-${n}`, SMALL, ada)))
  const [from] = [(await copies()).version]
  Object.assign(config, { image: 'made-up:1.8.4', version: '1.8.4' })
  const { update } = await until('it is announced', async () => {
    const now = await copies()
    return now.update?.to === '1.8.4' && now
  })
  await change('POST', `/updates/${update!.id}/now`, {}, owner)
  const isOver = until('the update is over', async () => {
    const now = await copies()
    return now.update === null && now.lastUpdate?.to === '1.8.4' && now
  }, 180_000)
  while (['announced', undefined].includes((await copies()).update?.state)) await Bun.sleep(20)
  const { stop } = await ada.here('POST', '/stops', { covers: 'area', form: 'pause', reason: 'Somebody pays twice.' })
  expect((await copies()).update).not.toBeNull()
  const { lastUpdate } = await isOver
  expect(lastUpdate).toMatchObject({ state: 'done', from })

  // the finance system is back, and nothing is booked
  await business.resume()
  const areHeld = async (at: AtRuntime): Promise<void> => {
    await until('all of them are held', async () => (await statesOf(runs, at)).every((state) => state === 'paused'))
    await Bun.sleep(3_000)
    expect([...new Set(await statesOf(runs, at))]).toEqual(['paused'])
  }
  await areHeld(ada)
  expect(booked('stopped')).toEqual([])
  await Bun.sleep(1_100)
  const moment = new Date().toISOString()
  await Bun.sleep(1_100)
  await ada.here('DELETE', `/stops/${stop.stopId}`, { reason: 'It was a mistake of ours.' })
  await allDone(runs, 90_000, ada)
  expect(booked('stopped')).toEqual(everyInvoice('stopped'))

  // back to when it was stopped
  await until('it is copied', async () => (await copies()).copiedUntil! > new Date(Date.parse(moment) + 1_000).toISOString())
  const { restore } = await change('POST', '/restores', { hostedId: all.id, to: { at: moment }, reason: 'A wrong import.' }, owner)
  await change('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin)
  await restoreIs(['ready'], 180_000)
  await all.world.w.t.admin`update user_sessions set authenticated_at = now()`
  await change('POST', `/restores/${restore!.id}/use`, {}, owner)
  await restoreIs(['done'], 180_000)
  expect((await call('GET', '')).body.hosted.address).toBe(address)
  const now = await signIn(ADA)
  await areHeld(now)
  await until('the area can be opened', async () => (await now.here('GET', '/recovery')).otherRuns === 'no')
  await now.here('POST', '/recovery/open', { reason: 'Compared with the finance system.' })
  await areHeld(now)
  await now.here('DELETE', `/stops/${stop.stopId}`, { reason: 'It was a mistake of ours.' })
  await allDone(runs, 90_000, now)
  // what was booked after that moment is found in the finance system, and not booked once more
  expect(booked('stopped')).toEqual(everyInvoice('stopped'))
}, 420_000)

const AGENTS = resolve(import.meta.dir, '../../../../../../../agent-runtime')
const PROGRAMS = ['/usr/lib/postgresql/18/bin', '/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin'].join(':')

test('everything along into an own Runtime, by the text in the file: open work goes on there, and nothing is done twice', async () => {
  const { signIn, booked, business, everyInvoice, start, statesOf, world: { call, ok } } = all
  const ada = await signIn(ADA)
  // a first file, while the Runtime works on
  const first = await change('POST', '/exports', { hostedId: all.id })
  expect(first.export).toMatchObject({ state: 'making' })
  const made = await until('the first file', async () => {
    const { export: file } = await copies()
    return file?.state === 'made' && file
  })
  const taken = await call('GET', `/exports/${made.id}`)
  expect(new Bun.CryptoHasher('sha256').update(await (await fetch(taken.body.address)).arrayBuffer()).digest('hex')).toBe(made.sha256!)
  expect((await ok('GET', '')).state).toBe('ready')

  // three wait for a person, and three for the system of the others, when it stops for good
  const large = await Promise.all(Array.from({ length: 3 }, (_, n) => start(`taken-${n}`, LARGE, ada)))
  while ((await statesOf(large, ada)).some((state) => state !== 'waiting')) await Bun.sleep(200)
  await business.pause()
  const runs = [...large, ...(await Promise.all(Array.from({ length: 3 }, (_, n) => start(`taken-${3 + n}`, SMALL, ada))))]
  const before = Object.keys((await workAt(ada, await signIn(BO))).runs)
  await ok('POST', '/leave', { was: (await ok('GET', '')).edits })
  await until('the last file', async () => (await ok('GET', '')).leaving?.export)
  const [out, keys] = [await call('GET', '/export'), await call('GET', '/export/keys')]
  await business.resume()

  const folder = await mkdtemp(join(tmpdir(), 'own-runtime-'))
  const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const name = `own_${crypto.randomUUID().slice(0, 8)}`
  const urlOf = (login: string) => Object.assign(new URL(process.env.TEST_DATABASE_URL!), { username: login, password: 'made-up', pathname: `/${name}` }).href
  let program: ReturnType<typeof Bun.spawn> | null = null
  try {
    await writeFile(join(folder, 'export.tar'), new Uint8Array(await (await fetch(out.body.address)).arrayBuffer()))
    for (const login of [`${name}_owner`, `${name}_app`]) await admin.unsafe(`create role ${login} login password 'made-up'`)
    // the roles are there from step 2 of docs/agents/install.md
    await admin.unsafe(`grant nexgile_agents to ${name}_owner with admin option`)
    await admin.unsafe(`create database ${name} owner ${name}_owner`)
    const port = freePort()
    const env = {
      PATH: `${PROGRAMS}:${process.env.PATH}`, HOME: folder, NEW_OWNER_URL: urlOf(`${name}_owner`), DB_URL: urlOf(`${name}_app`), LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk,
      ...Object.fromEntries((keys.body.keys as Array<{ key: string }>).map(({ key }, i) => [`KEY_${i}`, key])),
    }
    const run = async (what: string, ...cmd: string[]) => {
      const child = Bun.spawn(cmd, { cwd: folder, env, stdout: 'pipe', stderr: 'pipe' })
      const [said, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
      if ((await child.exited) !== 0) throw new Error(`${what}: ${wrong.slice(0, 1_000)} ${said.slice(-1_000)}`)
      return said
    }
    await run('unpack', 'tar', '-xf', 'export.tar')
    // exactly what the file says
    const lines = (await readFile(join(folder, 'README.txt'), 'utf8')).split('\n').filter((line) => line.startsWith('  ')).map((line) => line.trim())
    expect(lines).toHaveLength(3)
    for (const line of lines) await run(line, 'sh', '-c', line)
    await mkdir(join(folder, 'work'))
    await writeFile(join(folder, 'runtime.yaml'), `address: http://localhost:${port}
listen: 127.0.0.1:${port}
database: { url: { env: DB_URL }, ownerUrl: { env: NEW_OWNER_URL } }
objects: { folder: ./objects }
encryptionKeys: [${(keys.body.keys as Array<{ id: string }>).map(({ id }, i) => `{ id: "${id}", key: { env: KEY_${i} } }`).join(', ')}]
${(await readFile(join(folder, 'settings.yaml'), 'utf8')).replaceAll(/(?:business|desk)\.test/g, '127.0.0.1')}`)
    const main = [process.execPath, '--no-env-file', join(AGENTS, 'src/main.ts')]
    await run('check', ...main, 'check', '--settings', 'runtime.yaml')
    await run('migrate', ...main, 'migrate', '--settings', 'runtime.yaml')
    program = Bun.spawn([...main, 'run', '--settings', 'runtime.yaml'], { cwd: folder, env, stdout: Bun.file(join(folder, 'log')), stderr: 'inherit' })
    while (!(await fetch(`http://127.0.0.1:${port}/health/ready`).then(({ ok }) => ok, () => false))) {
      if (program.exitCode !== null) throw new Error(await readFile(join(folder, 'log'), 'utf8'))
      await Bun.sleep(200)
    }
    const [adaNow, boNow] = [await signIn(ADA, `http://localhost:${port}`), await signIn(BO, `http://localhost:${port}`)]
    const { recovery } = await adaNow.here('GET', '/recovery')
    expect(recovery).toMatchObject({ openedAt: null })
    while ((await adaNow.here('GET', '/recovery')).otherRuns !== 'no') await Bun.sleep(500)
    for (const { id } of (await boNow.here('GET', '/inbox')).entries) await boNow.here('POST', `/approvals/${id}/decide`, { answer: 'yes' })
    await adaNow.here('POST', '/recovery/open', { reason: 'Compared with the finance system.' })
    await all.allDone(runs, 120_000, adaNow)
    expect(booked('taken')).toEqual(everyInvoice('taken'))
    // what was there before is there too
    expect(Object.keys((await workAt(adaNow, boNow)).runs)).toEqual(before)
  } finally {
    program?.kill()
    await program?.exited
    await admin.unsafe(`drop database if exists ${name} with (force)`)
    // the owner gave the other one its rights
    for (const login of [`${name}_app`, `${name}_owner`]) await admin.unsafe(`drop role if exists ${login}`)
    await admin.close()
    await rm(folder, { recursive: true, force: true })
  }
}, 300_000)
