/**
 * Everything that the plan #1959 has brought, at the same moment (FIN-5, #2091): people who talk with an agent, events of a shop, programs in sealed
 * boxes and reports that are written, on one installation. Beside it somebody opens the pages of the Console, and is measured.
 */
import { signatureOf, keyOfSecret } from '@nexgile/agent-runtime/triggers'
import { paced } from '../driver/pace.ts'
import { Tally } from '../driver/stats.ts'
import { AREA, type Installation, loadFiles, type Program } from './installation.ts'

const text = (files: Record<string, string>): Array<[string, Uint8Array]> => Object.entries(files).map(([path, content]) => [path, new TextEncoder().encode(content)])

export const ORDER_EVENT = 'load.order.from-shop'
/** So many rows a report has, and a program adds up. */
export const ROWS = 1_000
const byProgram = 'triggers: [{ id: by-program, kind: api }]'
const TABLE = '{ type: array, maxItems: 5000, items: { type: object, properties: { product: { type: string, maxLength: 200 }, amount: { type: string, format: decimal, currency: EUR } }, required: [product, amount] } }'

const FILES: Record<string, string> = {
  'agents/helper.yaml': `id: helper
title: Helps people
role: You help people with their orders.
instructions: Answer in two sentences.
model: main
mode: read
tools: [read:get-invoice]
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 30d, max_turns: 100, budget: { money: { amount: "5.00", currency: EUR } } }
budget: { money: { amount: "1.00", currency: EUR } }
max_model_calls: 4
`,
  'workflows/order.yaml': `id: order
title: Note an order of the shop
time_zone: Europe/Berlin
case: { key: "\${input.order}", keep: 30d }
triggers: [{ id: from-shop, kind: event, proof: signature }]
input: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }
steps:
  - { id: invoice, title: Read the invoice, kind: read, read: get-invoice, with: { invoiceId: "\${input.order}" } }
  - { id: noted, title: It is noted, kind: end, result: noted, message: The order is noted. }
deadline: 2d
`,
  'workflows/sum.yaml': `id: sum
title: Add up a table
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
${byProgram}
input: { type: object, properties: { number: { type: string, maxLength: 200 }, seconds: { type: integer, minimum: 0, maximum: 60 }, rows: ${TABLE} }, required: [number, seconds, rows] }
steps:
  - id: add-up
    title: Add it up
    kind: script
    language: python
    script: add-up
    input: { type: object, properties: { seconds: { type: integer }, rows: ${TABLE} }, required: [seconds, rows] }
    with: { seconds: "\${input.seconds}", rows: "\${input.rows}" }
    output: { type: object, properties: { total: { type: string } }, required: [total] }
    limits: { seconds: 60, memory_mb: 256 }
output: { total: "\${steps.add-up.output.total}" }
deadline: 2d
`,
  'scripts/add-up.py': `import time
from decimal import Decimal


def run(input):
    total = sum(Decimal(row["amount"]) for row in input["rows"])
    # the box is held as long as one of a longer program would be
    time.sleep(input["seconds"])
    return {"total": str(total)}
`,
  'workflows/report.yaml': `id: report
title: Write a report
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
${byProgram}
input: { type: object, properties: { number: { type: string, maxLength: 200 }, rows: ${TABLE} }, required: [number, rows] }
steps:
  - { id: table, title: Write the table, kind: write-file, name: "Table \${input.number}", rows: "\${input.rows}", as: xlsx, language: en }
  - id: letter
    title: Write the letter
    kind: write-file
    name: Letter \${input.number}
    content: |
      # The month
      Here is the report {{number}}. Every row of it stands in the table beside it.
    with: { number: "\${input.number}" }
    language: en
output: { file: "\${steps.table.output.file}" }
deadline: 2d
`,
}
export const everythingFiles = (): Map<string, Uint8Array> => new Map([...loadFiles(), ...text(FILES)])

/** The parts that the area needs, and the service of the boxes. */
export const everythingSettings = (boxes: string) => (settings: string): string =>
  `${settings.replace('    name: Finance\n', '$&    features: [chat, files, programs, quality, runs, sealed_box, settings]\n')}boxes: { address: "${boxes}", key: { env: LOAD_BOXES } }\n`

/** An administrator of the area allows that code runs in it. */
export async function allowBoxes(installation: Installation): Promise<void> {
  const { status, body } = await installation.call('operator', 'PUT', '/box', { isOn: true, reason: 'The load test.' })
  if (status !== 200) throw new Error(`The boxes were not allowed: ${JSON.stringify(body)}`)
}

