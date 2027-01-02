/** Whether a mail came back: what the reports of mail systems say, which mail of ours each is about, and what each system says by itself. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '../../all/index.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import { type CameBackThere, CAME_BACK, type WrittenByUs } from '../index.ts'
import type { RecordKind } from '../fields.ts'
import { reportIn, whyOf } from '../came-back.ts'
import { type Answers, answering } from './answering.ts'

const SINCE = '2027-03-30T10:00:00.000Z'
const MARK = 'a5b1c9d0-0000-5000-8000-000000000001'
const ours = (more: Partial<WrittenByUs> = {}): WrittenByUs =>
  ({ attempt: attemptOf(1, '2027-03-30T10:59:30.000Z'), uuid: MARK, at: '2027-03-30T10:59:30.000Z', input: { to: ['Kim@northwind.test'], subject: 'Your refund', text: 'It is on its way.' }, output: { mail: 'm1', conversation: 't1' }, ...more })
const second = ours({ attempt: attemptOf(2, '2027-03-30T11:05:00.000Z'), uuid: 'a5b1c9d0-0000-5000-8000-000000000002', at: '2027-03-30T11:05:00.000Z', output: { mail: 'm2', conversation: 't1' } })

interface Reported { address?: string; action?: string; status?: string; said?: string; original?: string | null; head?: string; also?: string }
/** As Gmail and most programs write it (RFC 3464). */
const report = ({ address = 'kim@northwind.test', action = 'failed', status = '5.1.1', said = 'smtp; 550-5.1.1 The email account that you tried to reach does not exist.', original = `Message-ID: <one@mail.acme.test>\r\nX-Nexgile-Call: ${MARK}\r\nSubject: Your refund`, head = '', also = '' }: Reported = {}): string => [
  'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', 'To: support@acme.test', 'Auto-Submitted: auto-replied', 'Subject: Delivery Status Notification (Failure)', ...(head ? [head] : []),
  'Content-Type: multipart/report; boundary="00000000"; report-type=delivery-status', '',
  '--00000000', 'Content-Type: text/plain; charset="UTF-8"', '', '** Address not found **', '', 'Your message was not delivered.',
  '--00000000', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; googlemail.com', 'Arrival-Date: Tue, 30 Mar 2027 03:59:31 -0700 (PDT)', '',
  `Final-Recipient: rfc822; ${address}`, `Action: ${action}`, `Status: ${status}`, `Diagnostic-Code: ${said}`, ' Please try double-checking the address.', 'Last-Attempt-Date: Tue, 30 Mar 2027 04:00:00 -0700 (PDT)', ...(also ? ['', also] : []),
  ...(original === null ? [] : ['--00000000', 'Content-Type: message/rfc822', '', original, '', 'It is on its way.']), '--00000000--', '',
].join('\r\n')
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('a report', () => {
  test('says whom the mail did not reach, why, and which mail it is about', () => {
    const found = reportIn(bytes(report()))!
    expect(found.ones).toEqual([{ address: 'kim@northwind.test', isLate: false, why: 'no_address', said: '550-5.1.1 The email account that you tried to reach does not exist. Please try double-checking the address.' }])
    expect([found.about, found.original!.get('x-nexgile-call')]).toEqual([['<one@mail.acme.test>'], MARK])
  })
  test('of a delay is no end, and one of two addresses can have got it', () => {
    expect(reportIn(bytes(report({ action: 'delayed', status: '4.4.1', said: 'smtp; 421 try later' })))!.ones).toEqual([{ address: 'kim@northwind.test', isLate: true, why: 'not_reached', said: '421 try later Please try double-checking the address.' }])
    const two = reportIn(bytes(report({ also: 'Final-Recipient: rfc822; eva@northwind.test\r\nAction: relayed\r\nStatus: 2.0.0' })))!
    expect(two.ones.map(({ address }) => address)).toEqual(['kim@northwind.test'])
    expect(reportIn(bytes(report({ action: 'delivered', status: '2.0.0' })))).toBeNull()
  })
  test('names the address in the mail, and not the one behind it', () => {
    expect(reportIn(bytes(report({ also: 'Original-Recipient: rfc822;team@northwind.test\r\nFinal-Recipient: rfc822;ben@inside.northwind.test\r\nAction: failed\r\nStatus: 5.2.2' })))!.ones.map(({ address, why }) => [address, why])).toEqual([['kim@northwind.test', 'no_address'], ['team@northwind.test', 'full']])
  })
  test('without these lines says in its head whom it means, and in its words why', () => {
    const old = (words: string) => ['From: Mail Delivery System <Mailer-Daemon@mx.example.test>', 'X-Failed-Recipients: kim@northwind.test, nobody', 'In-Reply-To: <one@mail.acme.test>', 'Content-Type: text/plain', '', words].join('\n')
    expect(reportIn(bytes(old('A message that you sent could not be delivered.\n\n  kim@northwind.test\n    host mx [192.0.2.1]\n    SMTP error: 552 mailbox is full'))))!.toMatchObject({ ones: [{ address: 'kim@northwind.test', isLate: false, why: 'full' }], about: ['<one@mail.acme.test>'], original: null })
    expect(reportIn(bytes(old('Unrouteable address')))!.ones[0]!.why).toBe('no_address')
  })
  test('is no answer of somebody who is away, no receipt that it was read, and no mail of a person who writes about one', () => {
    expect(reportIn(bytes('From: kim@northwind.test\r\nAuto-Submitted: auto-replied\r\nSubject: Away\r\nContent-Type: text/plain\r\n\r\nI am back on Monday.'))).toBeNull()
    expect(reportIn(bytes('From: kim@northwind.test\r\nContent-Type: multipart/report; report-type=disposition-notification; boundary=x\r\n\r\n--x\r\nContent-Type: message/disposition-notification\r\n\r\nFinal-Recipient: rfc822;kim@northwind.test\r\nDisposition: manual-action/MDN-sent-manually; displayed\r\n--x--'))).toBeNull()
    expect(reportIn(bytes('From: kim@northwind.test\r\nSubject: Undeliverable\r\n\r\nFinal-Recipient: rfc822; eva@northwind.test\r\nAction: failed\r\nStatus: 5.1.1'))).toBeNull()
    for (const broken of ['', '\r\n\r\n', 'Content-Type: multipart/report; boundary=', report().slice(0, 400)]) expect(reportIn(bytes(broken))).toBeNull()
    // one that was cut off says what it still says
    expect(reportIn(bytes(report().slice(0, 800)))!.ones.map(({ address }) => address)).toEqual(['kim@northwind.test'])
  })
  test.each([
    ['5.1.1', '', 'no_address'], ['5.1.10', '', 'no_address'], ['5.1.2', '', 'no_address'], ['5.4.4', '', 'no_address'], ['5.2.1', '', 'no_address'], ['5.2.2', '', 'full'], ['4.2.2', '', 'full'], ['5.3.4', '', 'too_large'], ['5.2.3', '', 'too_large'],
    ['5.7.1', '', 'refused'], ['5.7.26', '', 'refused'], ['5.1.8', '', 'refused'], ['4.4.7', '', 'not_reached'], ['5.4.1', '', 'not_reached'], ['5.0.0', '550 User unknown', 'no_address'], ['5.5.0', 'mailbox unavailable', 'no_address'], ['', 'over quota', 'full'],
    ['5.0.0', 'Message rejected as spam', 'refused'], ['5.0.0', '', 'other'], ['', '', 'other'],
  ] as const)('the number %s with "%s" means %s', (status, said, why) => { expect(whyOf(status, said)).toBe(why) })
})

