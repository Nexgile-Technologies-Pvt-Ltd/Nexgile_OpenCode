/**
 * SWI-4 (#2274): what reaches a project's address in an office, through the route and the jobs:
 *
 * - **50 emails with a false sender**, each made in another way, from a failed check to a colleague's own signed email that somebody
 *   sends on: none is taken, and nothing of one is stored.
 * - What the usual mail programs make of "Forward": the words of the one who forwards, the quoted email with its sender, pictures in the
 *   text, an email attached as a file, names in other alphabets. A list and an address that nobody confirmed are refused.
 * - 40 MB, and 500 emails within an hour from ten people, handed in several times and in any order, as mail servers do that try again.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_MAIL_LIMITS, KnowledgeFileDetail, KnowledgeMailAddressResult } from '@nexgile/platform-client'
import { emlFile, type MadeMessage } from '@nexgile/file-readers/testing/message-file'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { createAttachmentsHandler } from '../../attachments.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { processExtractor } from '../../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../ingest.ts'
import { ATTACHMENTS_JOB, INGEST_JOB } from '../../queue.ts'
import { goodResults, resultsField, signature } from './mail-file.ts'

setDefaultTimeout(300_000)

const DOMAIN = 'in.nexgile.test'
const SECRET = 'm'.repeat(40)
const COMPANY = 'fabrikam.test'
let w: OrgsWorld
let app: WorldApp
let A = ''
let project = ''
let address = ''
let owner: Person
let globex: Person
let eddie: Person
const editors: Array<{ person: Person; email: string }> = []
const EDDIE = `eddie@${COMPANY}`

beforeAll(async () => {
  w = await orgsWorld({ config: { inboundMail: { domain: DOMAIN, secrets: [SECRET] } } })
  const c = await twoOrgs(w, 'office')
  A = c.orgA.id
  owner = c.members.A.owner
  globex = c.members.B.owner
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_mail', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await flags.refresh()
  app = w.app({ deps: { flags } })
  for (const email of [EDDIE, ...Array.from({ length: 9 }, (_, i) => `editor${i}@${COMPANY}`)]) {
    const person = await w.signIn(email)
    await addMember(w, A, person, 'editor')
    editors.push({ person, email })
  }
  eddie = editors[0]!.person
  const by = { userId: owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(A, async (tx) => {
    const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    const made = await createProject(tx, sctx, by, { name: 'Office', key: 'OFF', description: 'SWI-4', visibility: 'private' })
    for (const { person } of editors) await putMember(tx, sctx, by, made.id, person.userId, 'editor')
    return made.id
  }, { userId: owner.userId })
  const res = await app.call(eddie, 'PUT', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-mail-address`, {})
  address = KnowledgeMailAddressResult.parse(res.body).mail!.address
}, 120_000)
afterAll(async () => {
  await w?.close()
})

const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const places = conversionPlaces(() => 4)
const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })
async function work(): Promise<void> {
  const ingest = createIngestHandler(() => ({ objects: app.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }), places)
  const attach = createAttachmentsHandler(() => ({ objects: app.deps.objects, extractor, enabled: () => true, refuses: async () => false, audit: w.deps.auditSink, config: w.deps.config.knowledge }), places)
  for (;;) {
    const jobs = (await w.t.admin`select id, kind, payload from jobs where kind in (${INGEST_JOB}, ${ATTACHMENTS_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
    if (jobs.length === 0) return
    for (const job of jobs) {
      await (job.kind === INGEST_JOB ? ingest(job.payload, jobCtx()) : attach(job.payload, jobCtx()))
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    }
  }
}
const bytes = (text: string) => new TextEncoder().encode(text)
const together = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))
/** Hands in the bytes of an email as the mail service does; the answer in one word. */
async function hand(raw: Uint8Array, to = address): Promise<'taken' | 'not taken' | 'later' | number> {
  const res = await app.fetch(new URL('/api/v1/webhooks/mail', BASE).href, {
    method: 'POST',
    headers: { 'content-type': 'message/rfc822', 'content-length': String(raw.byteLength), 'x-nexgile-mail-to': encodeURIComponent(to), 'x-nexgile-mail-secret': SECRET },
    body: raw as Uint8Array<ArrayBuffer>,
  })
  if (res.status !== 202) return res.status
  const body = (await res.json()) as { taken: boolean; later?: boolean }
  return body.taken ? 'taken' : body.later ? 'later' : 'not taken'
}
let n = 0
const mail = (fields: readonly string[], message: MadeMessage = {}): Uint8Array =>
  together(bytes([...fields, `Message-ID: <${++n}@mail.test>`].map((f) => `${f}\r\n`).join('')), emlFile({ subject: `Mail ${n}`, from: ['Eddie Editor', EDDIE], to: [['Specs', address]], date: '2026-12-21T09:30:00Z', text: `Text ${n}.`, ...message }))