const rows = Array.from({ length: ROWS }, (_, at) => ({ product: `Product ${at + 1}`, amount: `${(at % 90) + 1}.${String(at % 100).padStart(2, '0')}` }))
/** What a right sum of the rows is. */
export const TOTAL = (rows.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0) / 100).toFixed(2)

type Headers = Record<string, string>
const at = ({ programs }: Installation, number: number): Program => programs[number % programs.length]!

/** What one kind of work has brought. */
export interface Done {
  tally: Tally
  /** What has to be there at the end, by its run or its conversation. */
  given: Set<string>
  /** In milliseconds: until an event was taken, until an answer was there, until a run was over. */
  tookMs: number[]
}
const nothingYet = (): Done => ({ tally: new Tally(), given: new Set(), tookMs: [] })

/** One stream of a page: the words of the answers while the model writes them. Gives the state of the turn. */
async function answerIn(address: string, headers: Headers, conversation: string, turn: number): Promise<string> {
  const response = await fetch(`${address}/api/v1/areas/${AREA}/conversations/${conversation}/events?after=0`, { headers: { ...headers, accept: 'text/event-stream' }, signal: AbortSignal.timeout(120_000) })
  if (!response.ok) return `answer ${response.status}`
  let rest = ''
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    const events = (rest += chunk).split('\n\n')
    rest = events.pop()!
    for (const event of events) {
      const data = /^data: (.*)$/m.exec(event)?.[1]
      if (!data) continue
      const { type, turn: of } = JSON.parse(data) as { type?: string; turn?: number }
      if (of === turn && (type === 'turn.ended' || type === 'turn.failed')) return type
    }
  }
  return 'the stream ended'
}

