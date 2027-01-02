/**
 * The email list of subprocessor changes against PostgreSQL (OPS-14, #475; the owner's decision there: "an email list
 * that people join from the subprocessors page, with 30 days' notice before a new subprocessor is used"):
 *
 * - the sign-up answers 202 the same way for every address, stores it once, sends one confirmation (again at most once
 *   an hour and ever more seldom, never to a confirmed or suppressed address), refuses a bad address and limits one address to 5 an hour;
 * - the confirmation link confirms (audited with the address's hash), a wrong, expired or orphaned token is 400;
 * - `bun run admin subprocessors notify` refuses less than 30 days' notice, says how many it would tell without
 *   `--send`, then emails every confirmed address once (List-Unsubscribe, the footer link), and never twice;
 * - one-click (RFC 8058, form posts, no cookie) and the page's JSON unsubscribe delete the address; GET changes nothing;
 * - the job skips an address that left or is suppressed, and suppresses one that bounces;
 * - unconfirmed addresses go after 7 days.
 *
 * The jobs the routes and the command enqueue are run here with `sendListEmail`, as the worker runs them, with a memory
 * email provider. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { BASE, orgsWorld, uniqueEmail, type OrgsWorld } from '../../../test/helpers/two-orgs.ts'
import { runAdmin } from '../../admin/cli.ts'
import { EmailPermanentError } from '../../notifications/email/provider.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { addressHash } from '../../notifications/email/suppressions.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { runSubprocessorListRetention, sendListEmail, signListToken, SUBPROCESSOR_EMAIL_JOB, type ListEmailOptions } from '../subprocessor-list.ts'

setDefaultTimeout(30_000)

const START = Date.parse('2026-12-03T10:00:00Z')
const HOUR = 3_600_000
const DAY = 86_400_000
const PUBLIC = 'https://app.nexgile.example'
const SUBSCRIBE = '/api/v1/legal/subprocessors/subscribe'
const CONFIRM = '/api/v1/legal/subprocessors/confirm'
const UNSUBSCRIBE = '/api/v1/legal/subprocessors/unsubscribe'

let w: OrgsWorld
const provider = new MemoryEmailProvider()
const { logger, lines } = createCapturingLogger({ env: 'test', version: 'test' })
let options: ListEmailOptions

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = START
  options = { provider, auditSink: w.deps.auditSink, from: 'Nexgile <no-reply@nexgile.example>', replyTo: null, publicUrl: PUBLIC, unsubscribeKey: w.config.notifications.unsubscribeKey }
})
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  provider.clear()
  await w.t.admin`delete from jobs where kind = ${SUBPROCESSOR_EMAIL_JOB}`
  await w.t.admin`delete from subprocessor_subscribers`
  await w.t.admin`delete from subprocessor_notices`
  await w.t.admin`delete from email_suppressions`
  w.clock.now = START
})

const now = () => new Date(w.clock.now)
const hex = (address: string) => Buffer.from(addressHash(address)).toString('hex')
const subscribe = (email: unknown, ip?: string) => w.call(null, 'POST', SUBSCRIBE, { email }, ip ? { 'x-test-ip': ip } : {})
const entry = async (email: string) =>
  ((await w.t.admin`select id, email::text as email, confirmed_at, created_at, confirmation_sent_at from subprocessor_subscribers where email = ${email}`) as Array<{
    id: string
    email: string
    confirmed_at: Date | null
    created_at: Date
    confirmation_sent_at: Date
  }>)[0]
const queued = async () =>
  (await w.t.admin`select id, payload, run_at from jobs where kind = ${SUBPROCESSOR_EMAIL_JOB} and status = 'queued' order by run_at, id`) as Array<{ id: string; payload: Record<string, unknown>; run_at: Date }>

/** Runs every queued email job as the worker would, and marks it done. */
async function runJobs(): Promise<number> {
  const jobs = await queued()
  for (const job of jobs) {
    await sendListEmail(options, job.payload, { db: w.t.db, jobId: job.id, log: logger, now })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return jobs.length
}

const linkToken = (text: string, page: 'confirm' | 'unsubscribe') => {
  const m = new RegExp(`${PUBLIC}/legal/subprocessors/${page}#t=([A-Za-z0-9_.-]+)`).exec(text)
  if (!m) throw new Error(`no ${page} link in the email`)
  return m[1]!
}

/** An address on the list, confirmed through its email's link. */
async function confirmed(name: string): Promise<string> {
  const email = uniqueEmail(name, 'example.test')
  expect((await subscribe(email)).status).toBe(202)
  await runJobs()
  const [mail] = provider.to(email)
  expect((await w.call(null, 'POST', CONFIRM, { t: linkToken(mail!.text, 'confirm') })).status).toBe(200)
  provider.clear()
  return email
}

async function admin(args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(['subprocessors', ...args], {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: w.t.db, config: w.config, now })
  return { code, out, err }
}
const notify = (provider = 'Example Mail Ltd') => ['notify', '--provider', provider, '--purpose', 'sends the email of Nexgile Cloud.', '--starts', '2027-01-15', '--operator', 'ops@nexgile.test']
const NOTIFY = notify()

describe('joining', () => {
  test('202 with the same body for a new address, the same one again and an address already confirmed; one row, one confirmation', async () => {
    const email = uniqueEmail('join', 'example.test')
    const first = await subscribe(email)
    const again = await subscribe(email.toUpperCase())
    expect(first.status).toBe(202)
    expect(first.body).toEqual({ status: 'received' })
    expect(again.status).toBe(202)
    expect(again.text).toBe(first.text)
    const row = await entry(email)
    expect(row).toMatchObject({ email, confirmed_at: null })
    expect(await runJobs()).toBe(1)
    const mails = provider.to(email)
    expect(mails).toHaveLength(1)
    expect(mails[0]!.subject).toBe("Confirm your email for changes to Nexgile's subprocessors")
    expect(mails[0]!.headers['List-Unsubscribe']).toBeUndefined()

    const done = await confirmed('known')
    const known = await subscribe(done)
    expect(known.text).toBe(first.text)
    expect(await runJobs()).toBe(0)

    // The audit rows and the logs never name an address
    const events = await auditRows(w.t.admin, null, 'legal.subprocessor_list_requested')
    expect(events.length).toBeGreaterThanOrEqual(4)
    expect(events[0]).toMatchObject({ actor_type: 'anonymous', target_type: null, details: {} })
    expect(JSON.stringify(events)).not.toContain(email)
    expect(lines.join('\n')).not.toContain(email)
    expect(w.lines.join('\n')).not.toContain(email)
  })

  test('an unconfirmed address gets the confirmation again at most once an hour', async () => {
    const email = uniqueEmail('again', 'example.test')
    await subscribe(email)
    w.clock.now += 30 * 60_000
    await subscribe(email)
    expect(await runJobs()).toBe(1)
    w.clock.now += 31 * 60_000
    await subscribe(email)
    expect(await runJobs()).toBe(1)
    expect(provider.to(email)).toHaveLength(2)
    expect((await entry(email))!.confirmation_sent_at.getTime()).toBe(w.clock.now)
  })

  test('whoever writes the address of somebody else there every hour for a week sends them 9 emails, not 168', async () => {
    const email = uniqueEmail('a-stranger', 'example.test')
    for (let hour = 0; hour < 7 * 24; hour++) {
      expect((await subscribe(email)).status).toBe(202)
      w.clock.now += 3_600_000
    }
    // 0, 1, 2, 4, 8, 16, 32, 64 and 128 hours after the first
    expect(await runJobs()).toBe(9)
    expect(provider.to(email)).toHaveLength(9)
  })

  test('a suppressed address is not stored and gets nothing', async () => {
    const email = uniqueEmail('bounced', 'example.test')
    await w.t.admin`insert into email_suppressions (address_hash, reason) values (${addressHash(email)}, 'bounce')`
    expect((await subscribe(email)).status).toBe(202)
    expect(await entry(email)).toBeUndefined()
    expect(await runJobs()).toBe(0)
  })

  test('a bad address is 400 and stores nothing; the 6th sign-up from one address within an hour is 429', async () => {
    for (const bad of ['not-an-email', `${'a'.repeat(250)}@example.test`, 42]) {
      const r = await subscribe(bad)
      expect(r.status).toBe(400)
      expect(r.body.error.code).toBe('validation_failed')
    }
    expect(Number((await w.t.admin`select count(*)::int as n from subprocessor_subscribers`)[0].n)).toBe(0)
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await subscribe(uniqueEmail(`limit${i}`, 'example.test'), '10.78.0.1')).status)
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429])
  })
})

