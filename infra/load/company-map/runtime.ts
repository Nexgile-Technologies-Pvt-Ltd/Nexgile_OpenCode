/**
 * How large the machine of a customer's own Runtime has to be for questions over several systems (PRV-4, #2479): the real program, with the five systems of Lumina Lamps, an agent, and people who ask
 * it. The model is made up and answers at once, so every second here is one of the Runtime, of the closed processes that put the rows together, or of the systems (docs/agents/sizing.md).
 *
 *   TEST_DATABASE_URL=postgres://… COMPANY_MAP_PROCESSORS=0-1 bun infra/load/company-map/runtime.ts --people=10,50 --seconds=120 --size=full --out=runtime.json
 */
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { SQL } from 'bun'
import { textWithPartsHere } from '../../../apps/agent-runtime/src/__tests__/all-parts.ts'
import { LampsWorld, lampsClock, lampsIn } from '../../../apps/agent-runtime/src/__tests__/lamps-world.ts'
import { addPerson } from '../../../apps/agent-runtime/src/__tests__/callers.ts'
import { Talker } from '../../../apps/agent-runtime/src/__tests__/helpdesk.ts'
import { createInstallation } from '../../../apps/agent-runtime/src/__tests__/test-program.ts'
import type { Program } from '../../../apps/agent-runtime/src/program.ts'
import { LAMPS } from '../../dev/company/agent.ts'
import { askedQuestions } from '../../dev/company/asked.ts'
import { readQuestions } from '../../dev/company/questions.ts'
import { ProcessorSeconds, type Usage, usageOf } from '../agents/measure.ts'
import { type Times, timesOf } from '../specs/measure.ts'
import { together } from '../cowork/world.ts'
import { closedProcesses } from './troubles.ts'

const MB = 1024 * 1024

export interface WithPeople {
  people: number
  seconds: number
  answers: number
  /** What somebody got in place of the answer that they got when nobody else asked. */
  wrong: string[]
  /** Milliseconds from the question to the answer, by how many systems it needs. */
  one: Times
  two: Times
  three: Times
  /** The most at one moment. `closed`: how many processes that put rows together, and the memory of all of them. */
  memoryMb: number
  closed: number
  closedMb: number
  /** On average. */
  processors: { program: number; closed: number }
  /** To the systems, over all five of them. */
  connections: number
}
export interface RuntimeRun {
  size: 'small' | 'full'
  processors: string | null
  questions: number
  atRestMb: number
  runs: WithPeople[]
  /** Processes that put rows together and are there when the Runtime has ended. */
  left: number
}

interface Ready { query: string; sources: number; rows: string }

export async function measureRuntime({ people, seconds, size, ofEach = 6, processors = null, log = () => undefined }: {
  people: readonly number[]; seconds: number; size: 'small' | 'full'; ofEach?: number; processors?: string | null; log?: (line: string) => void
}): Promise<RuntimeRun> {
  const world = await LampsWorld.open({ size })
  log(`the made-up company with its five systems (${size})`)
  // somebody asks many more questions here than in a day of work
  const rich = { from: '{ input: "3.00", output: "15.00" }', to: '{ input: "0.00", output: "0.00" }' }
  let settings = ''
  const t = await createInstallation((text) => (settings = world.settings(text).replace(rich.from, rich.to)))
  let child: Bun.Subprocess | null = null
  const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 2 })
  try {
    const first = await t.start({ fetch: world.desk.fetch, clock: lampsClock(), env: world.env })
    await lampsIn(first)
    let url = ''
    const askers = await Promise.all(Array.from({ length: Math.max(...people) }, async (_, n) => {
      const person = await addPerson(first, `Person ${n}`, { finance: ['staff'] }, { endsAt: new Date(lampsClock().now().getTime() + 30 * 86_400_000) })
      // they ask the program that is measured, which begins when this one has ended
      return new Talker(() => ({ url }) as Program, person, 'finance', { package: LAMPS.package, agent: LAMPS.agent })
    }))
    await first.stop()

    const path = join(t.folder, 'runtime.yaml')
    await writeFile(path, `${textWithPartsHere(settings)}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
    child = Bun.spawn([...(processors ? ['taskset', '-c', processors] : []), process.execPath, resolve(import.meta.dir, '../../../apps/agent-runtime/src/main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env, ...world.env }, stdout: 'pipe', stderr: 'inherit' })
    url = await listening(child)
    log('the Runtime listens')

    const ready = await learn(world, askers[0]!, ofEach, log)
    const atRestMb = Math.round(usageOf(child.pid)!.memoryBytes / MB)
    const runs: WithPeople[] = []
    for (const many of people) {
      const run = await withPeople({ askers: askers.slice(0, many), ready, seconds, pid: child.pid, admin, world })
      log(JSON.stringify(run))
      runs.push(run)
    }
    const last = ofChild(child.pid).map(({ pid }) => pid)
    child.kill('SIGTERM')
    await child.exited
    return { size, processors, questions: ready.length, atRestMb, runs, left: closedProcesses().filter(({ pid }) => last.includes(pid)).length }
  } finally {
    child?.kill('SIGTERM')
    await child?.exited
    await t.drop()
    await world.stop()
    await admin.close()
  }
}

async function listening(child: Bun.Subprocess): Promise<string> {
  const told: string[] = []
  return new Promise((resolve, reject) => {
    void (async () => {
      let rest = ''
      for await (const chunk of child.stdout as ReadableStream<Uint8Array>) {
        const lines = (rest + new TextDecoder().decode(chunk)).split('\n')
        rest = lines.pop()!
        for (const line of lines) {
          const { event, port } = JSON.parse(line) as { event?: string; port?: number }
          if (told.length < 40) told.push(line)
          if (event === 'listening') resolve(`http://127.0.0.1:${port}`)
        }
      }
      reject(new Error(`The Runtime ended: ${told.slice(-3).join('\n')}`))
    })()
  })
}