/** Each of them writes, reads the answer as it comes, thinks for a while and writes again, until the time is over. */
export async function talk(installation: Installation, people: readonly Headers[], { untilMs, pauseMs }: { untilMs: number; pauseMs: number }): Promise<Done> {
  const done = nothingYet()
  await Promise.all(
    people.map(async (headers, number) => {
      const { address } = at(installation, number)
      const send = (path: string, body: object) =>
        fetch(`${address}/api/v1/areas/${AREA}/conversations${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
      // not all of them at the same moment
      await Bun.sleep((pauseMs * number) / people.length)
      let conversation: string | null = null
      while (performance.now() < untilMs) {
        const from = performance.now()
        try {
          const said = { text: `Where is my order ${number}?` }
          const response: Response = await (conversation === null ? send('', { package: 'load', agent: 'helper', ...said }) : send(`/${conversation}/messages`, said))
          if (!response.ok) done.tally.add(`answer ${response.status}`, await response.text())
          else {
            const taken = (await response.json()) as { conversation: string; turn: number }
            conversation = taken.conversation
            done.given.add(`${taken.conversation}/${taken.turn}`)
            const end = await answerIn(address, headers, taken.conversation, taken.turn)
            done.tally.add(end)
            if (end === 'turn.ended') done.tookMs.push(performance.now() - from)
          }
        } catch (err) {
          done.tally.add('no answer', String(err))
        }
        await Bun.sleep(pauseMs * (0.5 + Math.random()))
      }
    }),
  )
  return done
}

/** Signed events of the shop, evenly. One that gets no answer, or "later", is sent again, as every sender does. `orders`: those that were taken. */
export async function sendOrders(
  installation: Installation,
  { ratePerSecond, names, count = names?.length ?? 0, tries = 8, signal }: { ratePerSecond: number; count?: number; /** These orders, such as some that are sent once more. */ names?: readonly string[]; tries?: number; signal?: AbortSignal },
): Promise<Done & { skipped: number; orders: Set<string> }> {
  const [done, orders] = [nothingYet(), new Set<string>()]
  const secret = keyOfSecret(installation.eventSecret)!
  const { skipped } = await paced({ ratePerSecond, durationMs: (count / ratePerSecond) * 1000 + 0.001, maxInFlight: 1_000, ...(signal && { signal }) }, async (index) => {
    const order = names?.[index] ?? `inv-order-${index}`
    // whoever sends an order once more gives the message the same number
    const id = order.replace(/^inv-/, '')
    const body = new TextEncoder().encode(JSON.stringify({ order }))
    for (let attempt = 0; attempt < tries; attempt++) {
      const timestamp = String(Math.floor(installation.now() / 1000))
      const headers = { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatureOf(secret, { id, timestamp, body }) }
      const from = performance.now()
      const response = await fetch(`${at(installation, index + attempt).address}/api/v1/events/${AREA}.${ORDER_EVENT}`, { method: 'POST', body, headers, signal: AbortSignal.timeout(30_000) }).catch(() => null)
      done.tally.add(response ? `answer ${response.status}` : 'no answer')
      if (response?.status === 202) {
        done.tookMs.push(performance.now() - from)
        done.given.add(((await response.json()) as { runId: string }).runId)
        orders.add(order)
        return
      }
      if (response && response.status < 500 && response.status !== 429) return
      await Bun.sleep(250 * 2 ** Math.min(attempt, 7) * (0.5 + Math.random()))
    }
  })
  return { ...done, skipped, orders }
}

/** So many runs of a workflow at work at any time: when one is over, the next one begins. */
export async function keepAtWork(installation: Installation, workflow: 'sum' | 'report', { atOnce, untilMs = Infinity, signal, input = {} }: { atOnce: number; untilMs?: number; signal?: AbortSignal; input?: object }): Promise<Done> {
  const done = nothingYet()
  await Promise.all(
    Array.from({ length: atOnce }, async (_, place) => {
      for (let number = 0; performance.now() < untilMs && !signal?.aborted; number++) {
        const from = performance.now()
        const started = await installation.call('program', 'POST', `/workflows/${workflow}/runs`, { input: { number: `${workflow}-${place}-${number}`, rows, ...input } }).catch((err: unknown) => ({ status: 0, body: String(err) }))
        if (started.status !== 201) {
          done.tally.add(`answer ${started.status}`, JSON.stringify(started.body))
          await Bun.sleep(1_000)
          continue
        }
        const { runId } = started.body as { runId: string }
        done.given.add(runId)
        for (;;) {
          const [row] = await installation.owner<Array<{ state: string; is_over: boolean }>>`select state, ended_at is not null as is_over from runs where id = ${runId}`.catch(() => [])
          if (row?.is_over) {
            done.tally.add(row.state)
            if (row.state === 'done') done.tookMs.push(performance.now() - from)
            break
          }
          if (performance.now() - from > 10 * 60_000) {
            done.tally.add('not over after ten minutes')
            break
          }
          await Bun.sleep(250)
        }
      }
    }),
  )
  return done
}

/** What the pages of the Console ask, by the page. `run` and `conversation`: one that is there. */
export const pagesOf = (run: string): Array<[page: string, paths: string[]]> => [
  ['Overview', ['', '/agents?limit=50', '/costs', '/troubles', '/runs/in-trouble']],
  ['Runs', ['/runs?limit=50&with=facts', '/runs/numbers', '/run-views']],
  ['Runs, searched', ['/runs?limit=50&with=facts&search=inv-order-1&workflow=order', '/runs/numbers?search=inv-order-1&workflow=order']],
  ['A run', [`/runs/${run}`, `/runs/${run}/events?limit=500`, `/runs/${run}/agents`]],
  ['Inbox', ['/inbox?limit=50', '/inbox/count']],
  ['Files', ['/files?limit=50', '/files-space']],
  ['Sealed box', ['/box']],
  ['Quality', ['/quality', '/case-tests']],
  ['Releases', ['/releases?limit=20']],
]

export interface Looked {
  /** Every answer. */
  answersMs: number[]
  /** A page asks for its parts at the same moment, and is there with the last one. */
  pagesMs: Map<string, number[]>
  tally: Tally
}

/** An operator opens one page after the other, all the time. */
export async function openPages(installation: Installation, run: string, untilMs: number): Promise<Looked> {
  const looked: Looked = { answersMs: [], pagesMs: new Map(), tally: new Tally() }
  while (performance.now() < untilMs) {
    for (const [page, paths] of pagesOf(run)) {
      const began = performance.now()
      await Promise.all(
        paths.map(async (path) => {
          const from = performance.now()
          const { status, body } = await installation.call('operator', 'GET', path).catch((err: unknown) => ({ status: 0, body: String(err) }))
          looked.answersMs.push(performance.now() - from)
          looked.tally.add(`answer ${status}`, status === 200 ? undefined : `${path}: ${JSON.stringify(body)}`)
        }),
      )
      looked.pagesMs.set(page, [...(looked.pagesMs.get(page) ?? []), performance.now() - began])
      await Bun.sleep(200)
    }
  }
  return looked
}
