/** The inbox in the program: a run asks, people get an email with the address of this Runtime, and their answer lets the run go on. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { approvalSignal, type ApprovalRequest, type ApprovalState, type StepOptions } from '@nexgile/agent-runtime/contracts'
import { startMailServer, type TestMailServer } from '@nexgile/agent-runtime/people/testing'
import { sha256, type Store } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { enginePart } from '../engine-part.ts'
import type { PartsBase, Program } from '../program.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const HOUR = 3_600_000
const SMTP = "  smtp: { url: { env: SMTP_URL }, from: 'Agents <agents@example.com>', requireTls: false }"
const ONCE: StepOptions = { timeoutMs: 10_000, attempts: 1, backoffMs: 1, retryOn: 'never' }

let t: TestInstallation
let server: TestMailServer
let release: string
let running: Program | undefined
beforeAll(async () => {
  server = await startMailServer()
  t = await createInstallation((text) => text.replace('  folder: ./mail', SMTP))
  t.env.SMTP_URL = server.url
  const first = await t.start({ parts: () => [] })
  release = await addTestRelease(first.runtime.store, 'finance')
  for (const [id, role] of [['ada', 'finance-lead'], ['cora', 'finance-head']]) {
    await t.owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id}, 'https://sign-in.example.com', ${id}, ${`${id}@acme.test`}, ${id}, now(), now())`
    await t.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${id}, ${role}, 'hand', 'test', now())`
  }
  await first.stop()
})
afterEach(async () => {
  await running?.stop()
  // Else the next email to the same person waits ten minutes for more
  await t.owner`delete from notices`
  server.reset()
  t.lines.length = 0
})
afterAll(async () => {
  await t.drop()
  await server.stop()
})

const until = async <T>(what: string, look: () => Promise<T | null | undefined | false> | T | null | undefined | false): Promise<T> => {
  const end = performance.now() + 25_000
  for (;;) {
    const found = await look()
    if (found) return found
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}
const requestOf = (runId: string): ApprovalRequest => ({
  scope: { areaId: 'finance', runId, caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
  requestKey: 'refund/1',
  digest: sha256('800.00'),
  actionId: 'book-refund',
  input: { amount: '800.00' },
  title: 'Book a refund of 800.00 EUR',
  amount: { value: '800.00', currency: 'EUR' },
  effect: 'final',
  observationIds: [],
  askedBy: 'refund-above-500',
  excluded: [],
  twoPeople: false,
  people: { role: 'role:finance-lead', standInRole: 'role:finance-head', deadline: new Date(Date.now() + 48 * HOUR).toISOString(), end: new Date(Date.now() + 96 * HOUR).toISOString() },
})
/** The parts of the program, with a run in its engine that asks for an approval and uses it. */
const withRefund = ({ engine, approvals, inbox, clock }: PartsBase) => {
  engine.register('refund', async (ctx) => {
    const request = requestOf(ctx.runId)
    const id = await ctx.step('ask', async () => (await approvals.ask(request)).approvalId, ONCE)
    const said = await ctx.waitFor<ApprovalState>(approvalSignal(id), {})
    if (said.kind !== 'signal' || said.value !== 'given') return said.kind === 'signal' ? said.value : said.kind
    return ctx.step('use', async () => (await approvals.use({ areaId: 'finance', approvalId: id, runId: ctx.runId, requestKey: request.requestKey, digest: request.digest })).kind, ONCE)
  })
  return [enginePart(engine, clock), inbox]
}
const newRun = (store: Store) => addTestRun(store, 'finance', { releaseId: release })
const asked = (runId: string) => until('the run asks', async () => ((await t.owner`select id from approvals where run_id = ${runId}`) as Array<{ id: string }>)[0]?.id)
const mailTo = (person: string) => until(`${person} gets an email`, () => server.mails.find((mail) => mail.includes(`To: ${person}@acme.test`)))

