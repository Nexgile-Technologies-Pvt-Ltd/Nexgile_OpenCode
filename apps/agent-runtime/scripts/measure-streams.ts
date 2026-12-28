/**
 * How many pages can read answers at one program while they are written (#1984), and what they cost it:
 *
 *   BUN_CONFIG_MAX_HTTP_REQUESTS=4000 TEST_DATABASE_URL=postgres://… bun run scripts/measure-streams.ts [pages] [seconds]
 *
 * It starts the program as a process of its own with a made-up model, opens 1,000 pages of 50 people, and lets the agents answer for two
 * minutes. That is 200 conversations at once, each read by five pages. Meanwhile somebody who runs the area works in the Console, and one more
 * person opens their conversations. Then it prints the memory of the program before and during that, how long the first word needs from the model
 * to a page, how many pages have not seen the whole of every answer, and how long the pages of the Console wait for what they show.
 */
import { readFileSync } from 'node:fs'
import type { Program } from '../src/program.ts'
import { addPerson } from '../src/__tests__/callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker } from '../src/__tests__/helpdesk.ts'
import { killProcess, startProcess } from '../src/__tests__/own-process.ts'
import { createInstallation } from '../src/__tests__/test-program.ts'

const [pages = 1_000, seconds = 120] = process.argv.slice(2).map(Number)
// the pages are in this process, and Bun has 256 requests on their way at most when nobody says more
if (Number(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? 256) < pages * 1.5) throw new Error(`Set BUN_CONFIG_MAX_HTTP_REQUESTS to ${pages * 2}`)
const PEOPLE = Math.ceil(pages / 20)
/** Pages on the same conversation. */
const TOGETHER = 5
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0

/** One page. It keeps little, so that a thousand of them do not slow down what is measured. */
class Page {
  text = ''
  last = 0
  whole = 0
  holes = 0
  isOpen = false
  private readonly closing = new AbortController()

  constructor(private readonly url: string, private readonly headers: Record<string, string>) {}

  async open(onAnswer: (name: string) => void): Promise<number> {
    const response = await fetch(this.url, { headers: { ...this.headers, accept: 'text/event-stream' }, signal: this.closing.signal })
    this.isOpen = response.ok
    void this.read(response.body!, onAnswer).catch(() => {}).finally(() => (this.isOpen = false))
    return response.status
  }
  close = (): void => this.closing.abort()

  private async read(body: ReadableStream<Uint8Array>, onAnswer: (name: string) => void): Promise<void> {
    const decoder = new TextDecoder()
    let rest = ''
    for await (const bytes of body) {
      const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data: {"type"')) continue
        const event = JSON.parse(line.slice(6)) as { type: string; number?: number; from: number; text: string }
        if (event.number !== undefined) {
          if (event.number <= this.last) this.holes++
          this.last = event.number
        }
        if (event.type === 'text') {
          if (event.from > this.text.length) this.holes++
          const isFirst = this.text === ''
          this.text = this.text.slice(0, event.from) + event.text
          if (isFirst) onAnswer(/^Answer\d+/.exec(this.text)?.[0] ?? '')
        }
        if (event.type === 'turn.ended') {
          if (/^Answer\d+ (?:word\d+ ){49}word49$/.test(this.text)) this.whole++
          else this.holes++
          this.text = ''
        }
      }
    }
  }
}