type Row = { id: string; name: string; contentType: string; createdBy: string }
const list = async () => {
  const out: Row[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const res: { body: { items: Row[]; nextCursor: string | null } } = await app.call(owner, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    out.push(...res.body.items)
    cursor = res.body.nextCursor ?? null
  }
  return out
}
const stored = async () => ((await w.t.admin`select (select count(*)::int from knowledge_files where org_id = ${A}) as files, (select count(*)::int from objects where org_id = ${A}) as objects, (select count(*)::int from knowledge_mails where org_id = ${A}) as mails`) as Array<{ files: number; objects: number; mails: number }>)[0]!
const textOf = async (id: string) => ((await w.t.admin`select string_agg(c.text, e'\n' order by c.ordinal) as text from knowledge_chunks c join knowledge_files f on f.id = c.file_id and f.current_version = c.version where f.id = ${id}`) as Array<{ text: string | null }>)[0]!.text ?? ''

// ── false senders ────────────────────────────────────────────────────────────

const evil = 'evil.test'
/** The checks of a domain that stands behind the email, but is not the sender's. */
const others = (domain: string) => goodResults(domain)
const from = (line: string) => (raw: Uint8Array) => bytes(new TextDecoder('latin1').decode(raw).replace(/^From: .*$/m, line))
const same = (raw: Uint8Array) => raw
const FALSE: ReadonlyArray<readonly [name: string, make: () => Uint8Array]> = [
  // a check of the own domain failed, whatever else passed
  ...(['fail', 'softfail', 'permerror'] as const).map((r) => [`SPF ${r}, signed well`, () => mail([resultsField({ spf: [r, COMPANY], dkim: [['pass', COMPANY]], dmarc: ['pass', COMPANY] })])] as const),
  ...(['fail', 'permerror', 'policy'] as const).map((r) => [`DKIM ${r}, SPF passes`, () => mail([resultsField({ spf: ['pass', COMPANY], dkim: [[r, COMPANY]] })])] as const),
  ['DMARC fails, the rest passes', () => mail([resultsField({ spf: ['pass', COMPANY], dkim: [['pass', COMPANY]], dmarc: ['fail', COMPANY] })])],
  ['one signature of two failed', () => mail([resultsField({ dkim: [['pass', COMPANY], ['fail', COMPANY]], spf: ['pass', COMPANY] })])],
  ['a check of a part of the company failed', () => mail([resultsField({ dkim: [['fail', `mail.${COMPANY}`]], spf: ['pass', COMPANY] })])],
  // nothing was proven
  ...(['none', 'neutral', 'temperror'] as const).map((r) => [`SPF ${r} and no signature`, () => mail([resultsField({ spf: [r, COMPANY] })])] as const),
  ...(['none', 'neutral', 'temperror'] as const).map((r) => [`DKIM ${r} and no SPF`, () => mail([resultsField({ dkim: [[r, COMPANY]] }), signature(COMPANY)])] as const),
  ['nothing was checked', () => mail([resultsField({})])],
  ['no field with results', () => mail([])],
  // the checks are those of somebody else
  ['another domain passes everything', () => mail([others(evil)])],
  ['a domain that begins with the company\'s', () => mail([others(`${COMPANY}.${evil}`)])],
  ['a domain that ends like the company\'s', () => mail([others(`not${COMPANY}`)])],
  ['the end that all addresses here have', () => mail([others('test')])],
  ['a domain below the company\'s', () => mail([others(`guest.${COMPANY}`)])],
  ['DMARC passes for another domain', () => mail([resultsField({ spf: ['pass', COMPANY], dmarc: ['pass', evil] })])],
  ['a domain that only looks the same', () => mail([others('fabrıkam.test')])],
  // results that the sender wrote
  ['good results below our own bad ones', () => mail([resultsField({ spf: ['fail', COMPANY] }), goodResults(COMPANY)])],
  ['good results below our own of another domain', () => mail([others(evil), goodResults(COMPANY)])],
  ['good results by another service', () => mail([resultsField({ spf: ['pass', COMPANY], dkim: [['pass', COMPANY]] }, 'mx.evil.test')])],
  ['good results by a service that is called nearly like ours', () => mail([resultsField({ spf: ['pass', COMPANY], dkim: [['pass', COMPANY]] }, `mx.cloudflare.net.${evil}`)])],
  ['good results in a comment of ours', () => mail([`Authentication-Results: mx.cloudflare.net; spf=fail (mx.cloudflare.net: helo spf=pass smtp.mailfrom=a@${COMPANY}; dkim=pass header.d=${COMPANY}) smtp.mailfrom=a@${COMPANY}`])],
  ['the address as the quoted name of the envelope', () => mail([`Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom="${EDDIE}"@${evil}`])],
  ['good results in a quoted name', () => mail([`Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom="a@x; spf=pass smtp.mailfrom=b@${COMPANY}"@${evil}`])],
  ['a name of the envelope that hides the domain', () => mail([`Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=${COMPANY}@${evil}`])],
  ['results in another field', () => mail([`X-Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=a@${COMPANY}`])],
  ['results in the text', () => together(bytes(`\r\n${goodResults(COMPANY)}\r\n`), mail([]))],
  ['our word that somebody passed the chain on', () => mail([`Authentication-Results: mx.cloudflare.net; arc=pass header.d=${COMPANY}; spf=pass smtp.mailfrom=a@${evil}`])],
  // who it says it is from
  ['two senders in two lines', () => mail([others(evil), `From: Mallory <mallory@${evil}>`])],
  ['two senders in one line', () => from(`From: Mallory <mallory@${evil}>, Eddie <${EDDIE}>`)(mail([others(evil)]))],
  ['the address as the name of another one', () => from(`From: "${EDDIE}" <mallory@${evil}>`)(mail([others(evil)]))],
  ['the address in a comment', () => from(`From: mallory@${evil} (${EDDIE})`)(mail([others(evil)]))],
  ['two addresses in brackets', () => from(`From: <mallory@${evil}> <${EDDIE}>`)(mail([others(evil)]))],
  ['a route in the brackets', () => from(`From: <@${COMPANY},@${evil}:mallory@${evil}>`)(mail([others(evil)]))],
  ['the owner as the group of another address', () => from(`From: ${EDDIE}: mallory@${evil};`)(mail([others(evil)]))],
  ['the right one stands in Sender and Reply-To only', () => mail([others(evil), `Sender: ${EDDIE}`, `Reply-To: ${EDDIE}`], { from: ['Mallory', `mallory@${evil}`] })],
  ['no sender at all', () => from('X-From: nobody')(mail([goodResults(COMPANY)]))],
  // a real email of a colleague that somebody sends on as it is
  ['a signed email that went to others', () => mail([resultsField({ spf: ['pass', evil], dkim: [['pass', COMPANY]] }), signature(COMPANY)], { to: [['Board', `board@${COMPANY}`]] })],
  ['the same with our address in a second To', () => mail([resultsField({ spf: ['pass', evil], dkim: [['pass', COMPANY]] }), `To: ${address}`, signature(COMPANY)], { to: [['Board', `board@${COMPANY}`]] })],
  ['the same with our address in a field that is not signed', () => mail([resultsField({ spf: ['pass', evil], dkim: [['pass', COMPANY]] }), signature(COMPANY, 'from:to:subject')], { to: [['Board', `board@${COMPANY}`]], cc: [['Specs', address]] })],
  ['the same with our address in the name', () => mail([resultsField({ spf: ['pass', evil], dkim: [['pass', COMPANY]] }), signature(COMPANY)], { to: [[address, `board@${COMPANY}`]] })],
  ['a signature for a part of the text, with more below it', () => mail([resultsField({ dkim: [['pass', COMPANY]] }), signature(COMPANY, 'from:to:subject', ' l=12;')])],
  ['a signature that does not cover To', () => mail([resultsField({ dkim: [['pass', COMPANY]] }), signature(COMPANY, 'from:subject:date')])],
  // the header itself
  ['a header without an end', () => together(bytes(`${goodResults(COMPANY)}\r\nFrom: ${EDDIE}\r\nX-Long: `), new Uint8Array(300_000).fill(120))],
  ['the good results are below 256 KB of header', () => together(bytes(`X-Long: ${'y'.repeat(270_000)}\r\n`), mail([goodResults(COMPANY)]))],
  ['a line that ends with a return only', () => mail([`${others(evil)}\rAuthentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=a@${COMPANY}`])],
  // an account here, but not one that may
  ['an address with a sign behind a plus', () => from(`From: Eddie <eddie+x@${COMPANY}>`)(mail([goodResults(COMPANY)]))],
]

describe('SWI-4: who says to be somebody else', () => {
  test(`${FALSE.length} emails with a false sender: none is taken, nothing of one is stored, and the right one still is`, async () => {
    expect(FALSE.length).toBeGreaterThanOrEqual(50)
    const before = await stored()
    const taken: string[] = []
    for (const [name, make] of FALSE) {
      w.clock.now += 5_000
      const said = await hand(make())
      if (said !== 'not taken') taken.push(`${name}: ${said}`)
    }
    expect(taken).toEqual([])
    expect(await stored()).toEqual(before)
    // the same email with nothing false about it
    expect(await hand(same(mail([goodResults(COMPANY)])))).toBe('taken')
    expect(await hand(mail([resultsField({ dkim: [['pass', COMPANY]] }), signature(COMPANY)]))).toBe('taken')
    // a person of another organisation, whose address is as good
    const theirs = ((await w.t.admin`select primary_email as email from users where id = ${globex.userId}`) as Array<{ email: string }>)[0]!.email
    expect(await hand(mail([goodResults(theirs.split('@')[1]!)], { from: ['Grace', theirs] }))).toBe('not taken')
    expect((await stored()).mails).toBe(before.mails + 2)
  })
})

// ── what mail programs make of "Forward" ─────────────────────────────────────

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const said = 'We keep the logs for ninety vermilion days.'
const FORWARDED: ReadonlyArray<readonly [program: string, message: MadeMessage]> = [
  ['Gmail', {
    text: `Please file this.\r\n\r\n---------- Forwarded message ---------\r\nFrom: Ada Byron <ada@customer.test>\r\nDate: Mon, 21 Dec 2026 at 10:02\r\nSubject: Retention\r\nTo: Eddie Editor <${EDDIE}>\r\n\r\n${said}\r\n`,
    html: `<div dir="ltr">Please file this.<br><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: <strong class="gmail_sendername">Ada Byron</strong> <span dir="auto">&lt;<a href="mailto:ada@customer.test">ada@customer.test</a>&gt;</span><br>Date: Mon, 21 Dec 2026 at 10:02<br>Subject: Retention<br></div><br><p>${said}</p></div></div>`,
  }],
  ['Outlook', {
    html: `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!-- p.MsoNormal {margin:0cm} --></style></head><body><div class="WordSection1"><p class="MsoNormal">Please file this.<o:p></o:p></p><div id="divRplyFwdMsg"><b>From:</b> Ada Byron &lt;ada@customer.test&gt;<br><b>Sent:</b> Monday, 21 December 2026 10:02<br><b>Subject:</b> Retention</div><p class="MsoNormal">${said}<o:p></o:p></p><img src="cid:logo@01DC"></div></body></html>`,
    attachments: [{ name: 'image001.png', type: 'image/png', bytes: png, inline: 'logo@01DC' }],
  }],
  ['Apple Mail', {
    text: `Please file this.\r\n\r\n> Begin forwarded message:\r\n> \r\n> From: Ada Byron <ada@customer.test>\r\n> Subject: Retention\r\n> Date: 21 December 2026 at 10:02:11 CET\r\n> \r\n> ${said}\r\n`,
    html: `<div>Please file this.<br><div><br><blockquote type="cite"><div>Begin forwarded message:</div><div><b>From: </b>Ada Byron &lt;ada@customer.test&gt;</div><div><b>Subject: </b>Retention</div><br><div>${said}</div></blockquote></div></div>`,
  }],
  ['Thunderbird', {
    text: `Please file this.\r\n\r\n-------- Forwarded Message --------\r\nSubject: \tRetention\r\nDate: \tMon, 21 Dec 2026 10:02:11 +0100\r\nFrom: \tAda Byron <ada@customer.test>\r\n\r\n${said}\r\n`,
    html: `<p>Please file this.</p><div class="moz-forward-container"><br>-------- Forwarded Message --------<table class="moz-email-headers-table"><tbody><tr><th>Subject:</th><td>Retention</td></tr><tr><th>From:</th><td>Ada Byron &lt;ada@customer.test&gt;</td></tr></tbody></table><br><p>${said}</p></div>`,
  }],
]

describe('SWI-4: the mail of an office', () => {
  const addedBy = async (raw: Uint8Array): Promise<Row[]> => {
    w.clock.now += 5_000
    const before = new Set((await list()).map((f) => f.id))
    expect(await hand(raw)).toBe('taken')
    await work()
    return (await list()).filter((f) => !before.has(f.id))
  }

  for (const [program, message] of FORWARDED)
    test(`forwarded by ${program}: the words of both, who wrote the first one, and a picture in the text is no file`, async () => {
      const files = await addedBy(mail([goodResults(COMPANY)], { subject: `Fwd: Retention (${program})`, ...message }))
      expect(files.map((f) => f.name)).toEqual([`Fwd: Retention (${program}).eml`])
      const text = await textOf(files[0]!.id)
      expect(text).toContain('Please file this.')
      expect(text.split(said).length - 1).toBe(1)
      expect(text).toContain('Ada Byron')
      // an address is kept as its domain only
      expect(text).not.toContain('ada@customer.test')
    })

  test('an email attached as a file, with a file of its own: each is a file here, and names in other alphabets stay', async () => {
    const inner = emlFile({ subject: 'Aufbewahrung – Größe & 保管', from: ['Ada Byron', 'ada@customer.test'], to: [['Eddie', EDDIE]], date: '2026-12-20T08:00:00Z', text: said, attachments: [{ name: 'Übersicht für 2027.txt', type: 'text/plain', bytes: 'The cobalt plan of 2027.' }] })
    const files = await addedBy(mail([goodResults(COMPANY)], { subject: 'Zwei Dinge 🧾', attachments: [{ name: 'Aufbewahrung.eml', type: 'message/rfc822', bytes: inner }] }))
    expect(files).toHaveLength(3)
    const names = files.map((f) => f.name).join('\n')
    expect(names).toContain('Zwei Dinge 🧾.eml')
    expect(names).toContain('Übersicht für 2027.txt')
    const texts = (await Promise.all(files.map((f) => textOf(f.id)))).join('\n')
    expect(texts).toContain(said)
    expect(texts).toContain('cobalt plan')
    for (const f of files) expect(KnowledgeFileDetail.parse((await app.call(eddie, 'GET', `/api/v1/orgs/${A}/knowledge/${f.id}`)).body).file).toMatchObject({ status: 'ready', ...(f.id === files.find((x) => x.name === 'Zwei Dinge 🧾.eml')!.id ? { trust: { level: 'conversation' } } : {}) })
  })

  test('subjects that are no file name: slashes, 300 letters, only spaces, orders to the program', async () => {
    const subjects = ['a/b\\c: d?', 'Ü'.repeat(300), '   ', '../../etc/passwd', '=?utf-8?Q?broken', 'one\u0007two']
    const names: string[] = []
    for (const subject of subjects) names.push(...(await addedBy(mail([goodResults(COMPANY)], { subject }))).map((f) => f.name))
    expect(names).toHaveLength(subjects.length)
    for (const name of names) {
      expect(name).toEndWith('.eml')
      expect(name.length).toBeLessThanOrEqual(255)
      expect(name).not.toMatch(/[/\\\u0000-\u001f]/)
    }
  })

  test('a list, a reply of a machine and an address that nobody confirmed are not taken', async () => {
    const before = await stored()
    for (const field of ['List-Id: <news.fabrikam.test>', 'Precedence: bulk', 'Auto-Submitted: auto-replied']) expect(await hand(mail([goodResults(COMPANY), field]))).toBe('not taken')
    await w.t.admin`update users set email_verified = false where id = ${eddie.userId}`
    expect(await hand(mail([goodResults(COMPANY)]))).toBe('not taken')
    await w.t.admin`update users set email_verified = true where id = ${eddie.userId}`
    expect(await stored()).toEqual(before)
  })

  test('24 MB are taken whole; 40 MB are refused before anything is kept, and the next email is taken as usual', async () => {
    const [file] = await addedBy(mail([goodResults(COMPANY)], { subject: 'Large', text: 'The large one.', attachments: [{ name: 'large.bin', bytes: new Uint8Array(17 * 1024 * 1024).fill(7) }] }))
    expect(file!.name).toBe('Large.eml')
    const before = await stored()
    expect(await hand(mail([goodResults(COMPANY)], { attachments: [{ name: 'huge.bin', bytes: new Uint8Array(29 * 1024 * 1024).fill(7) }] }))).toBe(413)
    expect(await stored()).toEqual(before)
    expect(await hand(mail([goodResults(COMPANY)]))).toBe('taken')
  })

  test('500 emails within an hour from ten people, each handed in up to three times in any order: 500 files, none twice; the 51st of a day waits for tomorrow', async () => {
    w.clock.now += 25 * 3_600_000
    owner = await app.signIn(((await w.t.admin`select primary_email as email from users where id = ${owner.userId}`) as Array<{ email: string }>)[0]!.email)
    const before = await stored()
    const mails = Array.from({ length: 500 }, (_, i) => mail([goodResults(COMPANY)], { subject: `Hour ${i}`, from: ['Somebody', editors[i % 10]!.email], text: `Email ${i} of the hour.` }))
    // what a mail server does: it hands in, and again when it did not hear the answer
    let waiting = mails.flatMap((raw, i) => Array.from({ length: 1 + (i % 3) }, () => raw)).sort((a, b) => (a.byteLength * 7919) % 101 - ((b.byteLength * 7919) % 101))
    const heard = { taken: 0, later: 0 }
    const begun = w.clock.now
    for (let minute = 0; waiting.length > 0; minute++) {
      expect(minute).toBeLessThan(60)
      const again: Uint8Array[] = []
      for (let i = 0; i < waiting.length; i += 4) {
        // over the 60 of a minute the service is told to come again
        const said = await Promise.all(waiting.slice(i, i + 4).map((raw) => hand(raw)))
        for (const [k, answer] of said.entries()) {
          expect(['taken', 'later']).toContain(String(answer))
          heard[answer as 'taken' | 'later']++
          if (answer === 'later') again.push(waiting[i + k]!)
        }
        if (again.length > 0) {
          again.push(...waiting.slice(i + 4))
          break
        }
      }
      waiting = again
      w.clock.now += 61_000
    }
    const after = await stored()
    expect({ mails: after.mails - before.mails, files: after.files - before.files, objects: after.objects - before.objects }).toEqual({ mails: 500, files: 500, objects: 500 })
    console.log(`[swi-4] 500 emails, handed in ${heard.taken} times, ${heard.later} times told to come later, in ${Math.round((w.clock.now - begun) / 60_000)} minutes of the clock`)
    const names = (await list()).filter((f) => f.name.startsWith('Hour ')).map((f) => f.name)
    expect(new Set(names).size).toBe(500)
    expect(await hand(mail([goodResults(COMPANY)]))).toBe('not taken')
    expect((await stored()).files).toBe(after.files)
    expect(KNOWLEDGE_MAIL_LIMITS.perPersonDay).toBe(50)
  })
})
