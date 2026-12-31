/**
 * Questions about tables (DAT-5) in the real program, as processes of their own: they are killed at random places while fifty people ask, two of them work at
 * once, and then the tables go away in the middle of an answer, and the database of the program. Each question has one answer with the right lines, and what
 * the record says about it is there once.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Figures, FIGURES, figuresIn } from './figures-world.ts'
import { wordsOf } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

/** `edit`: the files of the package, for tables that lie elsewhere than in PostgreSQL. */
export function killedWhileAsked(name: string, open: () => Promise<Figures>, edit?: (path: string, text: string) => string): void {
  describe(name, () => {
    let world: Figures
    let settings = ''
    let t: TestInstallation
    /** To the tables, and to the database of the program. */
    let tables: Proxy
    let line: Proxy
    let people: { caller: TestCaller; region: string }[]
    const running = new Set<OwnProcess>()

    /** An order more for each question, so that no two have the same answer. */
    const REGIONS = ['DE', 'AT']
    const above = (n: number): number => n * 40
    const countOf = (region: string, n: number): string => String(world.rows.order.filter((row) => row.region === region && Number(row.net_amount) > above(n)).length)

    beforeAll(async () => {
      world = await open()
      // the model asks, and then says the figure that it was told
      world.desk.script = ({ asked, answers }) => {
        const more = Number(/above (\d+)/.exec(asked.at(-1)!)![1])
        if (answers.length === 0) return { tool: 'ask-figures', input: { query: `select count(*) as orders from order where net_amount > ${more}` } }
        return `There are ${/^\["(\d+)"\]$/m.exec(answers.at(-1)!)?.[1] ?? answers.at(-1)} orders above ${more}.`
      }
      tables = await startProxy(world.address, Buffer.from('no statement has these words'))
      t = await createInstallation((text) => (settings = world.settings(text)
        .replace(/(system: \w+, host: )"[^"]+", port: \d+/, (_, before: string) => `${before}"127.0.0.1", port: ${tables.port}`)
        .replace('https://sign-in.example.com', `${world.desk.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')))
      Object.assign(t.env, world.env)
      const program = await t.start({ fetch: undefined, env: world.env })
      await figuresIn(program, { from: '2025-01-01', ...(edit && { edit }) })
      people = await Promise.all(Array.from({ length: 10 }, async (_, n) => ({ caller: await addPerson(program, `Person ${n}`, { finance: [`sales-${REGIONS[n % 2]!.toLowerCase()}`] }), region: REGIONS[n % 2]! })))
      await program.stop()
      const database = new URL(t.env.DB_URL!)
      line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
      database.host = `127.0.0.1:${line.port}`
      t.env.DB_URL = database.href
    }, 90_000)
    afterAll(async () => {
      killAll()
      await line?.close()
      await tables?.close()
      await t?.drop()
      await world?.stop()
    })

    async function start(): Promise<OwnProcess> {
      const program = await startProcess(t, settings)
      running.add(program)
      return program
    }
    async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
      running.delete(program)
      await killProcess(program, signal)
    }
    /** As a browser asks: the same request with the same key, until somebody answers it. */
    async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
      const key = crypto.randomUUID()
      for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
        const program = [...running][Math.floor(Math.random() * running.size)]
        const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
        if (!answer || answer.status >= 500) continue
        if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
        return answer.body
      }
      throw new Error(`Nobody has answered ${method} ${path}`)
    }
    /** Asks, waits for the whole answer, and looks at the lines under it. */
    async function askFigures(n: number): Promise<{ said: string; state: string; rows: string[][]; right: string }> {
      const { caller, region } = people[n % people.length]!
      const { conversation } = await ask(caller, 'POST', '/conversations', { ...FIGURES, text: `How many orders are above ${above(n)}?` })
      for (const last = Date.now() + 90_000; ; await Bun.sleep(100)) {
        const { messages } = await ask(caller, 'GET', `/conversations/${conversation}/messages?after=0&limit=100`)
        const answer = messages.at(-1)
        if (messages.length === 2 && !['in_line', 'works', 'waits', 'held'].includes(answer.state)) {
          const tools = answer.parts.filter(({ kind }: { kind: string }) => kind === 'tool')
          expect(tools).toHaveLength(1)
          const seen = await ask(caller, 'GET', `/conversations/${conversation}/tools/${tools[0].id}`)
          return { said: wordsOf(answer) ?? '', state: answer.state, rows: seen.data?.rows, right: countOf(region, n) }
        }
        if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(answer)}`)
      }
    }
    const isRight = (n: number, { said, state, rows, right }: Awaited<ReturnType<typeof askFigures>>): void =>
      expect({ n, state, said, rows }).toEqual({ n, state: 'answered', said: `There are ${right} orders above ${above(n)}.`, rows: [[right]] })

    test('two programs are killed at random places while fifty questions are asked: each has one answer with the lines of the person who asked', async () => {
      const calm = Date.now() + 15_000
      let falls = 0
      const loops = Array.from({ length: 2 }, async (_, at) => {
        await Bun.sleep(at * 700)
        for (let program = await start(); ; program = await start()) {
          await Bun.sleep(200 + Math.random() * 1_500)
          if (Date.now() > calm && falls > 5) return program
          falls++
          await end(program, 'SIGKILL')
        }
      })
      try {
        const answers = await Promise.all(Array.from({ length: 50 }, async (_, n) => {
          await Bun.sleep(Math.random() * 12_000)
          return askFigures(n)
        }))
        for (const [n, answer] of answers.entries()) isRight(n, answer)
      } finally {
        for (const program of await Promise.all(loops)) await end(program, 'SIGTERM')
      }
      expect(falls).toBeGreaterThan(5)
      const [{ runs, asked }] = (await t.owner`
        select count(distinct run_id)::int as runs, count(*)::int as asked from run_events where type = 'database.asked'`) as [{ runs: number; asked: number }]
      expect(runs).toBe(50)
      // a read may run once more after its program fell, and never without a line in the record
      expect(asked).toBeGreaterThanOrEqual(50)
      expect(await t.owner`select run_id, count(*)::int as n from run_events where type = 'action.done' group by run_id having count(*) > 1`).toHaveLength(0)
    })

    test('the tables are away for ten seconds: the question waits for them and is answered, and the program works on', async () => {
      const program = await start()
      isRight(3, await askFigures(3))
      await tables.fault('not_reachable')
      const waits = askFigures(4)
      await Bun.sleep(10_000)
      await tables.fault('none')
      isRight(4, await waits)
      isRight(5, await askFigures(5))
      await end(program, 'SIGTERM')
    })

    test('the database of the program is away for 30 seconds while the question waits for its answer: it goes on by itself, and is answered once', async () => {
      const program = await start()
      const { caller, region } = people[0]!
      const { conversation } = await ask(caller, 'POST', '/conversations', { ...FIGURES, text: `How many orders are above ${above(10)}?` })
      await line.fault('not_reachable')
      await Bun.sleep(30_000)
      await line.fault('none')
      for (const last = Date.now() + 60_000; ; await Bun.sleep(200)) {
        const { messages } = await ask(caller, 'GET', `/conversations/${conversation}/messages?after=0&limit=100`)
        if (messages.at(-1).state === 'answered') {
          expect(messages.map(wordsOf)).toEqual([`How many orders are above ${above(10)}?`, `There are ${countOf(region, 10)} orders above ${above(10)}.`])
          break
        }
        if (Date.now() > last) throw new Error(JSON.stringify(messages.at(-1)))
      }
      await end(program, 'SIGTERM')
    })
  })
}
