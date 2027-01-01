/**
 * How many people without an account can talk with an agent at the same time (#2177), and how many can come within a minute:
 *
 *   BUN_CONFIG_MAX_HTTP_REQUESTS=4000 TEST_DATABASE_URL=postgres://… bun run scripts/measure-visitors.ts [talks] [seconds] [arrivals]
 *
 * It starts the program as a process of its own, with a made-up model that writes 50 words in three seconds. `talks` visitors, each from a network
 * of their own, open the page and write one message after the other, one every `PACE` seconds: 10.5 without it, which is as fast as one person may.
 * They do not begin in the same moment. Each has its line open, as the window does. Then
 * `arrivals` new ones come within a minute, a tenth of them from one network, where a riddle is asked. It prints how long the first word and the
 * whole answer took, what a send cost, what was refused and why, and the memory and the processor of the program.
 *
 * `PROCESSOR=0` gives the program and PostgreSQL this one processor and no other, as the small size of docs/agents/sizing.md has it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import type { Program } from '../src/program.ts'
import { addPerson } from '../src/__tests__/callers.ts'
import { killProcess, startProcess } from '../src/__tests__/own-process.ts'
import { createInstallation } from '../src/__tests__/test-program.ts'
import { lampFiles, LampWorld, lampsIn, openLamps, Visitor } from '../src/__tests__/visitors-world.ts'

const [talks = 100, seconds = 60, arrivals = 500] = process.argv.slice(2).map(Number)
if (Number(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? 256) < (talks + arrivals) * 1.5) throw new Error(`Set BUN_CONFIG_MAX_HTTP_REQUESTS to ${(talks + arrivals) * 2}`)
const processor = process.env.PROCESSOR
/** Six messages in a minute are what one visitor may write. */
const paceMs = Math.max(10.5, Number(process.env.PACE ?? 0)) * 1_000
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0
const of = (times: readonly number[]) => ({ middle: `${quantile(times, 0.5).toFixed(0)} ms`, '95 of 100': `${quantile(times, 0.95).toFixed(0)} ms`, longest: `${quantile(times, 1).toFixed(0)} ms` })
const statusOf = (pid: number): string => readFileSync(`/proc/${pid}/status`, 'utf8')
const parentOf = (pid: number): number => Number(/^PPid:\s+(\d+)/m.exec(statusOf(pid))![1])
const childrenOf = (pid: number): number[] => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).filter((one) => { try { return parentOf(one) === pid } catch { return false } })
const memoryOf = (pid: number): number => Number(/VmRSS:\s+(\d+)/.exec(statusOf(pid))![1]) / 1024
/** Processor time that it has used, in seconds. */
const usedBy = (pid: number): number => { const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' '); return (Number(fields[11]) + Number(fields[12])) / 100 }
const keepOn = (pids: readonly number[], list: string): void => { for (const pid of pids) Bun.spawnSync(['taskset', '-a', '-c', '-p', list, String(pid)]) }

const world = new LampWorld()
/** When the model began to say this answer, by its first word. */
const saidAt = new Map<string, number>()
let answers = 0
world.model.script = () => {
  const name = `Answer${++answers}`
  return { pieces: [() => void saidAt.set(name, performance.now()), `${name} is here now. `, ...Array.from({ length: 50 }, (_, n) => (n % 10 === 0 ? `Word${n} ` : n % 10 === 9 ? `word${n}. ` : `word${n} `))], everyMs: 60 }
}
const WHOLE = /^Answer\d+ is here now\. (?:Word\d0? (?:word\d+ ){8}word\d+\.\s?){5}$/

