/**
 * The Runtime is killed at any place while 50 runs read a database and book what they read. The database and the finance system say at the end
 * whether a run was lost or did its work twice: what the runs say about themselves does not count.
 */
import { expect } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { Program } from '../../program.ts'
import { addPerson, call as callProgram } from '../callers.ts'
import { installedRelease } from '../installed-release.ts'
import { SOUND } from '../sound-settings.ts'
import { createInstallation, withFeatures, type LogLine } from '../test-program.ts'
import { until } from '../test-runs.ts'

export interface ReadsToKill {
  /** Of the connection. */
  settings: Record<string, unknown>
  /** Null: the machine proves itself, and nothing is stored. */
  password: string | null
  /** Of the program, such as the identity of its machine. */
  env?: Record<string, string>
  /**
   * One row with "amount", a text or a number with two digits behind the point, for `:orderNo`. Slow enough that a kill can fall into it. A database
   * that knows no SQL gets the table, the columns and the filter of the read.
   */
  query: string | Record<string, unknown>
  /** What stands in the database for this order. */
  amountOf: (orderNo: number) => string
}

const RUNS = 50
const AT_ONCE = 10
const DATES = 'state: approved\nsource: { kind: person, ref: the test }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n'
const ORDER = 'input:\n  type: object\n  properties: { orderNo: { type: integer, minimum: 1 } }\n  required: [orderNo]\n'

export const filesOf = (query: ReadsToKill['query']): Record<string, string> => ({
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: settle\nversion: "1.0.0"\ntitle: Settle an order\ndescription: Reads what an order is worth and books it.\nowner: role:finance-head\n',
  'connections.yaml': 'connections:\n  orders: { kind: sql, title: The orders, access: itself }\n  ledgerly: { kind: http, title: "Ledgerly, the finance system", access: itself }\n',
  'ontology/objects/invoice.yaml': `id: invoice\ntitle: Invoice\nkey: [id]\nfields: { id: { type: string } }\n${DATES}`,
  'ontology/reads/get-amount.yaml': `id: get-amount\ntitle: Read the amount of an order\nconnection: orders\ncall: ${JSON.stringify({ ...(typeof query === 'string' ? { query } : query), limit: 1 })}\n${ORDER}output:\n  type: object\n  properties: { amount: { type: string, format: decimal } }\n  required: [amount]\n${DATES}`,
  'ontology/reads/get-invoice.yaml': `id: get-invoice\ntitle: Read an invoice\nconnection: ledgerly\ncall: { method: GET, path: "/invoices/{invoiceId}" }\ninput:\n  type: object\n  properties: { invoiceId: { type: string, minLength: 1, maxLength: 80 } }\n  required: [invoiceId]\noutput:\n  type: object\n  properties: { refunded: { type: string, format: decimal } }\n  required: [refunded]\n${DATES}`,
  'ontology/actions/book.yaml': `id: book\ntitle: Book the amount\nobject: invoice\nconnection: ledgerly\ncall:\n  method: POST\n  path: /refunds\n  body: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", currency: EUR, reason: other }\ninput:\n  type: object\n  properties:\n    invoiceId: { type: string, minLength: 1, maxLength: 80 }\n    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }\n  required: [invoiceId, amount]\noutput:\n  type: object\n  properties: { id: { type: string } }\n  required: [id]\neffect: final\nundo: null\napproval: { when: never, reason: The amount stands in the database }\nkey: ["\${input.invoiceId}"]\nkey_sent_as: { header: Idempotency-Key }\ncheck: { read: get-invoice, expect: "decimal(\${output.refunded}) == decimal(\${input.amount})" }\nlimit: { sum_of: "\${input.amount}", currency: EUR, max: "100000.00", per: day, for: area }\n${DATES}`,
  'policies/settle.cedar': 'permit (principal == Workflow::"settle", action in [Action::"get-amount", Action::"get-invoice", Action::"book"], resource);\n',
  'workflows/settle.yaml': `id: settle\ntitle: Settle an order\ntime_zone: Europe/Berlin\ncase: { key: "\${input.orderNo}" }\ntriggers: [{ id: by-hand, kind: manual }]\n${ORDER}steps:\n  - { id: amount, title: What is it worth?, kind: read, read: get-amount, with: { orderNo: "\${input.orderNo}" }, retry: { attempts: 6, wait: 10s, errors: any_error } }\n  - { id: book, title: Book it, kind: action, action: book, with: { invoiceId: "inv-\${input.orderNo}", amount: "\${steps.amount.output.amount}" }, retry: { attempts: 6, wait: 10s, errors: before_effect }, on_failure: stop }\n  - { id: done, title: Done, kind: end, result: done }\ndeadline: 1d\n`,
})