describe('confirming', () => {
  test("the email's link confirms the address once, audited with its hash; pressing it again is still 200", async () => {
    const email = uniqueEmail('confirm', 'example.test')
    await subscribe(email)
    await runJobs()
    const t = linkToken(provider.to(email)[0]!.text, 'confirm')
    const r = await w.call(null, 'POST', CONFIRM, { t })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true })
    expect(r.headers.get('set-cookie')).toBeNull()
    expect((await entry(email))!.confirmed_at?.getTime()).toBe(START)
    expect((await w.call(null, 'POST', CONFIRM, { t })).status).toBe(200)
    const events = (await auditRows(w.t.admin, null, 'legal.subprocessor_list_confirmed')).filter((e) => e.target_id === hex(email))
    expect(events).toEqual([{ org_id: null, action: 'legal.subprocessor_list_confirmed', actor_type: 'anonymous', actor_id: null, target_type: 'email_address', target_id: hex(email), details: {} }])
  })

  test('an unsubscribe token, a changed or expired token, or the token of an address that is gone is 400 and confirms nothing', async () => {
    const email = uniqueEmail('wrong', 'example.test')
    await subscribe(email)
    const row = (await entry(email))!
    const key = w.config.notifications.unsubscribeKey
    const leave = signListToken(key, { entryId: row.id, purpose: 'unsubscribe' }, now())
    const expired = signListToken(key, { entryId: row.id, purpose: 'confirm' }, new Date(START - 8 * DAY))
    const orphan = signListToken(key, { entryId: Bun.randomUUIDv7(), purpose: 'confirm' }, now())
    const good = signListToken(key, { entryId: row.id, purpose: 'confirm' }, now())
    for (const t of [leave, expired, orphan, `${good.slice(0, -2)}AA`, 'garbage']) {
      const r = await w.call(null, 'POST', CONFIRM, { t })
      expect({ t, status: r.status, code: r.body.error?.code }).toEqual({ t, status: 400, code: 'validation_failed' })
    }
    expect((await entry(email))!.confirmed_at).toBeNull()
  })
})