const kindOf = (kind: string, names: readonly string[], number?: string): RecordKind => ({ kind, title: kind, ...(number && { number }), fields: names.map((name) => ({ name, title: name, type: 'text' })) }) as RecordKind
const PERSON = kindOf('Contact', ['Email', 'EmailBouncedReason', 'EmailBouncedDate'])
async function look(system: string, answers: Answers, { sent = [ours()], since = SINCE, kinds = {} }: { sent?: WrittenByUs[]; since?: string; kinds?: Readonly<Record<string, RecordKind>> } = {}): Promise<{ found: CameBackThere[]; asked: Array<{ path: string; query: JsonObject }> }> {
  const parts = answering(sent[0]?.input ?? {}, answers, { at: '2027-03-30T12:00:00.000Z', fields: async (kind) => kinds[kind]!, since, sent } as Parameters<typeof answering>[2])
  const ask = parts.ask.bind(parts)
  // a mail as it goes over the net is a file
  const found = await CAME_BACK[system]!['came-back']!({ ...parts, ask: async (...args: Parameters<typeof ask>) => { const answer = await ask(...args); return args[0].path.endsWith('/$value') ? { ...answer, file: { name: null, type: 'text/plain', bytes: bytes(JSON.parse(new TextDecoder().decode(answer.file!.bytes))) } } : answer } } as never)
  return { found, asked: parts.asked }
}