const world = new HelpdeskWorld()
/** When the model began to say this answer, by its first word. */
const saidAt = new Map<string, number>()
let answers = 0
world.script = () => {
  const name = `Answer${++answers}`
  return { pieces: [() => void saidAt.set(name, performance.now()), `${name} `, ...Array.from({ length: 50 }, (_, n) => `word${n} `)], everyMs: 60 }
}
let settings = ''
const t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
try {
  const first = await t.start({ fetch: undefined })
  await helpdeskIn(first, { change: { 'agents/refunds.yaml': ['max_turns: 100', 'max_turns: 1000'] } })
  const operator = await addPerson(first, 'Who runs it', { finance: ['operator', 'employee'] })
  const people = await Promise.all(Array.from({ length: PEOPLE }, (_, n) => addPerson(first, `Person ${n}`, { finance: ['employee'] })))
  await first.stop()
  const program = await startProcess(t, settings)
  const at = () => ({ url: program.url }) as Program
  const memory = (): number => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${program.child.pid}/status`, 'utf8'))![1]) / 1024
  const talkers = people.map((who) => new Talker(at, who))
  /** Each person has as many conversations as they need for twenty pages. */
  const talks = await Promise.all(Array.from({ length: pages / TOGETHER }, async (_, n) => {
    const talker = talkers[n % PEOPLE]!
    const took = await talker.begin('The first one')
    await talker.answer(took, undefined, 60_000)
    const { events } = (await talker.ask('GET', `/conversations/${took.conversation}/messages`)).body
    return { talker, took, events }
  }))
  await Bun.sleep(5_000)
  const before = memory()

  const firstWords: number[] = []
  const windows = talks.map(({ talker, took, events }) => Array.from({ length: TOGETHER }, () => new Page(`${program.url}/api/v1/areas/finance/conversations/${took.conversation}/events?after=${events}`, talker.who.headers)))
  const all = windows.flat()
  const statuses = await Promise.all(all.map((page) => page.open((name) => void firstWords.push(performance.now() - (saidAt.get(name) ?? NaN)))))
  const opened = statuses.filter((status) => status === 200).length
  await Bun.sleep(2_000)
  const waiting = memory()
  let most = waiting
  const looking = setInterval(() => (most = Math.max(most, memory())), 500)
  const began = performance.now()
  let asked = 0
  /** What the pages of the Console ask for: how long each waited for it, and what was not answered. */
  const waits = new Map<string, number[]>()
  const refused: string[] = []
  const inConsole = async (who: { headers: Record<string, string> }, paths: readonly string[]): Promise<void> => {
    for (let n = 0; performance.now() < began + seconds * 1_000; n++) {
      const [path, from] = [paths[n % paths.length]!, performance.now()]
      const response = await fetch(`${program.url}/api/v1${path}`, { headers: who.headers })
      await response.arrayBuffer()
      const name = path.replace(/[0-9a-f-]{36}/, '<id>')
      waits.set(name, [...(waits.get(name) ?? []), performance.now() - from])
      if (!response.ok) refused.push(`${response.status} ${name}`)
      await Bun.sleep(200)
    }
  }
  const area = '/areas/finance'
  const looks = [
    inConsole(operator, ['/me', `${area}/runs?limit=50`, `${area}/inbox`, `${area}/inbox/count`, `${area}/agents`, `${area}/costs`, `${area}/all-conversations`]),
    inConsole(people[0]!, ['/me', `${area}/chat-agents`, `${area}/conversations`, `${area}/conversations/${talks[0]!.took.conversation}/messages`]),
  ]
  await Promise.all(talks.map(async ({ talker, took }, n) => {
    await Bun.sleep((n / talks.length) * 8_000)
    for (let count = 1; performance.now() < began + seconds * 1_000; count++) {
      await talker.send(took, 'And the next one?')
      asked++
      for (const end = performance.now() + 60_000; windows[n]!.some((page) => page.isOpen && page.whole + page.holes < count) && performance.now() < end; ) await Bun.sleep(50)
      await Bun.sleep(4_000)
    }
  }))
  clearInterval(looking)
  await Promise.all(looks)
  const asks = [...waits.values()].flat()
  const megabytes = (n: number) => `${n.toFixed(0)} MB`
  console.log(JSON.stringify({
    pages: opened, seconds: Math.round((performance.now() - began) / 1_000), answers: asked, before: megabytes(before), 'with the pages': megabytes(waiting), 'at most': megabytes(most), more: megabytes(most - before),
    'first word, middle': `${quantile(firstWords, 0.5).toFixed(0)} ms`, 'first word, 95 of 100': `${quantile(firstWords, 0.95).toFixed(0)} ms`, holes: all.reduce((sum, { holes }) => sum + holes, 0), 'answers seen whole': all.reduce((sum, { whole }) => sum + whole, 0), 'to be seen': asked * TOGETHER, 'pages cut off': all.filter(({ isOpen }) => !isOpen).length,
    'asked by the Console': asks.length, 'not answered': refused, 'Console, middle': `${quantile(asks, 0.5).toFixed(0)} ms`, 'Console, 95 of 100': `${quantile(asks, 0.95).toFixed(0)} ms`,
    'the slowest, 95 of 100': Object.fromEntries([...waits].map(([name, times]) => [name, Math.round(quantile(times, 0.95))] as const).toSorted(([, a], [, b]) => b - a).slice(0, 4)),
  }, null, 2))
  for (const page of all) page.close()
  await killProcess(program, 'SIGTERM')
} finally {
  await t.drop()
  await world.stop()
}