interface Measured { sends: number[]; pages: number[]; fromModel: number[]; fromSend: number[]; whole: number[]; refused: Record<string, number>; broken: number }
const nothing = (): Measured => ({ sends: [], pages: [], fromModel: [], fromSend: [], whole: [], refused: {}, broken: 0 })
let settings = ''
const t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
const everywhere = `0-${navigator.hardwareConcurrency - 1}`
let database: number[] = []
try {
  const first = await t.start({ fetch: undefined })
  const files = lampFiles()
  const help = new TextDecoder().decode(files.get('agents/help.yaml'))
  files.set('agents/help.yaml', new TextEncoder().encode(help.replace('amount: "0.50"', 'amount: "50.00"').replace('max_turns: 40', 'max_turns: 400')))
  await lampsIn(first, { files })
  const ada = await addPerson(first, 'Ada', { finance: ['administrator'] })
  await openLamps(first, ada, { perVisitor: 1_000, perNetwork: 100_000, dayUsd: '10000' })
  await first.stop()
  const program = await startProcess(t, settings)
  const pid = program.child.pid!
  if (processor !== undefined) {
    const [{ pid: backend }] = (await t.owner`SELECT pg_backend_pid() AS pid`) as [{ pid: number }]
    const postmaster = parentOf(backend)
    database = [postmaster, ...childrenOf(postmaster)]
    keepOn([pid, ...database], processor)
  }
  const at = () => ({ url: program.url }) as Program

  /** One line, as the window reads it. `onText`: the whole text of the newest answer so far. */
  async function follow(visitor: Visitor, talk: string, after: number, onEvent: (event: { type: string; number?: number; from?: number; text?: string }) => boolean): Promise<void> {
    const closing = new AbortController()
    try {
      const response = await fetch(`${program.url}${visitor.here}/talks/${talk}/events?after=${after}`, { headers: { ...visitor.headers, accept: 'text/event-stream' }, signal: closing.signal })
      if (!response.ok) throw new Error(`the line: ${response.status}`)
      const decoder = new TextDecoder()
      let rest = ''
      for await (const bytes of response.body!) {
        const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n')
        rest = lines.pop()!
        for (const line of lines) if (line.startsWith('data: {"type"') && onEvent(JSON.parse(line.slice(6)))) return
      }
    } finally {
      closing.abort()
    }
  }

  /** Says one thing and reads the answer to its end. */
  async function ask(visitor: Visitor, talk: string | null, last: number, into: Measured): Promise<{ talk: string; last: number } | null> {
    const from = performance.now()
    let answer = await visitor.send('How do I change a bulb?', { talk })
    // others of the same network came in the meantime, so a harder riddle is asked
    for (let more = 0; more < 5 && answer.body?.kind === 'riddle'; more++) answer = await visitor.send('How do I change a bulb?', { talk })
    if (answer.status !== 200 || answer.body.talk === undefined) {
      const why = `${answer.status} ${answer.body?.error?.reason ?? answer.body?.error?.code ?? answer.body?.kind}`
      into.refused[why] = (into.refused[why] ?? 0) + 1
      return null
    }
    into.sends.push(performance.now() - from)
    const id = answer.body.talk as string
    let [text, number] = ['', last]
    await follow(visitor, id, last, (event) => {
      if (event.number !== undefined) number = event.number
      if (event.type === 'text') {
        const isFirst = text === ''
        text = text.slice(0, event.from) + event.text
        if (isFirst) {
          into.fromSend.push(performance.now() - from)
          into.fromModel.push(performance.now() - (saidAt.get(/^Answer\d+/.exec(text)?.[0] ?? '') ?? NaN))
        }
      }
      return event.type === 'turn.ended'
    })
    if (WHOLE.test(text)) into.whole.push(performance.now() - from)
    else into.broken++
    return { talk: id, last: number }
  }
  async function open(visitor: Visitor, into: Measured): Promise<void> {
    const from = performance.now()
    const page = await fetch(`${program.url}/talk/finance/help`, { headers: visitor.headers })
    await page.arrayBuffer()
    const look = await visitor.ask('GET')
    if (!page.ok || look.status !== 200) throw new Error(`the page: ${page.status} ${look.status}`)
    into.pages.push(performance.now() - from)
  }

  const [before, began] = [memoryOf(pid), performance.now()]
  let most = before
  const looking = setInterval(() => (most = Math.max(most, memoryOf(pid))), 500)
  const show = (name: string, into: Measured, took: number, used: number, more: object = {}) => console.log(JSON.stringify({
    what: name, ...more, answers: into.whole.length, 'not whole': into.broken, refused: into.refused, 'page and look': of(into.pages), 'a message is taken': of(into.sends),
    'first word after the send': of(into.fromSend), 'first word after the model said it': of(into.fromModel), 'whole answer, of which the model takes 3 seconds': of(into.whole),
    memory: `${before.toFixed(0)} MB before, ${most.toFixed(0)} MB at most`, 'one processor, busy': `${((used / took) * 100).toFixed(0)} %`,
  }, null, 2))

  const steady = nothing()
  let busy = usedBy(pid)
  await Promise.all(Array.from({ length: talks }, async (_, n) => {
    await Bun.sleep((n / talks) * paceMs)
    const visitor = new Visitor(at, { network: `10.1.${n >> 8}.${n & 255}` })
    await open(visitor, steady)
    let now = null as { talk: string; last: number } | null
    for (const end = began + seconds * 1_000; performance.now() < end; ) {
      const from = performance.now()
      now = (await ask(visitor, now?.talk ?? null, now?.last ?? 0, steady)) ?? now
      await Bun.sleep(Math.max(0, paceMs - (performance.now() - from)))
    }
  }))
  show('talks at the same time', steady, (performance.now() - began) / 1_000, usedBy(pid) - busy, { talks })

  if (arrivals > 0) {
    const rush = nothing()
    busy = usedBy(pid)
    const from = performance.now()
    let isOut = 0
    await Promise.all(Array.from({ length: arrivals }, async (_, n) => {
      await Bun.sleep((n / arrivals) * 60_000)
      const visitor = new Visitor(at, { network: n % 10 === 0 ? '10.9.9.9' : `10.2.${n >> 8}.${n & 255}` })
      await open(visitor, rush)
      await ask(visitor, null, 0, rush)
      isOut++
    }))
    show('new visitors within a minute', rush, (performance.now() - from) / 1_000, usedBy(pid) - busy, { arrivals, answered: isOut })
  }
  clearInterval(looking)
  await killProcess(program, 'SIGTERM')
} finally {
  if (database.length > 0) keepOn([database[0]!, ...childrenOf(database[0]!)], everywhere)
  await t.drop()
  await world.stop()
}