test('a run asks: the email has the address of this Runtime and nothing of the request; a yes lets the run go on, and all of it is in the record', async () => {
  // Asked before this program starts, so that its first round has something to do
  const before = await t.start({ parts: withRefund })
  const runId = await newRun(before.runtime.store)
  await before.runtime.engine.start({ runId, program: 'refund', input: null })
  const approvalId = await asked(runId)
  await before.stop()

  running = await t.start({ parts: withRefund })
  const mail = await mailTo('ada')
  expect(mail).toContain('From: Agents <agents@example.com>')
  expect(mail.replaceAll('=\r\n', '')).toContain(`https://tools.example.com/agents/areas/finance/inbox/${approvalId}`)
  // The amount, and not three signs of the random ids in the address and in the number of the message
  expect(mail.replaceAll('=\r\n', '').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'id')).not.toMatch(/800|refund/i)
  expect((await running.runtime.approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
  const { engine, record } = running.runtime
  await until('the run ends', async () => (await engine.status(runId)) === 'done')
  expect(await engine.result(runId)).toMatchObject({ output: 'ok' })
  expect((await record.read({ areaId: 'finance', runId, after: 0, limit: 10 })).map(({ event }) => event.type)).toEqual(['approval.asked', 'approval.said', 'approval.decided'])
  expect(server.mails.length).toBeGreaterThan(0)
}, 60_000)

test('time passes while no program runs: the next one asks the stand-in, and later ends it without a yes', async () => {
  const before = await t.start({ parts: withRefund })
  const runId = await newRun(before.runtime.store)
  await before.runtime.engine.start({ runId, program: 'refund', input: null })
  const approvalId = await asked(runId)
  await before.stop()
  /** The approval as if it had been asked for so many hours earlier. */
  const pass = (hours: number) => {
    const back = `${hours} hours`
    return t.owner`update approvals set remind_at = remind_at - ${back}::interval, due_at = due_at - ${back}::interval, remind_stand_in_at = remind_stand_in_at - ${back}::interval, ends_at = ends_at - ${back}::interval, next_at = next_at - ${back}::interval where id = ${approvalId}`
  }

  await pass(49)
  const next = await t.start({ parts: withRefund })
  expect((await mailTo('cora')).replaceAll('=\r\n', '')).toContain(`/inbox/${approvalId}`)
  await next.stop()
  await pass(49)
  running = await t.start({ parts: withRefund })
  const { engine } = running.runtime
  await until('the run ends', async () => (await engine.status(runId)) === 'done')
  expect(await engine.result(runId)).toMatchObject({ output: 'over' })
}, 60_000)

test('the program ends in time while a mail server thinks about an email, and the email is sent again', async () => {
  server.waitMs.end = 60_000
  running = await t.start({ parts: withRefund, stopMs: 1_000 })
  const runId = await newRun(running.runtime.store)
  await running.runtime.engine.start({ runId, program: 'refund', input: null })
  const approvalId = await asked(runId)
  await mailTo('ada')
  const at = performance.now()
  expect(await running.stop()).toEqual([])
  expect(performance.now() - at).toBeLessThan(5_000)
  const [notice] = (await t.owner`select tries, result, next_at > now() as again from notices where about_id = ${approvalId} and person_id = 'ada'`) as unknown[]
  expect(notice).toEqual({ tries: 1, result: null, again: true })
}, 60_000)

test('a mail server that refuses the login: the program is ready, and its log says so at the start, without a name or a password', async () => {
  server.answers.login = '535 5.7.8 agents:made-up is not known here'
  running = await t.start({ parts: ({ inbox }) => [inbox] })
  const line = await until('the log says it', () => t.lines.find(({ event }) => event === 'mail_server_does_not_take_emails'))
  expect(line).toMatchObject({ level: 'warn', error: 'MailDelayed', code: '535_5_7_8' })
  expect(JSON.stringify(t.lines)).not.toContain('made-up')
  expect((await fetch(`${running.url}/health/ready`)).status).toBe(200)
  expect(await running.stop()).toEqual([])
})

test('a mailbox of Microsoft 365: the program is ready, and a server that cannot encrypt is not told who it is', async () => {
  const mail = `  microsoft365: { mailbox: agents@example.com, server: '${new URL(server.url).host}', access: { tenant: t, clientId: c, secret: { env: SMTP_URL } } }`
  running = await t.start({ parts: ({ inbox }) => [inbox] }, t.settings((text) => text.replace(SMTP, mail)))
  expect(await until('the log says it', () => t.lines.find(({ event }) => event === 'mail_server_does_not_take_emails'))).toMatchObject({ level: 'warn', error: 'MailDelayed', code: 'no_encryption' })
  expect((await fetch(`${running.url}/health/ready`)).status).toBe(200)
  expect(server.logins).toEqual([])
  expect(await running.stop()).toEqual([])
})

test('the password of the mailbox was changed: with the new one in the settings, the email that waits goes out at the start and not hours later', async () => {
  server.answers.login = '535 5.7.8 not known here'
  const before = await t.start({ parts: ({ inbox }) => [inbox] })
  const { approvals, store } = before.runtime
  const { approvalId } = await approvals.ask(requestOf(await newRun(store)))
  const waits = () => t.owner`select 1 from notices where about_id = ${approvalId} and tries = 1 and next_at > now() and result is null`
  await until('it was refused', async () => (await waits()).length > 0)
  expect(await before.stop()).toEqual([])
  // seven tries later
  await t.owner`update notices set tries = 7, next_at = now() + interval '5 hours' where about_id = ${approvalId}`
  server.answers.login = '235 come in'
  running = await t.start({ parts: ({ inbox }) => [inbox] })
  expect((await mailTo('ada')).replaceAll('=\r\n', '')).toContain(`/inbox/${approvalId}`)
}, 60_000)

test('without the setting "mail" the inbox works, and the log says that there are no emails', async () => {
  running = await t.start({ parts: ({ inbox }) => [inbox] }, t.settings((text) => text.replace(`mail:\n${SMTP}\n`, '')))
  expect(t.lines.find(({ event }) => event === 'no_emails')).toMatchObject({ level: 'warn' })
  const { approvals, store } = running.runtime
  const runId = await newRun(store)
  const { approvalId } = await approvals.ask(requestOf(runId))
  expect((await approvals.get('finance', approvalId))!.state).toBe('open')
  expect(server.mails).toEqual([])
})

test('with a folder for the emails, they are files there', async () => {
  const { store } = (await t.start({ parts: () => [] })).runtime
  const runId = await newRun(store)
  running = await t.start({ parts: ({ approvals, inbox }) => [{ name: 'asks', start: async () => void (await approvals.ask(requestOf(runId))), stop: async () => {} }, inbox] }, t.settings((text) => text.replace(SMTP, '  folder: ./mail')))
  const folder = join(t.folder, 'mail')
  const file = await until('there is a file', async () => (await readdir(folder).catch(() => [])).find((name) => name.endsWith('.txt')))
  expect(await readFile(join(folder, file), 'utf8')).toContain('To: ada@acme.test')
})