export async function expectNothingLostOrTwice({ settings: connection, password, env = {}, query, amountOf }: ReadsToKill): Promise<void> {
  const numbers = Array.from({ length: RUNS }, (_, index) => index + 1)
  const business = await startFakeBusiness({ port: 0 })
  const children: Bun.Subprocess[] = []
  const world = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: numbers.map((n) => ({ id: `inv-${n}`, customerId: 'cus-1', total: '1000.00' })) } })
  let settings = ''
  const t = await createInstallation((text) => (settings = withFeatures('connections', 'runs')(text)
    .replace('https://sign-in.example.com', `${new URL(world.urls.ledgerly).origin}/issuer`)
    // nobody answers there
    .replace('https://studio.example.com', 'http://127.0.0.1:1')
    .replace('    roles:\n', `    forTests: true\n    connections:\n      orders: { kind: sql, settings: ${JSON.stringify(connection)}${password === null ? '' : ', secret: { env: ORDERS_PASSWORD }'} }\n      ledgerly: { kind: http, settings: { url: "${world.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n`)
    .concat('network: { noProxy: [127.0.0.1] }\n')), SOUND)
  try {
    Object.assign(t.env, { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, ...(password !== null && { ORDERS_PASSWORD: password }), ...env })
    // what an administrator does once, in a program that ends before the first run begins
    const first = await t.start({ env: t.env })
    const operator = await addPerson(first, 'Olga', { finance: ['operator', 'administrator'] })
    const files = new Map(Object.entries(filesOf(query)).map(([path, text]) => [path, new TextEncoder().encode(text)]))
    const release = await installedRelease(first, { files, version: '1.0.0', report: null })
    const asked = async (program: { url: string }, method: string, path: string, body: unknown, status: number) => {
      const answer = await callProgram(program as Program, operator, method, `/api/v1/areas/finance${path}`, body)
      expect({ path, status: answer.status, error: answer.body?.error }).toEqual({ path, status, error: undefined })
      return answer.body
    }
    await asked(first, 'POST', `/releases/${release}/activate`, { reason: 'It is tested' }, 200)
    await asked(first, 'PUT', '/identities/workflow/settle/settle', { sponsor: operator.id, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { orders: 'orders', ledgerly: 'ledgerly' } }, 200)
    await first.stop()

    const path = join(t.folder, 'runtime.yaml')
    await writeFile(path, `${settings}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
    const start = async () => {
      const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env }, stdout: 'pipe', stderr: 'inherit' })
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
      return { child, url: `http://127.0.0.1:${listening()!.port}` }
    }

    const working = async () => (await t.owner<{ id: string }[]>`select id from runs where state in ('queued', 'running')`).length
    const pauses: number[] = []
    let caught = 0
    let program = await start()
    for (let from = 0; from < RUNS; from += AT_ONCE) {
      await Promise.all(numbers.slice(from, from + AT_ONCE).map((orderNo) => asked(program, 'POST', '/workflows/settle/runs', { input: { orderNo } }, 201)))
      pauses.push(Math.round(Math.random() * 300))
      await Bun.sleep(pauses.at(-1)!)
      program.child.kill('SIGKILL')
      await program.child.exited
      expect(program.child.signalCode).toBe('SIGKILL')
      caught += await working()
      program = await start()
    }
    // else it was killed when nothing was left to do, and this proves nothing
    expect(caught).toBeGreaterThan(0)
    await until(`all of them are over, after ${pauses.join(', ')} ms`, async () => (await working()) === 0, 90_000)

    const runs = await t.owner<{ id: string; state: string; error: unknown; orderNo: number }[]>`select r.id, r.state, r.error, c.key::int as "orderNo" from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id`
    expect(runs.filter(({ state }) => state !== 'done')).toEqual([])
    expect(runs).toHaveLength(RUNS)
    const booked = (await (await fetch(`${world.url}/_dev/state`)).json()) as { ledgerly: { refunds: { invoiceId: string; amount: string }[] } }
    const sorted = booked.ledgerly.refunds.map(({ invoiceId, amount }) => ({ orderNo: Number(invoiceId.slice('inv-'.length)), amount })).sort((a, b) => a.orderNo - b.orderNo)
    expect(sorted).toEqual(numbers.map((orderNo) => ({ orderNo, amount: amountOf(orderNo) })))
    // the picture of each run (#2048) has each step once, with what it was really given
    for (const { id, orderNo } of runs) {
      const { events } = await asked(program, 'GET', `/runs/${id}/events?limit=200`, undefined, 200)
      const all = (events as { event: { type: string; step?: string; requestKey?: string; receipt?: string; observationIds?: string[] } }[]).map(({ event }) => event)
      const ended = all.flatMap(({ type, step }) => (type === 'step.finished' ? [step] : []))
      expect({ orderNo, ended }).toEqual({ orderNo, ended: ['amount', 'book', 'done'] })
      // a kill between the answer of a read and the end of its step: it is read once more, the record says so, and the run goes on with one answer alone
      const answers = all.flatMap(({ type, requestKey, receipt }) => (type === 'action.done' && requestKey === 'amount' ? [receipt!] : []))
      const usedBy = (step: string) => all.find((event) => event.type === 'step.finished' && event.step === step)!.observationIds!
      expect(answers.length).toBeWithin(1, 3)
      expect(answers.filter((one) => usedBy('amount').includes(one))).toEqual(usedBy('amount'))
      expect(usedBy('amount')).toHaveLength(1)
      expect(usedBy('book')).toEqual(usedBy('amount'))
      expect((await asked(program, 'GET', `/runs/${id}/step-input?step=book`, undefined, 200)).input).toEqual({ invoiceId: `inv-${orderNo}`, amount: amountOf(orderNo) })
    }
  } finally {
    for (const child of children) child.kill('SIGKILL')
    await Promise.all(children.map((child) => child.exited))
    await t.drop()
    await business.stop()
  }
}