describe('Gmail', () => {
  const mails = (all: Record<string, { raw: string; thread?: string; at?: string; size?: number }>, own: Record<string, string> = { m1: '<one@mail.acme.test>', m2: '<two@mail.acme.test>' }): Answers => ({
    '/users/me/messages': { messages: Object.keys(all).map((id) => ({ id })), resultSizeEstimate: 1 },
    '/users/me/messages/{id}': ({ values, query }): Json => {
      const id = String(values.id)
      const one = all[id]
      if (!one) return { id, threadId: 't1', payload: { headers: [{ name: 'Message-ID', value: own[id] ?? '<other@x.test>' }] } }
      const about = { id, threadId: one.thread ?? 't1', internalDate: String(Date.parse(one.at ?? '2027-03-30T11:00:00Z')), sizeEstimate: one.size ?? 4_000 }
      return query.format === 'raw' ? { ...about, raw: Buffer.from(one.raw).toString('base64url') } : { ...about, payload: { headers: one.raw.split('\r\n\r\n')[0]!.split('\r\n').map((line) => ({ name: line.split(': ')[0]!, value: line.split(': ').slice(1).join(': ') })) } }
    },
  })
  test('the report names ours by our number, also in another conversation', async () => {
    const { found, asked } = await look('google-workspace', mails({ r1: { raw: report(), thread: 'other' } }), { sent: [ours(), second] })
    expect(found).toEqual([{ attempt: ours().attempt, at: '2027-03-30T11:00:00.000Z', isLate: false, why: 'no_address', who: ['kim@northwind.test'], said: expect.stringContaining('does not exist') }])
    expect(asked[0]!.query).toMatchObject({ q: `{from:mailer-daemon from:postmaster} after:${Date.parse(SINCE) / 1000}`, includeSpamTrash: true })
  })
  test('without our number the number of the mail says it, and the newest of ours is asked first', async () => {
    const { found } = await look('google-workspace', mails({ r1: { raw: report({ original: 'Message-ID: <two@mail.acme.test>' }), at: '2027-03-30T11:10:00Z' } }), { sent: [ours(), second] })
    expect(found.map(({ attempt }) => attempt)).toEqual([second.attempt])
  })
  test('a report about a mail that is none of ours is left alone, whoever it is about', async () => {
    // somebody has written our address as the sender into a mail to the same customer
    expect((await look('google-workspace', mails({ r1: { raw: report({ original: 'Message-ID: <forged@bad.test>' }) } }))).found).toEqual([])
    // it is about a mail of another run, or of a colleague
    expect((await look('google-workspace', mails({ r1: { raw: report({ original: 'X-Nexgile-Call: a5b1c9d0-0000-5000-8000-000000000009\r\nMessage-ID: <one@mail.acme.test>' }) } }))).found).toEqual([])
    // it came before ours went out
    expect((await look('google-workspace', mails({ r1: { raw: report(), at: '2027-03-30T10:50:00Z' } }))).found).toEqual([])
  })
  test('one that names no mail counts for the last of ours in its conversation to this address', async () => {
    const all = (address: string, thread = 't1') => mails({ r1: { raw: report({ original: null, address }), thread, at: '2027-03-30T11:10:00Z' } })
    expect((await look('google-workspace', all('KIM@northwind.test'), { sent: [ours(), second] })).found.map(({ attempt }) => attempt)).toEqual([second.attempt])
    expect((await look('google-workspace', all('eva@northwind.test'))).found).toEqual([])
    expect((await look('google-workspace', all('kim@northwind.test', 'other'))).found).toEqual([])
  })
  test('of a very large one only the head is read', async () => {
    const { found, asked } = await look('google-workspace', mails({ r1: { raw: report({ head: 'X-Failed-Recipients: kim@northwind.test\r\nIn-Reply-To: <one@mail.acme.test>' }), size: 30_000_000 } }))
    expect(found).toMatchObject([{ attempt: ours().attempt, why: 'other', who: ['kim@northwind.test'] }])
    expect(asked.some(({ query }) => query.format === 'raw')).toBe(false)
  })
  test('an empty mailbox says that it is one, and another answer does not', async () => {
    expect((await look('google-workspace', { '/users/me/messages': { resultSizeEstimate: 0 } })).found).toEqual([])
  })
})

