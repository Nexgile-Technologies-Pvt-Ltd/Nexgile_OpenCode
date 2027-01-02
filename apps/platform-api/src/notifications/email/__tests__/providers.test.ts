/** The three email providers (PLT-12 step 5): log files, memory, and SMTP against a fake server. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { EmailPermanentError, EmailTransientError, EmailUnansweredError, errorText, fromNamed, nameOf, scrubAddresses, sendForPage, type EmailMessage } from '../provider.ts'
import { createLogProvider, mimeText } from '../providers/log.ts'
import { MemoryEmailProvider } from '../providers/memory.ts'
import { createSmtpProvider, domainOf, smtpError } from '../providers/smtp.ts'
import { closedPort, startFakeSmtp, type FakeSmtp } from './fake-smtp.ts'

const msg = (o: Partial<EmailMessage> = {}): EmailMessage => ({
  to: 'person@example.test',
  from: 'Nexgile <no-reply@nexgile.example>',
  subject: 'A thread needs you: Fix the build',
  text: 'Open the thread: https://app.nexgile.example/o/acme/agents/w/1',
  html: '<p>Open the <a href="https://app.nexgile.example/o/acme/agents/w/1">thread</a></p>',
  headers: { 'X-Nexgile-Notification': 'thread.needs_you' },
  idempotencyKey: '0195d8a4-6c1e-7a00-8000-0000000000f1',
  ...o,
})
const signal = () => AbortSignal.timeout(5000)

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('another name before the same address', () => {
  test('keeps the address, whatever stood before it', () => {
    for (const [from, product] of [['Nexgile Staging <no-reply@nexgile.example>', 'Nexgile Staging'], ['"Nexgile, Inc." <no-reply@nexgile.example>', 'Nexgile, Inc.'], ['no-reply@nexgile.example', undefined], ['<no-reply@nexgile.example>', undefined]] as const) {
      expect(nameOf(from)).toBe(product)
      expect(fromNamed(from, 'Rain & Lamps')).toBe('"Rain & Lamps" <no-reply@nexgile.example>')
    }
  })

  test('a name cannot end the quotation, add an address or begin another header', async () => {
    const bad = 'Rain" <evil@evil.test>, \r\nBcc: x@evil.test\\\u202e'
    const from = fromNamed('Nexgile <no-reply@nexgile.example>', bad)
    expect(from).toBe('"Rain evil@evil.test , Bcc: x@evil.test" <no-reply@nexgile.example>')
    const smtp = startFakeSmtp()
    const p = createSmtpProvider({ url: smtp.url, requireTls: false })
    cleanups.push(() => smtp.stop(), () => void p.close?.())
    await p.send(msg({ from }), signal())
    await p.send(msg({ from: fromNamed('Nexgile <no-reply@nexgile.example>', 'Müller & Söhne, Köln'), idempotencyKey: '0195d8a4-6c1e-7a00-8000-0000000000f2' }), signal())
    expect(smtp.messages.map((m) => m.from)).toEqual(['no-reply@nexgile.example', 'no-reply@nexgile.example'])
    expect(smtp.messages[0]!.data.split('\r\n\r\n')[0]).not.toMatch(/^Bcc:/m)
  })

  test('what is no address stays as it is, and so does one without another name', () => {
    expect(fromNamed('', 'Rain')).toBe('')
    expect(fromNamed('Nexgile <a@nexgile.example>', ' "\u202e ')).toBe('Nexgile <a@nexgile.example>')
  })
})

describe('log provider', () => {
  test('one multipart/alternative file per message, named <time>-<outbox id>.eml, private; the log names the file, not the address', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'emails-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const { logger, entries } = createCapturingLogger({ level: 'info' })
    const p = createLogProvider({ dir: join(dir, 'emails'), log: logger, now: () => new Date('2026-11-30T12:00:00.000Z') })
    const r = await p.send(msg(), signal())
    const files = readdirSync(join(dir, 'emails'))
    expect(files).toEqual(['2026-11-30T12-00-00-000Z-0195d8a4-6c1e-7a00-8000-0000000000f1.eml'])
    expect(r.providerMessageId).toBe(`log:${files[0]}`)
    // POSIX permission bits, which Windows does not have
    if (process.platform !== 'win32') expect(statSync(join(dir, 'emails', files[0]!)).mode & 0o777).toBe(0o600)
    const text = readFileSync(join(dir, 'emails', files[0]!), 'utf8')
    expect(text).toContain('Content-Type: multipart/alternative; boundary="nexgile-')
    expect(text).toContain('Content-Type: text/plain; charset=utf-8')
    expect(text).toContain('Content-Type: text/html; charset=utf-8')
    expect(text).toContain('Open the thread: https://app.nexgile.example/o/acme/agents/w/1')
    expect(text).toContain('X-Nexgile-Notification: thread.needs_you')
    const line = entries().find((e) => e.event === 'email_logged')
    expect(line).toMatchObject({ outbox_id: '0195d8a4-6c1e-7a00-8000-0000000000f1', file: files[0] })
    expect(JSON.stringify(entries())).not.toContain('person@example.test')
    // the same idempotency key again: the same file, nothing new
    expect(await p.send(msg({ subject: 'changed' }), signal())).toEqual(r)
    expect(readdirSync(join(dir, 'emails'))).toHaveLength(1)
  })

  test('headers are one line each; non-ASCII is RFC 2047 encoded', () => {
    const text = mimeText(msg({ subject: 'Hi\r\nBcc: someone@evil.test', headers: { 'X-Nexgile-Notification': 'digest' }, to: 'Zoë <zoe@example.test>' }), 'id@x', new Date(0))
    const headerBlock = text.split('\r\n\r\n')[0]!
    expect(headerBlock.split('\r\n').some((l) => l.startsWith('Bcc:'))).toBe(false)
    expect(headerBlock).toContain('Subject: Hi Bcc: someone@evil.test')
    expect(headerBlock).toContain(`To: =?UTF-8?B?${Buffer.from('Zoë <zoe@example.test>').toString('base64')}?=`)
  })
})

describe('memory provider', () => {
  test('keeps accepted messages once per idempotency key; failWith throws for the next sends', async () => {
    const p = new MemoryEmailProvider()
    p.failWith(() => new EmailTransientError('later'), 2)
    await expect(p.send(msg(), signal())).rejects.toBeInstanceOf(EmailTransientError)
    await expect(p.send(msg(), signal())).rejects.toBeInstanceOf(EmailTransientError)
    const a = await p.send(msg(), signal())
    const b = await p.send(msg(), signal())
    expect(a).toEqual(b)
    expect(p.messages).toHaveLength(1)
    expect(p.attempts).toBe(4)
    expect(p.to('PERSON@example.test')).toHaveLength(1)
  })
})

describe('smtp provider', () => {
  let smtp: FakeSmtp
  const start = (o?: { starttls?: boolean }) => {
    smtp = startFakeSmtp(o)
    cleanups.push(() => smtp.stop())
    return smtp
  }

  test('sends with the outbox id as the Message-ID local part and the headers unchanged', async () => {
    const s = start()
    const p = createSmtpProvider({ url: s.url, requireTls: false })
    cleanups.push(() => void p.close?.())
    const r = await p.send(msg({ headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'X-Nexgile-Notification': 'thread.needs_you' } }), signal())
    expect(r.providerMessageId).toBe('<0195d8a4-6c1e-7a00-8000-0000000000f1@nexgile.example>')
    expect(s.messages).toHaveLength(1)
    expect(s.messages[0]!.to).toEqual(['person@example.test'])
    expect(s.messages[0]!.data).toContain('Message-ID: <0195d8a4-6c1e-7a00-8000-0000000000f1@nexgile.example>')
    expect(s.messages[0]!.data).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
    expect(s.messages[0]!.data).toContain('X-Nexgile-Notification: thread.needs_you')
  })

  test('451 is transient, 550 5.1.1 an invalid address, 554 a rejection; the reply text keeps no address', async () => {
    const s = start()
    const p = createSmtpProvider({ url: s.url, requireTls: false })
    cleanups.push(() => void p.close?.())
    s.replyToData.push('451 4.3.0 try again later')
    const transient = await p.send(msg(), signal()).then(() => null, (e) => e)
    expect(transient).toBeInstanceOf(EmailTransientError)
    expect(transient.message).toContain('SMTP 451')

    s.replyToRcpt.push('550 5.1.1 <person@example.test>: mailbox unknown')
    const invalid = await p.send(msg(), signal()).then(() => null, (e) => e)
    expect(invalid).toBeInstanceOf(EmailPermanentError)
    expect(invalid.kind).toBe('invalid_address')
    expect(invalid.message).not.toContain('person@example.test')
    expect(errorText(invalid)).toContain('<address>')

    s.replyToData.push('554 5.7.1 message refused')
    const rejected = await p.send(msg(), signal()).then(() => null, (e) => e)
    expect(rejected).toBeInstanceOf(EmailPermanentError)
    expect(rejected.kind).toBe('rejected')
    expect(s.messages).toHaveLength(0)
  })

  test('a server that does not answer is transient; requireTls refuses a server without STARTTLS', async () => {
    const refused = createSmtpProvider({ url: `smtp://127.0.0.1:${closedPort()}`, requireTls: false })
    const err = await refused.send(msg(), signal()).then(() => null, (e) => e)
    expect(err).toBeInstanceOf(EmailTransientError)

    const s = start({ starttls: true })
    const p = createSmtpProvider({ url: s.url, requireTls: true })
    cleanups.push(() => void p.close?.())
    const tls = await p.send(msg(), signal()).then(() => null, (e) => e)
    expect(tls).toBeInstanceOf(Error)
    expect(s.messages).toHaveLength(0)
    const none = startFakeSmtp()
    cleanups.push(() => none.stop())
    const q = createSmtpProvider({ url: none.url, requireTls: true })
    expect(await q.send(msg(), signal()).then(() => 'sent', () => 'refused')).toBe('refused')
    expect(none.messages).toHaveLength(0)
  })

  test('an aborted send is transient', async () => {
    const s = start()
    const p = createSmtpProvider({ url: s.url, requireTls: false })
    cleanups.push(() => void p.close?.())
    const c = new AbortController()
    c.abort()
    await expect(p.send(msg(), c.signal)).rejects.toBeInstanceOf(Error)
  })

  test('a server that has the message and does not say yes yet: a page takes it for sent, and one that never said a word is not', async () => {
    const s = start()
    s.thinksMs = 1_000
    const p = createSmtpProvider({ url: s.url, requireTls: false })
    cleanups.push(() => void p.close?.())
    expect(await p.send(msg(), AbortSignal.timeout(500)).then(() => null, (e) => e)).toBeInstanceOf(EmailUnansweredError)
    // the same once more, and the yes to the first one comes while the page waits: that is not the end of the second one
    await sendForPage(p, msg(), AbortSignal.timeout(750))
    expect(s.messages).toHaveLength(2)
    // with more time it hears the yes
    s.thinksMs = 50
    expect((await p.send(msg(), signal())).providerMessageId).toContain(msg().idempotencyKey)

    const silent = startFakeSmtp({ isSilent: true })
    cleanups.push(() => silent.stop())
    const q = createSmtpProvider({ url: silent.url, requireTls: false })
    cleanups.push(() => void q.close?.())
    const error = await sendForPage(q, msg(), AbortSignal.timeout(200)).then(() => null, (e) => e)
    expect(error).toBeInstanceOf(EmailTransientError)
    expect(error).not.toBeInstanceOf(EmailUnansweredError)
    // a no is a no, whoever waits
    s.thinksMs = 0
    s.replyToData.push('554 5.7.1 message refused')
    await expect(sendForPage(p, msg(), signal())).rejects.toBeInstanceOf(EmailPermanentError)
  })

  test('no mail program answers with "I am on holiday": every email says that a program has written it', async () => {
    const s = start()
    const p = createSmtpProvider({ url: s.url, requireTls: false })
    cleanups.push(() => void p.close?.())
    await p.send(msg(), signal())
    for (const head of [s.messages[0]!.data, mimeText(msg(), 'x@y', new Date(0))].map((text) => text.split(/\r?\n\r?\n/)[0]!)) {
      expect(head).toContain('Auto-Submitted: auto-generated')
      expect(head).toContain('X-Auto-Response-Suppress: OOF, AutoReply')
    }
  })

  test('error mapping and helpers', () => {
    expect(smtpError({ responseCode: 421, response: '421 4.7.0 busy' })).toBeInstanceOf(EmailTransientError)
    expect((smtpError({ responseCode: 552, response: '552 5.2.2 mailbox full' }) as EmailPermanentError).kind).toBe('rejected')
    expect((smtpError({ responseCode: 553, response: '553 5.1.3 bad address' }) as EmailPermanentError).kind).toBe('invalid_address')
    expect(smtpError({ code: 'ECONNECTION', message: 'connect ECONNREFUSED' })).toBeInstanceOf(EmailTransientError)
    expect((smtpError({ code: 'EENVELOPE', message: 'No recipients defined' }) as EmailPermanentError).kind).toBe('invalid_address')
    expect(domainOf('Nexgile <no-reply@mail.nexgile.example>')).toBe('mail.nexgile.example')
    expect(domainOf('no-reply@nexgile.example')).toBe('nexgile.example')
    expect(scrubAddresses('550 <a.b+c@x.example> and d@y.test unknown')).toBe('550 <<address>> and <address> unknown')
  })
})
