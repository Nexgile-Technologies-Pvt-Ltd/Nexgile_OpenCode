/** Files that come in to begin runs (FIL-1): many at once, and with a program that is killed in the middle. The real program, as a process of its own. */
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { sha256 } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { usageOf } from './measure.ts'
import { addKey, type TestCaller } from '../../../apps/agent-runtime/src/__tests__/callers.ts'
import { installedRelease } from '../../../apps/agent-runtime/src/__tests__/installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../../apps/agent-runtime/src/__tests__/test-program.ts'

setDefaultTimeout(180_000)

const MB = 1024 * 1024
const AREA = '/api/v1/areas/finance'

let t: TestInstallation
let settings = ''
let shop: TestCaller
let running: { child: Bun.Subprocess<'ignore', 'pipe', 'inherit'>; url: string }

beforeAll(async () => {
  t = await createInstallation((text) => (settings = withFeatures('files')(text)))
  const program = await t.start({ env: t.env, fetch: undefined })
  shop = await addKey(program, 'finance', 'operator')
  const releaseId = await installedRelease(program, { files: packageOf(workflow({ more: '    paper: { type: string, format: file }\n' })) })
  expect((await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })).kind).toBe('active')
  await program.stop()
  await writeFile(join(t.folder, 'runtime.yaml'), `${settings}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  running = await start()
})
afterAll(async () => {
  running?.child.kill('SIGKILL')
  await t?.drop()
})

async function start(): Promise<typeof running> {
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../../../apps/agent-runtime/src/main.ts'), 'run', '--settings', join(t.folder, 'runtime.yaml')], { env: { ...process.env, ...t.env }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  let text = ''
  const listening = Promise.withResolvers<number>()
  void (async () => {
    for await (const chunk of child.stdout) {
      text += new TextDecoder().decode(chunk)
      const [, port] = /"event":"listening".*?"port":(\d+)/.exec(text) ?? []
      if (port) listening.resolve(Number(port))
    }
    listening.reject(new Error(`The program ended: ${text.slice(-1000)}`))
  })()
  listening.promise.catch(() => {})
  return { child, url: `http://127.0.0.1:${await listening.promise}` }
}
async function killAndStart(): Promise<void> {
  running.child.kill('SIGKILL')
  await running.child.exited
  running = await start()
}

/** Answers that no sender should get. */
const wrong: object[] = []
/** Null: no answer came, as when the program is killed, or one that says to try again. */
async function send(method: string, path: string, body?: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`${running.url}${AREA}${path}`, { method, headers: { ...shop.headers, ...(body && { 'content-type': 'application/octet-stream' }), ...headers }, body })
    const said = { status: answer.status, body: (await answer.json()) as any }
    // what it says while it starts and stops, and when the file has gone on without this sender
    if (answer.status >= 400 && ![409, 503].includes(answer.status)) wrong.push(said)
    return answer.ok ? said : null
  } catch {
    return null
  }
}
/** A made-up PDF of this size. No two of them are the same, and nothing in it can be made smaller. */
function paper(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size)
  for (let at = 0; at < size; at += 65_536) crypto.getRandomValues(bytes.subarray(at, Math.min(size, at + 65_536)))
  bytes.set(new TextEncoder().encode('%PDF-1.7\n'))
  return bytes
}

