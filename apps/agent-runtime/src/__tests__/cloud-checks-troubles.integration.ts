/**
 * What happens around the service of a cloud while it looks at texts (SAF-6): the database goes away for half a minute, and somebody stops the area.
 * No letter is lost, none goes out twice or unseen. And afterwards nothing in the database or the log says how the Runtime got in, or what the
 * service wrote beside what is documented.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MADE_UP_KEY, startContentVendors } from '@nexgile/agent-runtime/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
/** Stands in an answer of the service where nobody expects it. */
const ECHO = 'mia-kfzqt'
const letterOf = (i: number) => `Good morning,\n\nI have moved. I live at Lindenstrasse ${i} in Berlin.\nPlease send my contract to my new address.\n\nMy name is Customer ${i}`

const vendors = startContentVendors()
const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
beforeAll(async () => {
  await letters.open({
    area: '    checks: { content-safety: { places: [input, to_system], away: stop, found: ask } }\n',
    more: `checks:
  content-safety: { kind: azure-content-safety, name: Content Safety, url: "${vendors.address}", access: { key: { env: CLOUD_KEY } }, seconds: 5 }
`,
    env: { CLOUD_KEY: MADE_UP_KEY },
  })
  const { DB_URL, DB_OWNER_URL } = letters.t.env
  const { hostname, port } = new URL(DB_URL!)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const through = (url: string) => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  program = await letters.start({ DB_URL: through(DB_URL!), DB_OWNER_URL: through(DB_OWNER_URL!) })
})
afterAll(async () => {
  await letters.close()
  proxy?.stop()
  await vendors.close()
})
const sent = () => letters.given.map(({ number }) => number).toSorted()

test('50 letters, and PostgreSQL is away for half a minute while the service looks at them: each goes out once', async () => {
  vendors.slowMs = 700
  await letters.through(program, letterOf, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && letters.given.length > 0, 30_000)
    proxy.down()
    const before = letters.given.length
    await Bun.sleep(30_000)
    // what the post office had been given already could still be answered, and nothing new leaves without its line in the record
    expect(letters.given.length - before).toBeLessThanOrEqual(6)
    proxy.up()
  })
  expect(program.child.exitCode).toBeNull()
  expect(sent()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).toSorted())
  const read = vendors.seen.flatMap(({ texts }) => texts).join('\n')
  expect(Array.from({ length: LETTERS }, (_, i) => i).filter((i) => !read.includes(`Lindenstrasse ${i} in`))).toEqual([])
  expect(vendors.refused).toEqual([])
})

test('somebody stops the area while the service looks at an answer: the letter stays here until that is taken away, and then goes out once', async () => {
  const seen = vendors.seen.length
  vendors.slowMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-1', letter: letterOf(901) } } }))!
  // the letter that comes in was the first text, and the answer to it is the next one
  await until('the service looks at the answer', () => vendors.seen.length > seen + 1, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  expect(sent()).not.toContain('S-1')
  expect((await letters.ask(program, `/runs/${runId}`))!.body.state).not.toBe('done')
  vendors.slowMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(sent().filter((number) => number === 'S-1')).toEqual(['S-1'])
})

test('no key and no word of the service that is not documented stands in the database or in the log', async () => {
  vendors.slowMs = 0
  // it says more than it should: the text once more, in its answer and in its error
  vendors.plan(...[400, 500, 429].map((status) => Response.json({ error: { code: 'InvalidRequestBody', message: `${ECHO}: ${letterOf(902)}` } }, { status })))
  const start = () => letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-2', letter: letterOf(902) } } })
  await until('the letter is in', async () => (await start())!.status < 300, 60_000)
  const rows: string[] = []
  for await (const { table, text } of letters.rows()) for (const word of [ECHO, MADE_UP_KEY]) if (text.includes(word)) rows.push(`${word} in ${table}`)
  expect(rows).toEqual([])
  const log = JSON.stringify(program.lines)
  expect(log.length).toBeGreaterThan(1_000)
  expect([ECHO, MADE_UP_KEY, 'Lindenstrasse', 'Customer 9'].filter((word) => log.includes(word))).toEqual([])
})
