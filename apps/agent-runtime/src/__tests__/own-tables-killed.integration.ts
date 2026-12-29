/**
 * Tables from files (DAT-6) in the real program, as processes of their own: two of them work at once and are killed at random places while fifty questions are
 * asked. Every second one is about a CSV file that the person has just added, the others are about the tables of the package, and whoever asked those says that
 * the answer was not right. Each question has one answer with the right lines, and its owner hears of each mark once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { wordsOf } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { TARGETS, targetsIn, TargetsWorld } from './targets-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

const world = new TargetsWorld()
let settings = ''
let t: TestInstallation
let people: TestCaller[]
let owner: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  world.desk.script = ({ asked, answers }) =>
    answers.length === 0 ? { tool: 'ask-targets', input: { query: /Ask: (.*)$/m.exec(asked.at(-1)!)![1]! } } : `It says ${/^\["(.+)"\]$/m.exec(answers.at(-1)!)?.[1] ?? answers.at(-1)}.`
  t = await createInstallation((text) => (settings = world.settingsFor('chat', 'questions', 'files', 'quality')(text).replace('https://sign-in.example.com', `${world.desk.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined })
  await targetsIn(program)
  people = await Promise.all(Array.from({ length: 10 }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['finance-lead'] })))
  owner = await addPerson(program, 'Owner', { finance: ['sales-head'] })
  await program.stop()
}, 90_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

/** As a browser asks: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    // the answer can be read before its run is over: whoever says something about it too early is asked to do it later
    if (!answer || answer.status >= 500 || (answer.body as any)?.error?.reason === 'not_over') continue
    if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}
async function answerTo(who: TestCaller, query: string, files: string[] = []): Promise<{ run: string; state: string; said: string | null }> {
  const { conversation, run } = await ask(who, 'POST', '/conversations', { ...TARGETS, text: `Ask: ${query}`, files })
  for (const last = Date.now() + 90_000; ; await Bun.sleep(100)) {
    const { messages } = await ask(who, 'GET', `/conversations/${conversation}/messages?after=0&limit=100`)
    const answer = messages.at(-1)
    if (messages.length === 2 && !['in_line', 'works', 'waits', 'held'].includes(answer.state)) return { run, state: answer.state, said: wordsOf(answer) ?? null }
    if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(answer)}`)
  }
}

test('two programs are killed at random places while fifty questions about files are asked: nothing is lost, and nothing is there twice', async () => {
  const calm = Date.now() + 15_000
  let falls = 0
  const loops = Array.from({ length: 2 }, async (_, at) => {
    await Bun.sleep(at * 700)
    for (;;) {
      const program = await startProcess(t, settings)
      running.add(program)
      await Bun.sleep(200 + Math.random() * 1_500)
      if (Date.now() > calm && falls > 5) return program
      falls++
      running.delete(program)
      await killProcess(program, 'SIGKILL')
    }
  })
  try {
    const answers = await Promise.all(Array.from({ length: 50 }, async (_, n) => {
      await Bun.sleep(Math.random() * 12_000)
      const who = people[n % people.length]!
      if (n % 2 === 0) {
        // no two files say the same
        const { id } = await ask(who, 'POST', `/files?name=list-${n}.csv`, new Blob([`Part,Pieces\n${Array.from({ length: n + 1 }, (_, line) => `P${line},${n}`).join('\n')}\n`], { type: 'application/octet-stream' }))
        return { n, ...(await answerTo(who, `select sum(pieces) from list_${n}`, [id])), right: String((n + 1) * n) }
      }
      const answer = await answerTo(who, 'select sum(new_customers) from target')
      await ask(who, 'PUT', `/runs/${answer.run}/mark`, { good: false, wrong: 'rows' })
      return { n, ...answer, right: '64' }
    }))
    expect(answers.map(({ n, state, said }) => ({ n, state, said }))).toEqual(answers.map(({ n, right }) => ({ n, state: 'answered', said: `It says ${right}.` })))
    const { entries } = await ask(owner, 'GET', '/answers-not-right')
    expect(entries).toMatchObject([{ entry: { kind: 'object', id: 'target' }, times: { number: 0, time: 0, rows: 25 } }])
  } finally {
    for (const program of await Promise.all(loops)) {
      running.delete(program)
      await killProcess(program, 'SIGTERM')
    }
  }
  expect(falls).toBeGreaterThan(5)
  expect(await t.owner`select count(*)::int as marks, count(distinct run_id)::int as runs from run_marks`).toEqual([{ marks: 25, runs: 25 }] as never)
  expect(await t.owner`select count(*)::int as n from notices where kind = 'not_right'`).toEqual([{ n: 1 }] as never)
  expect(await t.owner`select run_id from run_events where type = 'database.asked' group by run_id`).toHaveLength(50)
  expect(await t.owner`select run_id, count(*)::int as n from run_events where type = 'action.done' group by run_id having count(*) > 1`).toHaveLength(0)
})