test('50 files of 25 MB at the same moment need less than 300 MB of memory more, and each arrives whole', async () => {
  // a first file, so that the program has everything in the memory that it needs for one
  await send('POST', '/files?name=first.pdf', paper(MB))
  await Bun.sleep(1000)
  const before = usageOf(running.child.pid)!.memoryBytes
  let most = 0
  const looking = setInterval(() => (most = Math.max(most, usageOf(running.child.pid)?.memoryBytes ?? 0)), 50)
  // the sender has two of them in its memory, and sends each 25 times
  const files = [paper(25 * MB), paper(25 * MB)]
  const digests = files.map(sha256)
  const answers = await Promise.all(Array.from({ length: 50 }, (_, n) => send('POST', `/files?name=paper-${n}.pdf`, files[n % 2]!)))
  clearInterval(looking)
  expect(answers.map((answer) => [answer?.status, answer?.body.state, answer?.body.digest])).toEqual(answers.map((_, n) => [201, 'ready', digests[n % 2]!]))
  const more = Math.round((most - before) / MB)
  console.log(`50 files of 25 MB: ${Math.round(before / MB)} MB before, ${more} MB more at most`)
  expect(more).toBeLessThan(300)

  // all of them are saved again at the same moment
  most = 0
  const again = setInterval(() => (most = Math.max(most, usageOf(running.child.pid)?.memoryBytes ?? 0)), 50)
  const saved = await Promise.all(answers.map(async (answer) => {
    const hash = createHash('sha256')
    for await (const piece of (await fetch(`${running.url}${AREA}/files/${answer!.body.id}/content`, { headers: shop.headers })).body as unknown as AsyncIterable<Uint8Array>) hash.update(piece)
    return hash.digest('hex')
  }))
  clearInterval(again)
  expect(saved).toEqual(saved.map((_, n) => digests[n % 2]!))
  const moreAgain = Math.round((most - before) / MB)
  console.log(`saved again: ${moreAgain} MB more at most`)
  expect(moreAgain).toBeLessThan(300)
})

test('killed at a random moment while 50 files come in and runs begin with them: each file is whole, and each case has one run', async () => {
  const cases = Array.from({ length: 50 }, (_, n) => ({ order: `K-${n}`, bytes: paper(300_000 + Math.floor(Math.random() * 3 * MB)), id: '', runId: '', again: 0 }))
  let left = cases.length
  /** Sends one until it has its run, as a program of a company does it: after no answer it asks how much is here, and goes on. */
  const bring = async (one: (typeof cases)[number]): Promise<void> => {
    while (one.id === '' && wrong.length === 0) one.id = (await send('POST', `/files?name=${one.order}.pdf&size=${one.bytes.length}`))?.body.id ?? ''
    while (one.runId === '' && wrong.length === 0) {
      const now = await send('GET', `/files/${one.id}`)
      if (now?.body.state === 'coming') await send('PATCH', `/files/${one.id}?from=${now.body.received}`, one.bytes.subarray(now.body.received, now.body.received + 700_000))
      else if (now) one.runId = (await send('POST', '/workflows/returns/runs', JSON.stringify({ input: { order: one.order, paper: one.id } }), { 'content-type': 'application/json', 'idempotency-key': one.order }))?.body.runId ?? ''
      if (now) continue
      one.again++
      await Bun.sleep(100)
    }
    left--
  }
  const bringing = Promise.all(cases.map(bring))
  let kills = 0
  while (left > 0 && kills < 12) {
    await Bun.sleep(100 + Math.random() * 500)
    if (left === 0) break
    await killAndStart()
    kills++
  }
  await bringing
  expect(wrong).toEqual([])
  expect(kills).toBeGreaterThan(3)
  console.log(`50 files with ${kills} kills of the program, ${cases.reduce((sum, { again }) => sum + again, 0)} questions without an answer`)

  // the last word is the answer to the same request once more
  for (const { order, id, runId } of cases) {
    expect((await send('POST', '/workflows/returns/runs', JSON.stringify({ input: { order, paper: id } }), { 'content-type': 'application/json', 'idempotency-key': order }))?.body).toEqual({ runId, isNew: false })
  }
  const runs = (await t.owner`select id from runs where id = any(${t.owner.array(cases.map(({ runId }) => runId), 'text')})`) as Array<{ id: string }>
  expect(runs.length).toBe(50)
  const given = (await t.owner`select run_id, details from run_events where type = 'file.given' and run_id = any(${t.owner.array(cases.map(({ runId }) => runId), 'text')})`) as Array<{ run_id: string; details: { file: string } }>
  expect(given.map(({ run_id, details }) => `${run_id} ${details.file}`).toSorted()).toEqual(cases.map(({ runId, id }) => `${runId} ${id}`).toSorted())
  for (const { id, bytes } of cases) {
    const answer = await fetch(`${running.url}${AREA}/files/${id}/content`, { headers: shop.headers })
    expect([answer.status, sha256(new Uint8Array(await answer.arrayBuffer()))]).toEqual([200, sha256(bytes)])
  }
})
