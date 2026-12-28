/**
 * 50 letters with personal data while the program is killed again and again (SAF-3): the real program as a process of its own, and the small
 * process beside it that looks for names. Each letter goes out once, with the name and the address of whoever wrote it, and neither the model
 * nor a table ever has a name.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { LETTER_FILES, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, type LogLine, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)
const AREA = '/api/v1/areas/finance'
const LETTERS = 50
const FIRST = ['Magdalena', 'Oliver', 'Chiara', 'Tobias', 'Eleanor']
const FAMILY = ['Hollerbach', 'Whitcombe', 'Zimmermann', 'Fernández', 'Lefebvre', 'Kowalczyk', 'Brandstetter', 'Ashworth', 'Moreau', 'Steinbrück']
/** Fifty people, no two with the same name. */
const nameOf = (i: number) => `${FIRST[i % 5]} ${FAMILY[Math.floor(i / 5) % 10]}`
const addressOf = (i: number) => `Lindenstraße ${i + 1}, 10117 Berlin`
const letterOf = (i: number) => `Good morning,\n\nMy name is ${nameOf(i)}. I was born on 9 November ${1940 + i}. I live at ${addressOf(i)}.\nPlease send my contract to my new address.\n\n${nameOf(i)}`

let settings = ''
let t: TestInstallation
let model: ScriptedModelServer
let office: Bun.Server<undefined>
let otto: TestCaller
let lea: TestCaller
/** What the post office was given, each letter in its order. */
const given: Array<{ number: string; body: JsonObject }> = []
/** Everything that the model was sent. */
const heard: string[] = []
const children: Bun.Subprocess[] = []

const HIDES = '{ name: hide, address: hide, birth_date: hide }'
beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => (heard.push(JSON.stringify(asked)), writesBack(asked))
  office = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const number = decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)!)
      if (request.method === 'GET') {
        const letter = given.find((one) => one.number === number)
        return letter ? Response.json({ number, ...letter.body }) : Response.json({ error: 'There is no such letter.' }, { status: 404 })
      }
      given.push({ number, body: (await request.json()) as JsonObject })
      // long enough for a kill between the letter and the answer to it
      await Bun.sleep(40)
      return Response.json({})
    },
  })
  t = await createInstallation(
    (text) =>
      (settings = `${text.replace('    roles:\n', `    content:\n      places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} }\n    connections:\n      post: { kind: http, settings: { url: "${office.url.origin}", sign_in: none } }\n    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
`),
  )
  // what an administrator does once, in a program that ends before the first letter comes
  const program = await t.start({ env: t.env })
  await activate(program, LETTER_FILES)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await program.runtime.identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
  await program.stop()
})
afterAll(async () => {
  for (const child of children) child.kill('SIGKILL')
  await t?.drop()
  await model?.stop()
  await office?.stop(true)
})

/** `nexgile-agents run`, as an administrator starts it. */
async function start() {
  const path = join(t.folder, 'runtime.yaml')
  await writeFile(path, `${settings}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env }, stdout: 'pipe', stderr: 'inherit' })
  children.push(child)
  const lines: LogLine[] = []
  void (async () => {
    let rest = ''
    for await (const chunk of child.stdout) {
      const parts = (rest + new TextDecoder().decode(chunk)).split('\n')
      rest = parts.pop()!
      lines.push(...parts.map((line) => JSON.parse(line) as LogLine))
    }
  })()
  const listening = () => lines.find(({ event }) => event === 'listening')
  await until('the program listens', () => child.exitCode !== null || listening() !== undefined, 30_000)
  if (!listening()) throw new Error(`It ended: ${JSON.stringify(lines.slice(-3))}`)
  return { child, lines, url: `http://127.0.0.1:${listening()!.port}` }
}
type Running = Awaited<ReturnType<typeof start>>