describe('Outlook', () => {
  const sent = (mailbox?: string) => ours({ input: { ...ours().input, ...(mailbox && { mailbox }) }, output: { mail: 'm1', conversation: 'talk' } })
  const answers = (raw: string, box = '/me'): Answers => ({ [`${box}/messages`]: { value: [{ id: 'r1', conversationId: 'talk', receivedDateTime: '2027-03-30T11:00:00Z' }] }, [`${box}/messages/{mail}/$value`]: raw, [`${box}/messages/{mail}`]: { internetMessageId: '<one@mail.acme.test>' } })
  test('a report is found by its class, and its mail by the number that Exchange gave it', async () => {
    const { found, asked } = await look('microsoft-365', answers(report({ status: '5.1.10', said: 'smtp;550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup', original: 'Message-ID: <one@mail.acme.test>' })), { sent: [sent()] })
    expect(found).toMatchObject([{ attempt: ours().attempt, why: 'no_address', isLate: false, said: expect.stringContaining('RecipientNotFound') }])
    expect(String(asked[0]!.query.$filter)).toBe(`receivedDateTime ge 2027-03-30T10:00:00Z and singleValueExtendedProperties/Any(ep: ep/id eq 'String 0x001A' and startswith(ep/value, 'REPORT.'))`)
  })
  test('in the mailbox of a team it is looked for there', async () => {
    const { found, asked } = await look('microsoft-365', answers(report({ original: 'Message-ID: <one@mail.acme.test>' }), '/users/{mailbox}'), { sent: [sent('support@acme.test')] })
    expect([found.length, asked.every(({ path }) => path.startsWith('/users/{mailbox}/'))]).toEqual([1, true])
  })
  test('that a mail was read is no report', async () => {
    expect((await look('microsoft-365', answers('Content-Type: multipart/report; report-type=disposition-notification; boundary=x\r\n\r\n--x\r\nContent-Type: message/disposition-notification\r\n\r\nFinal-Recipient: rfc822;kim@northwind.test\r\n--x--'), { sent: [sent()] })).found).toEqual([])
  })
})