/** What the agent found with this query, as one text. Throws when there is no answer. */
async function asks(who: Talker, query: string): Promise<{ rows: string; ms: number }> {
  const from = performance.now()
  const talk = await who.begin(`Ask exactly: ${query}`)
  const answer = await who.answer(talk, undefined, 120_000)
  const ms = performance.now() - from
  const tool = (answer.parts as Array<{ kind: string; id: string | null }>).find(({ kind }) => kind === 'tool')
  if (answer.state !== 'answered' || !tool?.id) throw new Error(`${answer.state} ${JSON.stringify(answer.parts).slice(0, 900)}`)
  const { data } = (await who.ask('GET', `/conversations/${talk.conversation}/tools/${tool.id}`)).body as { data: { rows?: unknown[][] } }
  if (!data?.rows) throw new Error(`no rows: ${JSON.stringify(answer.parts).slice(0, 900)}`)
  return { rows: JSON.stringify(data.rows.map((row) => JSON.stringify(row)).sort()), ms }
}

/** Questions that one query answers, and what the systems say to them when nobody else asks. That this is right, `infra/dev/company/__tests__/both-worlds.integration.ts` tests. */
async function learn(world: LampsWorld, who: Talker, ofEach: number, log: (line: string) => void): Promise<Ready[]> {
  const asked = askedQuestions(world.company)
  const ready: Ready[] = []
  for (const many of [1, 2, 3]) {
    const some = readQuestions().filter(({ id, sources }) => Math.min(sources.length, 3) === many && asked.get(id)?.queries.length === 1)
    let found = 0
    for (const { id, sources } of some) {
      if (found === ofEach) break
      const [query] = asked.get(id)!.queries
      try {
        ready.push({ query: query!, sources: Math.min(sources.length, 3), rows: (await asks(who, query!)).rows })
        found += 1
      } catch (error) {
        log(`${id} is left out: ${(error as Error).message.slice(0, 700)}`)
      }
    }
  }
  return ready
}

/** The closed processes that one program began. */
const ofChild = (program: number): Array<{ pid: number; usage: Usage | null }> =>
  closedProcesses().filter(({ parent }) => parent === program).map(({ pid }) => ({ pid, usage: usageOf(pid) }))

async function withPeople({ askers, ready, seconds, pid, admin, world }: { askers: readonly Talker[]; ready: readonly Ready[]; seconds: number; pid: number; admin: SQL; world: LampsWorld }): Promise<WithPeople> {
  const times: Record<1 | 2 | 3, number[]> = { 1: [], 2: [], 3: [] }
  const wrong: string[] = []
  const program = new ProcessorSeconds()
  const closed = new ProcessorSeconds()
  const most = { memoryMb: 0, closed: 0, closedMb: 0, connections: 0 }
  let isOver = false
  const look = async (): Promise<void> => {
    const usage = usageOf(pid)
    const children = ofChild(pid)
    program.look([[pid, usage]])
    closed.look(children.map((one) => [one.pid, one.usage] as const))
    const [row] = await admin`select count(*)::int as n from pg_stat_activity where usename = any(${`{${['crm', 'erp', 'support', 'warehouse', 'salesforce'].map((system) => world.login(system as never)).join(',')}}`}::name[])` as [{ n: number }]
    most.memoryMb = Math.max(most.memoryMb, Math.round((usage?.memoryBytes ?? 0) / MB))
    most.closed = Math.max(most.closed, children.length)
    most.closedMb = Math.max(most.closedMb, Math.round(children.reduce((sum, one) => sum + (one.usage?.memoryBytes ?? 0), 0) / MB))
    most.connections = Math.max(most.connections, row.n)
  }
  const looks = (async () => { for (; !isOver; await Bun.sleep(500)) await look() })()
  const from = performance.now()
  const until = from + seconds * 1_000
  await together(askers.map((who, n) => ({ who, n })), askers.length, async ({ who, n }) => {
    await Bun.sleep(Math.random() * 5_000)
    for (let turn = n; performance.now() < until; turn++) {
      const question = ready[turn % ready.length]!
      try {
        const { rows, ms } = await asks(who, question.query)
        times[question.sources as 1].push(ms)
        if (rows !== question.rows) wrong.push(`another answer to ${question.query.slice(0, 120)}`)
      } catch (error) {
        wrong.push((error as Error).message.slice(0, 300))
      }
      // they read it
      await Bun.sleep(3_000 + Math.random() * 4_000)
    }
  })
  isOver = true
  await looks
  const took = (performance.now() - from) / 1_000
  const share = (of: ProcessorSeconds): number => Math.round((of.sum() / took) * 100) / 100
  return {
    people: askers.length, seconds: Math.round(took), answers: times[1].length + times[2].length + times[3].length, wrong,
    one: timesOf(times[1]), two: timesOf(times[2]), three: timesOf(times[3]),
    ...most, processors: { program: share(program), closed: share(closed) },
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { people: { type: 'string', default: '10,50' }, seconds: { type: 'string', default: '120' }, size: { type: 'string', default: 'full' }, out: { type: 'string' } } })
  const run = await measureRuntime({
    people: values.people.split(',').map(Number), seconds: Number(values.seconds), size: values.size as 'small' | 'full', processors: process.env.COMPANY_MAP_PROCESSORS ?? null, log: (line) => console.log(line),
  })
  if (values.out) await writeFile(values.out, `${JSON.stringify(run, null, 2)}\n`)
  process.exit(0)
}