/** The answer, or null when the program was killed meanwhile. */
const ask = async ({ url }: Running, who: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url } as Program, who, method, `${AREA}${path}`, body).catch(() => null)
/** The process that looks for names, when it runs. */
const finderOf = ({ child }: Running): number[] => {
  const { stdout } = Bun.spawnSync(['pgrep', '-P', String(child.pid), '-f', 'worker.ts'])
  return stdout.toString().split('\n').filter(Boolean).map(Number)
}
const isThere = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('50 letters, and the program is killed at random moments: each goes out once with the right name, and no name stays anywhere', async () => {
  const seed = Number(process.env.KILLED_SEED ?? 2035)
  let state = seed
  const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
  const runs = new Map<string, string>()
  const finders = new Set<number>()
  let findersKilled = 0
  /** How many letters were on their way at each kill. */
  const lost: number[] = []
  const done = new Set<string>()

  /** Whatever a person and the starts of letters do while the program lives. */
  async function work(program: Running, isOver: () => boolean): Promise<void> {
    while (!isOver()) {
      // the same letter comes again until somebody has heard that it is in: its number is the case
      const next = Array.from({ length: LETTERS }, (_, i) => i).filter((i) => !runs.has(`L-${i}`)).slice(0, 6)
      await Promise.all(
        next.map(async (i) => {
          const answer = await callProgram({ url: program.url } as Program, otto, 'POST', `${AREA}/workflows/reply/runs`, { input: { number: `L-${i}`, letter: letterOf(i) } }, { 'idempotency-key': `letter ${i}` }).catch(() => null)
          if (answer && answer.status < 300) runs.set(`L-${i}`, answer.body.runId)
          else if (answer) expect([i, answer.status, answer.body.error]).toEqual([i, 503, expect.anything()])
        }),
      )
      const inbox = await ask(program, lea, 'GET', '/inbox')
      for (const { id } of (inbox?.body.entries ?? []) as Array<{ id: string }>) {
        await ask(program, lea, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
      }
      for (const run of runs.values()) if (!done.has(run) && (await ask(program, otto, 'GET', `/runs/${run}`))?.body.state === 'done') done.add(run)
      await Bun.sleep(20)
    }
  }

  // First each program gets new letters, and dies soon in the middle of them. Then what stayed behind is taken over, which a program does
  // when it has not heard of the one before for ten seconds, and in the middle of that it dies too
  const lives = [...Array.from({ length: 7 }, () => 150 + random() * 1_300), 10_200 + random() * 1_500, 10_200 + random() * 1_500]
  for (const life of lives) {
    const program = await start()
    let isOver = false
    const working = work(program, () => isOver)
    await Bun.sleep(life)
    const pids = finderOf(program)
    for (const pid of pids) finders.add(pid)
    // sometimes the small process alone dies first, and the program goes on for a moment
    if (random() < 0.5) {
      for (const pid of pids) process.kill(pid, 'SIGKILL')
      findersKilled += pids.length
      await Bun.sleep(random() * 600)
    }
    program.child.kill('SIGKILL')
    await program.child.exited
    isOver = true
    await working
    lost.push(runs.size - done.size)
  }

  // now it stays, and everything comes to its end
  const program = await start()
  let isOver = false
  const working = work(program, () => isOver)
  await until('all runs are over', () => done.size === LETTERS, 90_000)
  isOver = true
  await working
  for (const pid of finderOf(program)) finders.add(pid)

  console.log(`seed ${seed}: the program was killed ${lives.length} times with ${lost.join(', ')} letters on their way, the process that looks for names ${findersKilled} times before it; ${heard.length} calls of the model for ${LETTERS} letters`)
  expect(Math.max(...lost)).toBeGreaterThan(20)
  expect(finders.size).toBeGreaterThan(3)
  // each once, and to the right person
  expect(given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { number, body } of given) {
    const i = Number(number.slice(2))
    expect(body).toEqual({ to: nameOf(i), address: addressOf(i), born: `9 November ${1940 + i}`, text: `Dear ${nameOf(i)},\n\nwe have changed your address to ${addressOf(i)}.\n\nYour service` })
  }

  const secrets = [...FAMILY, 'Lindenstraße', '9 November']
  const holdsNone = (what: string, text: string) => expect([what, secrets.filter((secret) => text.includes(secret))]).toEqual([what, []])
  for (const one of heard) holdsNone('the model', one)
  holdsNone('the log', JSON.stringify(program.lines))
  const tables = (await t.owner`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%'`) as Array<{ schema: string; name: string }>
  for (const { schema, name } of tables) {
    const rows = (await t.owner.unsafe(`select to_jsonb(x)::text as row from "${schema}"."${name}" x`)) as Array<{ row: string }>
    for (const { row } of rows) {
      holdsNone(name, row)
      for (const [bytes] of row.matchAll(/(?<=\\\\x)[0-9a-f]{20,}/g)) holdsNone(name, Buffer.from(bytes, 'hex').toString('utf8'))
    }
  }

  // nothing stays behind of a program that was killed, and of one that ends
  program.child.kill('SIGTERM')
  await program.child.exited
  await until('no process that looks for names is left', () => ![...finders].some(isThere), 10_000)
})