describe('a notice of a new subprocessor', () => {
  test('refused with less than 30 days; without --send it only counts; with it every confirmed address gets one email, once', async () => {
    const a = await confirmed('notice-a')
    const b = await confirmed('notice-b')
    const pending = uniqueEmail('notice-pending', 'example.test')
    await subscribe(pending)
    await w.t.admin`update jobs set status = 'done' where kind = ${SUBPROCESSOR_EMAIL_JOB}`

    const early = await admin(['notify', '--provider', 'Example Mail Ltd', '--purpose', 'sends email', '--starts', '2027-01-01', '--operator', 'ops@nexgile.test', '--send'])
    expect(early.code).toBe(1)
    expect(early.err.join('\n')).toContain("a new subprocessor needs 30 days' notice: --starts must be 2027-01-02 or later; nothing was changed")

    const dry = await admin(NOTIFY)
    expect(dry).toEqual({ code: 0, out: ['2 confirmed addresses would be told that Example Mail Ltd starts on 2027-01-15', 'nothing was sent; publish the subprocessors page with the new row first, then run it again with --send'], err: [] })
    expect(await queued()).toEqual([])

    const sent = await admin([...NOTIFY, '--send'])
    expect(sent.code).toBe(0)
    expect(sent.out[0]).toMatch(/^notice [0-9a-f-]{36}: 2 emails queued/)
    expect(await runJobs()).toBe(2)
    expect(provider.to(pending)).toEqual([])
    for (const address of [a, b]) {
      const [mail] = provider.to(address)
      expect(mail!.subject).toBe('Nexgile will use a new subprocessor: Example Mail Ltd')
      expect(mail!.text).toContain('From 15 January 2027, Example Mail Ltd will process customer data for Nexgile Cloud and Specs: sends the email of Nexgile Cloud.')
      const t = linkToken(mail!.text, 'unsubscribe')
      expect(mail!.headers['List-Unsubscribe']).toBe(`<${PUBLIC}${UNSUBSCRIBE}?t=${encodeURIComponent(t)}>`)
      expect(mail!.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    }

    const twice = await admin([...NOTIFY, '--send'])
    expect(twice.code).toBe(0)
    expect(twice.out[0]).toContain('was sent before, to 2; nobody was told again')
    expect(await queued()).toEqual([])

    const [event] = await auditRows(w.t.admin, null, 'legal.subprocessor_notice_sent')
    expect(event).toMatchObject({ actor_type: 'operator', actor_id: 'ops@nexgile.test', target_type: 'subprocessor_notice', details: { provider: 'Example Mail Ltd', starts_on: '2027-01-15', recipients: 2 } })
    const listed = await admin(['list'])
    expect(listed.out.slice(0, 2)).toEqual(['confirmed\t2', 'waiting for confirmation\t1'])
    expect(listed.out[2]).toContain('Example Mail Ltd\tstarts 2027-01-15\t2 told\tops@nexgile.test\tsends the email of Nexgile Cloud')
    expect(listed.out.join('\n')).not.toContain(a)
  })

  test('the emails are spread to half of PLATFORM_EMAIL_MAX_PER_MINUTE a minute', async () => {
    for (let i = 0; i < 3; i++) await w.t.admin`insert into subprocessor_subscribers (id, email, created_at, confirmation_sent_at, confirmed_at) values (${Bun.randomUUIDv7()}, ${uniqueEmail(`spread${i}`, 'example.test')}, ${now()}, ${now()}, ${now()})`
    const code = await runAdmin(['subprocessors', ...NOTIFY, '--send'], {}, { io: { out: () => {}, err: () => {} }, db: w.t.db, config: { ...w.config, email: { ...w.config.email, maxPerMinute: 4 } }, now })
    expect(code).toBe(0)
    expect((await queued()).map((j) => j.run_at.getTime() - START)).toEqual([0, 0, 60_000])
  })
})

describe('leaving', () => {
  async function noticeTo(email: string): Promise<string> {
    expect((await admin([...notify(`Provider ${email.slice(0, 20)}`), '--send'])).code).toBe(0)
    await runJobs()
    return linkToken(provider.to(email)[0]!.text, 'unsubscribe')
  }

  test("a mail client's one-click POST (multipart or urlencoded, no cookie) deletes the address, audited; again is 200; GET changes nothing", async () => {
    for (const form of ['multipart', 'urlencoded'] as const) {
      const email = await confirmed(`one-click-${form}`)
      const t = await noticeTo(email)
      const url = `${BASE}${UNSUBSCRIBE}?t=${encodeURIComponent(t)}`
      const get = await w.fetch(url, { method: 'GET', redirect: 'manual' })
      expect(get.status).toBe(405)
      expect(await entry(email)).toBeDefined()
      const body = form === 'multipart' ? (() => {
        const f = new FormData()
        f.set('List-Unsubscribe', 'One-Click')
        return f
      })() : new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
      const res = await w.fetch(url, { method: 'POST', body, redirect: 'manual' })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(await entry(email)).toBeUndefined()
      expect((await w.fetch(url, { method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) })).status).toBe(200)
      const events = (await auditRows(w.t.admin, null, 'legal.subprocessor_list_unsubscribed')).filter((e) => e.target_id === hex(email))
      expect(events).toEqual([{ org_id: null, action: 'legal.subprocessor_list_unsubscribed', actor_type: 'anonymous', actor_id: null, target_type: 'email_address', target_id: hex(email), details: { via: 'one_click' } }])
    }
  })

  test("the page's JSON form deletes it too; a confirmation token, or none, is 400", async () => {
    const email = await confirmed('page')
    const t = await noticeTo(email)
    const row = (await entry(email))!
    const confirmToken = signListToken(w.config.notifications.unsubscribeKey, { entryId: row.id, purpose: 'confirm' }, now())
    const json = (body: unknown) => w.fetch(`${BASE}${UNSUBSCRIBE}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(BASE).origin }, body: JSON.stringify(body) })
    expect((await json({ t: confirmToken })).status).toBe(400)
    expect((await json({})).status).toBe(400)
    expect(await entry(email)).toBeDefined()
    expect((await json({ t })).status).toBe(200)
    expect(await entry(email)).toBeUndefined()
    const [event] = (await auditRows(w.t.admin, null, 'legal.subprocessor_list_unsubscribed')).filter((e) => e.target_id === hex(email))
    expect(event!.details).toEqual({ via: 'page' })
  })
})

describe('the job and the retention', () => {
  test('an address that left before its email, or that was suppressed since, gets nothing; a bounce suppresses it', async () => {
    const gone = uniqueEmail('gone', 'example.test')
    await subscribe(gone)
    await w.t.admin`delete from subprocessor_subscribers where email = ${gone}`
    const suppressed = uniqueEmail('suppressed', 'example.test')
    await subscribe(suppressed)
    await w.t.admin`insert into email_suppressions (address_hash, reason) values (${addressHash(suppressed)}, 'complaint')`
    expect(await runJobs()).toBe(2)
    expect(provider.messages).toEqual([])

    const bounces = uniqueEmail('bounces', 'example.test')
    await subscribe(bounces)
    provider.failWith(() => new EmailPermanentError('bounced', 'mailbox does not exist'))
    await runJobs()
    const [row] = (await w.t.admin`select reason from email_suppressions where address_hash = ${addressHash(bounces)}`) as Array<{ reason: string }>
    expect(row).toEqual({ reason: 'bounce' })
  })

  test('a provider that fails for a while makes the job throw, so the queue retries it', async () => {
    const email = uniqueEmail('retry', 'example.test')
    await subscribe(email)
    const [job] = await queued()
    provider.failWith(() => new Error('connection reset'))
    await expect(sendListEmail(options, job!.payload, { db: w.t.db, jobId: job!.id, log: logger, now })).rejects.toThrow('connection reset')
    await sendListEmail(options, job!.payload, { db: w.t.db, jobId: job!.id, log: logger, now })
    expect(provider.to(email)).toHaveLength(1)
  })

  test('unconfirmed addresses go after 7 days; confirmed ones stay', async () => {
    const kept = await confirmed('kept')
    const fresh = uniqueEmail('fresh', 'example.test')
    await subscribe(fresh)
    w.clock.now += 6 * DAY
    expect(await runSubprocessorListRetention(w.t.db, now())).toBe(0)
    w.clock.now += DAY + HOUR
    expect(await runSubprocessorListRetention(w.t.db, now())).toBe(1)
    expect(await entry(fresh)).toBeUndefined()
    expect(await entry(kept)).toBeDefined()
  })
})
