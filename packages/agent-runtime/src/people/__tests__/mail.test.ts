import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileMailer, inboxLink, MailDelayed, MailRefused, smtpMailer } from '../index.ts'
import { mailText, type Line } from '../mail/texts.ts'

const line = (change: Partial<Line> = {}): Line => ({ about: 'approval', kind: 'asked', until: new Date('2027-01-06T09:00:00Z'), link: 'https://agents.example.com/areas/finance/inbox/a1', ...change })
const area = { name: 'Finance', timeZone: 'Europe/Berlin' }
const inbox = 'https://agents.example.com/areas/finance/inbox'

describe('the words', () => {
  test('one thing', () => {
    expect(mailText({ area, lines: [line()], hasMore: false, inbox })).toEqual({
      subject: 'Finance: an approval waits',
      text: [
        'An approval waits for you.',
        'Until Wednesday, 6 January 2027 at 10:00 CET',
        'https://agents.example.com/areas/finance/inbox/a1',
        '',
        'Everything that waits for you: https://agents.example.com/areas/finance/inbox',
        '',
        'This email was sent by a program. Answers to it are not read.',
        '',
      ].join('\n'),
    })
  })

  test('several things, each with its own sentence, in the time zone of the area', () => {
    const kinds = ['asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else'] as const
    const { subject, text } = mailText({ area: { name: 'Sales\r\nBcc: x', timeZone: 'America/New_York' }, lines: kinds.map(kind => line({ kind, about: 'question' })), hasMore: false, inbox })
    expect(subject).toBe('Sales Bcc: x: 6 things wait')
    expect(new Set(text.split('\n\n').slice(0, 6).map(part => part.split('\n')[0])).size).toBe(6)
    expect(text).toContain('Until Wednesday, 6 January 2027 at 04:00 GMT-5')
  })

  test('the link of an entry holds its id as one part of the path', () => {
    expect(inboxLink('https://a.example//', 'finance', 'x/../y?z')).toBe('https://a.example/areas/finance/inbox/x%2F..%2Fy%3Fz')
  })
})

test('a mailer that writes files, for a machine without a mail server', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-mail-'))
  try {
    const mailer = fileMailer(join(folder, 'mail'))
    for (let i = 0; i < 2; i++) await mailer.send({ id: 'one', to: 'mia@acme.test', subject: 'Hello', text: 'Text' })
    expect(await readdir(join(folder, 'mail'))).toEqual(['one.txt'])
    expect(await readFile(join(folder, 'mail', 'one.txt'), 'utf8')).toBe('To: mia@acme.test\nSubject: Hello\n\nText')
  } finally {
    await rm(folder, { recursive: true })
  }
})

describe('a mail server', () => {
  let server: Server
  let port = 0
  /** The answer to `RCPT TO`. `hang` closes the line. */
  let recipient = '250 ok'
  let received = ''
  beforeAll(async () => {
    server = createServer(socket => {
      let isData = false
      socket.on('error', () => {})
      socket.write('220 test\r\n')
      socket.on('data', chunk => {
        const text = chunk.toString()
        if (isData) {
          received += text
          if (received.endsWith('\r\n.\r\n')) {
            isData = false
            socket.write('250 kept\r\n')
          }
          return
        }
        for (const command of text.split('\r\n').filter(Boolean)) {
          if (/^RCPT/i.test(command) && recipient === 'hang') return socket.destroy()
          if (/^RCPT/i.test(command)) socket.write(`${recipient}\r\n`)
          else if (/^DATA/i.test(command)) {
            isData = true
            socket.write('354 go on\r\n')
          } else if (/^QUIT/i.test(command)) socket.end('221 bye\r\n')
          else socket.write('250 ok\r\n')
        }
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as { port: number }).port
  })
  afterAll(() => void server.close())
  beforeEach(() => {
    received = ''
    recipient = '250 ok'
  })
  const send = async (requireTls = false, to = 'mia@acme.test') => {
    const mailer = smtpMailer({ url: `smtp://127.0.0.1:${port}`, from: 'Agents <agents@example.com>', requireTls })
    try {
      await mailer.send({ id: 'n-1', to, subject: 'Finance: an approval waits', text: 'Grüße' })
    } finally {
      await mailer.close()
    }
  }
  const errorOf = (work: Promise<void>) => work.then(() => null, (error: unknown) => error as Error)

  test('takes the mail as text, with an id that is the same the second time', async () => {
    await send()
    expect(received).toContain('Message-ID: <n-1@example.com>')
    expect(received).toContain('Auto-Submitted: auto-generated')
    expect(received).toContain('To: mia@acme.test')
    expect(received).toContain('Content-Type: text/plain; charset=utf-8')
    expect(received).not.toContain('text/html')
  })

  test('says no for ever, or not now, or nothing at all; no address is in the error', async () => {
    recipient = '550 5.1.1 <mia@acme.test> does not exist'
    const refused = await errorOf(send())
    expect(refused).toBeInstanceOf(MailRefused)
    expect(refused!.message).not.toContain('acme.test')
    recipient = '451 come back later'
    expect(await errorOf(send())).toBeInstanceOf(MailDelayed)
    recipient = 'hang'
    expect(await errorOf(send())).toBeInstanceOf(MailDelayed)
    recipient = '250 ok'
    // what is no address never reaches the server
    for (const to of ['nobody', '']) expect(await errorOf(send(false, to))).toBeInstanceOf(MailRefused)
  })

  test('that cannot encrypt gets nothing, when encryption is asked for', async () => {
    expect(await errorOf(send(true))).toBeInstanceOf(MailDelayed)
    expect(received).toBe('')
  })

  test('an address of another kind, and a sender without an address, are faults of the settings', () => {
    expect(() => smtpMailer({ url: 'http://mail.example.com', from: 'a@example.com', requireTls: true })).toThrow('smtps://')
    expect(() => smtpMailer({ url: 'smtps://mail.example.com', from: 'Agents', requireTls: true })).toThrow('sender')
  })
})
