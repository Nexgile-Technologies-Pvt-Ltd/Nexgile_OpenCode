/**
 * Cases that wait for a year (#2215): for a day, an event, an answer and a yes. Meanwhile the company goes on: there are new releases, another
 * name of the model, a new key for what is encrypted, another name for a connection, whoever has to say
 * yes leaves, and the last day of the identities comes. Then each case comes to its end as its release said, and what was done is done once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { deactivatePerson } from '@nexgile/agent-runtime/store'
import { keysCommand } from '../keys-command.ts'
import type { Program } from '../program.ts'
import { bookingFiles, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { MovedClock } from './quality-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)
const DAY = 86_400_000
const INPUT = 'input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, amount: { type: string, format: decimal, currency: EUR } }, required: [invoiceId, amount] }'
const pays = (id: string, steps: string) => `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
${INPUT}
steps:
  - { id: read, title: Read it, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
${steps}${id === 'for-a-day' ? '' : `
  - { id: pay, title: Pay it, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}" }, on_failure: stop }`}
  - { id: paid, title: Paid, kind: end, result: paid }
deadline: 800d
`
const WAITS: Record<string, string> = {
  'for-a-day': '  - { id: year, title: Wait a year, kind: wait, for: 365d }\n  - { id: book, title: Ask the agent, kind: agent, agent: refund-booker, with: { invoiceId: "A-${input.invoiceId}", amount: "1.00" } }',
  'for-an-event': '  - { id: told, title: The supplier says it, kind: wait, event: supplier-told, key: "${input.invoiceId}", deadline: 400d, output: { type: object, properties: { says: { type: string, maxLength: 20 } }, required: [says] } }',
  'for-an-answer': '  - { id: asked, title: Ask, kind: ask, to: role:finance-lead, question: "Is it over?", form: [{ id: words, label: Words, kind: text, required: true, max_length: 40 }], deadline: 366d }',
  'for-a-yes': '',
}
function yearFiles(): Map<string, Uint8Array> {
  const files = bookingFiles({ pays: true })
  const text = (path: string) => new TextDecoder().decode(files.get(path))
  for (const [id, steps] of Object.entries(WAITS)) files.set(`workflows/${id}.yaml`, new TextEncoder().encode(pays(id, steps)))
  files.set('ontology/actions/book-refund.yaml', new TextEncoder().encode(text('ontology/actions/book-refund.yaml').replace('deadline: 48h', 'deadline: 366d')))
  files.set('policies/refund.cedar', new TextEncoder().encode(`${text('policies/refund.cedar')}\n${Object.keys(WAITS).map((id) => `permit (principal == Workflow::"${id}", action, resource);`).join('\n')}`))
  return files
}

let t: TestInstallation
let program: Program
let outside: OutsideOfBookings
let ada: TestCaller, olga: TestCaller, lea: TestCaller
const clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
const send = async (who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const LONG = { endsAt: new Date('2030-01-01') }
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation((text) => forBookings(outside.origin)(withFeatures('runs', 'settings', 'usage')(text)))
  program = await t.start({ clock })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] }, LONG)
  olga = await addPerson(program, 'Olga', { finance: ['operator'] }, LONG)
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] }, LONG)
})
afterAll(async () => { await t?.drop(); await outside?.stop() })

test('each case comes to its end, and each thing that is wrong meanwhile is told, and told no more when it is over', async () => {
  const from = clock.now().getTime()
  const go = async (days: number) => { clock.goTo(new Date(from + days * DAY)); await Bun.sleep(500) }
  const dayAt = (days: number) => new Date(from + days * DAY).toISOString().slice(0, 10)
  const WHO = [{ kind: 'agent', id: 'refund-booker' }, ...Object.keys(WAITS).map((id) => ({ kind: 'workflow', id }))] as const
  const answersFor = async (until: string) => {
    for (const who of WHO) expect(await program.runtime.identities.put('finance', { ...who, package: 'bookings', sponsor: olga.id, until, connections: { ledgerly: 'ledgerly' } } as never, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  }
  const codes = async (): Promise<string[]> => [...new Set<string>((await send(olga, 'GET', '/troubles')).troubles.map(({ code }: { code: string }) => code))].toSorted()
  let settings = (text: string): string => text
  const restart = async (change: (text: string) => string) => {
    const before = settings
    settings = (text) => change(before(text))
    await program.stop()
    program = await t.start({ clock }, t.settings(settings))
  }

  const release = await installedRelease(program, { files: yearFiles() })
  await send(olga, 'POST', `/releases/${release}/activate`, { reason: 'First' })
  await answersFor(dayAt(360))
  const runs: Record<string, string> = {}
  for (const id of Object.keys(WAITS)) runs[id] = (await send(olga, 'POST', `/workflows/${id}/runs`, { input: { invoiceId: `INV-${id}`, amount: id === 'for-a-yes' ? '900.00' : '12.00' } })).runId
  const states = async () => Object.fromEntries(await Promise.all(Object.entries(runs).map(async ([id, run]) => [id, (await send(olga, 'GET', `/runs/${run}`)).state])))
  const WAITING = { 'for-a-day': 'waiting', 'for-an-event': 'waiting', 'for-an-answer': 'waiting', 'for-a-yes': 'waiting' }
  await until('all four wait', async () => Bun.deepEquals(await states(), WAITING))
  const short = (await send(olga, 'POST', '/workflows/for-a-yes/runs', { input: { invoiceId: 'INV-short', amount: '12.00' } })).runId
  await until('one is done at once', async () => (await send(olga, 'GET', `/runs/${short}`)).state === 'done')

  // month 1: five releases later the first one is still needed, and nobody can delete it
  await go(30)
  for (let n = 0; n < 5; n++) await send(olga, 'POST', `/releases/${await installedRelease(program, { files: yearFiles() })}/activate`, { reason: `Number ${n}` })
  expect(await call(program, olga, 'POST', `/api/v1/areas/finance/releases/${release}/delete`, { reason: 'Old' })).toMatchObject({ status: 409, body: { error: { reason: 'in_use' } } })

  // month 2: whoever had to answer leaves, and the one who comes after finds both
  await go(60)
  await program.runtime.store.asAdministrator((tx) => deactivatePerson(tx, lea.id, clock.now()))
  const leo = await addPerson(program, 'Leo', { finance: ['finance-lead'] }, LONG)
  expect((await send(leo, 'GET', '/inbox')).entries.length).toBe(2)

  // month 3: a new key for what is encrypted, and another name of the model
  await go(90)
  t.env.KEY_TWO = Buffer.alloc(32, 9).toString('base64')
  await restart((text) => text.replace(/encryptionKeys:\n.*$/m, 'encryptionKeys:\n  - { id: key-2, key: { env: KEY_TWO } }\n  - { id: key-1, key: { env: ENCRYPTION_KEY } }'))
  const silent = { out: () => {}, err: () => {} }
  await keysCommand({ what: 'renew' } as never, t.settings(settings), silent as never, t.env as never)
  await restart((text) => text.replaceAll('model: made-up,', 'model: made-up-next,'))
  expect(await states()).toEqual(WAITING)

  // month 7: the connection gets another name. An operator reads what needs the old one, and with both of them there is nothing to read
  await go(220)
  const before = settings
  await restart((text) => text.replaceAll('ledgerly:', 'books:'))
  await until('an operator reads it', async () => (await codes()).includes('release.lacks'))
  settings = before
  await restart((text) => text.replace(/^( *)ledgerly: (.*)$/m, '$1ledgerly: $2\n$1books: $2'))
  await until('it is over', async () => !(await codes()).includes('release.lacks'))

  // their last day comes, and nobody has looked. They pause, and go on when somebody answers for them again
  await go(350)
  await until('an operator reads that the last day comes', async () => (await codes()).includes('identity.ends_soon'))
  await go(364)
  await until('they pause', async () => (await send(olga, 'GET', '/stops')).stops.length === WHO.length)
  await answersFor(dayAt(700))
  await until('nothing stops them any more', async () => (await send(olga, 'GET', '/stops')).stops.length === 0)
  expect(await codes()).not.toContain('identity.ends_soon')

  // the day is there
  await go(365.1)
  const supplier = await addKey(program, 'finance', 'operator')
  expect((await call(program, supplier, 'POST', '/api/v1/areas/finance/events', { event: 'supplier-told', key: 'INV-for-an-event', value: { says: 'yes' } })).status).toBeLessThan(300)
  for (const { kind, id } of (await send(leo, 'GET', '/inbox')).entries) await (kind === 'question' ? send(leo, 'POST', `/questions/${id}/answer`, { answer: { words: 'It is over' } }) : send(leo, 'POST', `/approvals/${id}/decide`, { answer: 'yes' }))
  await until('all four are done', async () => Object.values(await states()).every((state) => state === 'done'), 60_000)
  // each amount once, the one of the first month too
  expect([...outside.booked].toSorted()).toEqual([['A-INV-for-a-day', '1.00'], ['INV-for-a-yes', '900.00'], ['INV-for-an-answer', '12.00'], ['INV-for-an-event', '12.00'], ['INV-short', '12.00']])
})