describe('the other systems say it themselves', () => {
  test('HubSpot, at the message', async () => {
    const message = (id: string, more: JsonObject = {}): JsonObject => ({ id, conversationsThreadId: '9', type: 'MESSAGE', direction: 'OUTGOING', createdAt: '2027-03-30T10:59:40Z', text: 'It is on its way.', recipients: [{ deliveryIdentifier: { type: 'HS_EMAIL_ADDRESS', value: 'kim@northwind.test' } }], status: { statusType: 'SENT' }, ...more })
    const failed = { statusType: 'FAILED', failureDetails: { errorMessage: 'Recipient address does not exist', errorMessageTokens: {} } }
    const sent = [ours({ input: { ticket: '42', text: 'It is on its way.' }, output: {} })]
    const answers = (results: JsonObject[]): Answers => ({ '/conversations/conversations/2026-09/threads': { results: [{ id: '9' }] }, '/conversations/conversations/2026-09/threads/{thread}/messages': { results } })
    expect((await look('hubspot', answers([message('1', { status: failed }), message('2', { text: 'Something else', status: failed })]), { sent })).found).toEqual([{ attempt: ours().attempt, at: '2027-03-30T10:59:40.000Z', isLate: false, why: 'no_address', who: ['kim@northwind.test'], said: 'Recipient address does not exist' }])
    expect((await look('hubspot', answers([message('1'), message('3', { status: failed, createdAt: '2027-03-30T09:00:00Z' })]), { sent })).found).toEqual([])
  })
  test('Salesforce, at the contact or the lead, for the last mail before', async () => {
    const sent = [ours({ output: { to: 'kim@northwind.test' }, input: { case: '500000000000001AAA' } }), ours({ ...second, output: { sent: [{ person: '003', to: 'Kim@northwind.test' }, { person: '004', to: "o'neill@northwind.test" }], leftOut: [] }, input: {} })]
    const row = { Email: 'kim@northwind.test', EmailBouncedReason: '550 5.2.2 The mailbox is full', EmailBouncedDate: '2027-03-30T11:20:00.000+0000' }
    const { found, asked } = await look('salesforce', { '/query': ({ query }) => ({ done: true, totalSize: 1, records: String(query.q).includes('FROM Contact') ? [row] : [row] }) }, { sent, kinds: { Contact: PERSON, Lead: PERSON } })
    expect(found).toEqual([{ attempt: second.attempt, at: '2027-03-30T11:20:00.000Z', isLate: false, why: 'full', who: ['kim@northwind.test'], said: '550 5.2.2 The mailbox is full' }])
    expect(asked.length).toBe(2)
    expect(JSON.stringify(asked[0]!.query)).toContain("o\\\\'neill@northwind.test")
  })
  test('Salesforce, when the account may not see it: that is said, and not that nothing came back', async () => {
    await expect(look('salesforce', {}, { sent: [ours({ output: { to: 'kim@northwind.test' } })], kinds: { Contact: kindOf('Contact', ['Email']), Lead: kindOf('Lead', ['Email']) } })).rejects.toThrow('may not see in Salesforce whether mail')
  })
  test('Dynamics 365, when it could not send it', async () => {
    const id = 'a5b1c9d0-0000-5000-8000-000000000001'
    const { found } = await look('dynamics', { '/{set}': { value: [{ activityid: id.toUpperCase(), torecipients: 'kim@northwind.test;', modifiedon: '2027-03-30T11:02:00Z' }] } }, { sent: [ours({ output: { message: id, to: 'kim@northwind.test' } })] })
    expect(found).toMatchObject([{ attempt: ours().attempt, who: ['kim@northwind.test'], isLate: false }])
  })
})

test('each action that says so has its function, and the fields that it names', () => {
  const those = Object.entries(APPS).flatMap(([app, { actions, older = {} }]) => [...Object.entries(actions), ...Object.entries(older).flatMap(([name, all]) => all.map((one) => [name, one] as const))].flatMap(([name, { came_back: about }]) => (about ? [[app, name, about.code] as const] : [])))
  expect(those.every(([app, , code]) => CAME_BACK[app]?.[code] !== undefined)).toBe(true)
  // every version of an action that sends an email, where the system can say it
  expect([...new Set(those.map(([app, name]) => `${app} ${name}`))].sort()).toEqual([
    'docusign send-for-signing', 'docusign send-template',
    'dynamics answer-case', 'google-workspace answer-mail', 'google-workspace send-mail', 'hubspot answer-customer', 'microsoft-365 answer-all', 'microsoft-365 answer-mail', 'microsoft-365 forward-mail', 'microsoft-365 send-mail',
    'salesforce answer-case', 'salesforce send-email', 'salesforce send-email-from-template',
  ])
  for (const [app, name] of those) for (const one of [APPS[app]!.actions[name]!, ...(APPS[app]!.older?.[name] ?? [])]) expect([app, name, one.version, one.came_back !== undefined]).toEqual([app, name, one.version, true])
})
