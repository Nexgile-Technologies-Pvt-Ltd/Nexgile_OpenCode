import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileMailer, inboxLink, type Mail, MailDelayed, MailRefused, smtpMailer } from '../index.ts'
import { baseLink, harmLink, pagesLink, sourcesLink, stopsLink } from '../mail/outbox.ts'
import { mailText, type Line } from '../mail/texts.ts'
import { startMailServer, type TestMailServer } from '../testing/index.ts'

const line = (change: Partial<Line> = {}): Line => ({ about: 'approval', kind: 'asked', until: new Date('2027-01-06T09:00:00Z'), link: 'https://agents.example.com/areas/finance/inbox/a1', ...change })
const area = { name: 'Finance', timeZone: 'Europe/Berlin' }
const inbox = 'https://agents.example.com/areas/finance/inbox'
const reply = { nobody: 'Nobody reads replies' }

describe('the words', () => {
  test('one thing', () => {
    expect(mailText({ area, lines: [line()], hasMore: false, inbox })).toEqual({
      subject: 'Finance: an approval waits',
      text: [
        'An approval waits for you.',
        'Until Wednesday, 6 January 2027 at 10:00 CET',
        'https://agents.example.com/areas/finance/inbox/a1',
        '',
        'Everything that waits for you in Finance: https://agents.example.com/areas/finance/inbox',
        '',
        'This email was sent by a program. Nobody reads a reply to it: what you decide, you decide on the page.',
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

  test('a day that somebody has set stands in front of our own', () => {
    const { text } = mailText({ area, lines: [line({ wantedBy: '2027-01-12' })], hasMore: false, inbox })
    expect(text).toStartWith('An approval waits for you.\nSomebody waits for it, and has set a day: Tuesday, 12 January 2027\nUntil Wednesday, 6 January 2027 at 10:00 CET\n')
  })

  test('a stop that somebody forgot has no end of its own', () => {
    const stop = line({ about: 'stop', kind: 'still_stopped', until: null, link: stopsLink('https://agents.example.com/', 'finance') })
    const { subject, text } = mailText({ area, lines: [stop], hasMore: false, inbox })
    expect(subject).toBe('Finance: a stop still holds')
    expect(text.split('\n').slice(0, 3)).toEqual(['A stop still holds after one day. Let it go on, or leave it as it is.', 'https://agents.example.com/areas/finance/agents', ''])
    expect(mailText({ area, lines: [stop, line()], hasMore: false, inbox }).subject).toBe('Finance: 2 things wait')
  })

  test('a text that can hurt somebody: the subject says it, also between other things, and nothing says what it is', () => {
    const text = line({ about: 'harm', until: null, link: harmLink('https://agents.example.com/', 'finance', 'run:r 1') })
    const mail = mailText({ area, lines: [text], hasMore: false, inbox })
    expect(mail.subject).toBe('Finance: look at a text now, somebody may need help')
    expect(mail.text.split('\n').slice(0, 3)).toEqual(['A text came in that can hurt somebody, or that says that somebody may hurt themselves. Look at it now, and help if somebody needs it.', 'https://agents.example.com/areas/finance/runs/r%201', ''])
    expect(mailText({ area, lines: [text, line()], hasMore: true, inbox }).subject).toBe(mail.subject)
    // what did not get in has no run: the first page of the area names it
    expect(harmLink('https://agents.example.com', 'finance', 'refused:t1:500')).toBe('https://agents.example.com/areas/finance')
  })

  test('a yes that led to nothing does not wait for an answer', () => {
    const { subject, text } = mailText({ area, lines: [line({ kind: 'not_done', until: null })], hasMore: false, inbox })
    expect(subject).toBe('Finance: an approval led to nothing')
    expect(text.split('\n').slice(0, 3)).toEqual(['What you approved was not done. Its page says why.', 'https://agents.example.com/areas/finance/inbox/a1', ''])
  })

  test('runs that are stopped until an operator decides, because of a revoked key', () => {
    const { subject, text } = mailText({ area, lines: [line({ about: 'stop', kind: 'asked', until: null, link: stopsLink('https://agents.example.com', 'finance') })], hasMore: false, inbox })
    expect(subject).toBe('Finance: a stop waits')
    expect(text.split('\n').slice(0, 2)).toEqual(['Runs are stopped until you decide. Let them go on, or end them.', 'https://agents.example.com/areas/finance/agents'])
  })

  test('approved documents with a new version: how many, and no name', () => {
    const { subject, text } = mailText({ area, lines: [line({ about: 'page', kind: 'changed', until: null, pages: ['newer', 'newer'], link: pagesLink('https://agents.example.com/', 'finance') })], hasMore: false, inbox })
    expect(subject).toBe('Finance: approved documents need you')
    expect(text.split('\n').slice(0, 4)).toEqual(['Approved documents have a new version. No agent decides with them until you have looked at it and approved it.', '2 documents', 'https://agents.example.com/areas/finance/pages', ''])
  })

  test('a knowledge base with a new version, or with an approval that ends: what is asked, and no name', () => {
    const mail = (base: NonNullable<Line['base']>) => mailText({ area, lines: [line({ about: 'base', kind: 'changed', until: null, base, link: baseLink('https://agents.example.com/', 'finance', 'refund-rules') })], hasMore: false, inbox })
    const { subject, text } = mail('waits')
    expect(subject).toBe('Finance: a knowledge base needs you')
    expect(text.split('\n').slice(0, 3)).toEqual(['A knowledge base has a new version. Until you approve it, agents go on with the one before.', 'https://agents.example.com/areas/finance/knowledge-bases/refund-rules', ''])
    expect(mail('ends').text).toStartWith('The last day of the approval of a knowledge base is near.')
    expect(mail('over').text).toStartWith('The last day of the approval of a knowledge base is over, so no agent decides by it any more.')
    expect(mail('worse').text).toStartWith('A knowledge base finds less than before. Since its last change, some of the questions whose answer is known do not find it any more.')
    expect(mail('worse_model').text).toStartWith('A knowledge base finds less than before. Another model compares the meaning of its texts now, and some of the questions whose answer is known do not find it any more.')
  })

  test('approved documents whose last day is near or over: how many of each, and no name', () => {
    const mail = (pages: NonNullable<Line['pages']>) => mailText({ area, lines: [line({ about: 'page', kind: 'changed', until: null, pages, link: pagesLink('https://agents.example.com/', 'finance') })], hasMore: false, inbox })
    const link = 'https://agents.example.com/areas/finance/pages'
    const { subject, text } = mail(['ends', 'over', 'ends', 'newer'])
    expect(subject).toBe('Finance: approved documents need you')
    expect(text.split('\n').slice(0, 8)).toEqual([
      'Approved documents have a new version. No agent decides with them until you have looked at it and approved it.', '1 document',
      'The last day of approved documents is over, so no agent decides with them any more. Approve them again if they still hold, or withdraw them.', '1 document',
      'The last day of approved documents is near. After it no agent decides with them. Approve them for longer if they still hold.', '2 documents',
      link, '',
    ])
    expect(mail(['ends']).text.split('\n').slice(0, 3)).toEqual(['The last day of approved documents is near. After it no agent decides with them. Approve them for longer if they still hold.', '1 document', link])
  })

  test('an answer that was not right: what was wrong about each number and table, and nothing of the case', () => {
    const answers = [{ title: 'Turnover', entry: 'number/turnover', times: { number: 1, time: 2, rows: 0 } }, { title: 'Order', entry: 'object/order', times: { number: 0, time: 0, rows: 1 } }]
    const { subject, text } = mailText({ area, lines: [line({ about: 'map', kind: 'not_right', until: null, link: sourcesLink('https://agents.example.com/', 'finance'), answers })], hasMore: false, inbox })
    expect(subject).toBe('Finance: an answer was not right')
    expect(text.split('\n').slice(0, 6)).toEqual([
      'Somebody said that an answer with these entries of the business map was not right. Look at what was wrong about it, and have the meaning of the entry changed if it is not what people mean.',
      '',
      '- "Turnover" (number/turnover): the number (once), the time (2 times)',
      '- "Order" (object/order): the rows (once)',
      '',
      'https://agents.example.com/areas/finance/sources',
    ])
  })

  test('entries of the business map: what is not used comes first, then what is used until a day, each with those who use it', () => {
    const entry = (n: number, more: Partial<NonNullable<Line['entries']>[0]> = {}): NonNullable<Line['entries']>[0] => ({
      title: `Entry ${n}`, entry: `rule/r${n}`, kind: 'document', state: 'stopped', until: null, changes: [{ effect: 'broken', code: 'gone', place: 'x', text: `Sentence ${n} is gone.` }], usedBy: { workflows: [], agents: [] }, ...more,
    })
    const named = (...titles: string[]) => titles.map(title => ({ id: title, title }))
    const until = new Date('2027-01-18T09:00:00Z')
    const mail = (entries: NonNullable<Line['entries']>) => mailText({ area, lines: [line({ about: 'map', kind: 'changed', until: null, link: sourcesLink('https://agents.example.com/', 'finance'), entries })], hasMore: false, inbox })
    const { subject, text } = mail([
      entry(1, { state: 'asked', until, usedBy: { workflows: named('A', 'B', 'C', 'D', 'E'), agents: named('X') } }),
      entry(2, { usedBy: { workflows: [], agents: named('X') } }),
      entry(3, { usedBy: { workflows: named('A'), agents: [] } }),
      entry(4),
    ])
    expect(subject).toBe('Finance: entries of the business map need you')
    expect(text.split('\n').slice(1, 12)).toEqual([
      '',
      'Not used any more:',
      '- "Entry 2" (rule/r2): Sentence 2 is gone. Used by the agent "X".',
      '- "Entry 3" (rule/r3): Sentence 3 is gone. Used by the workflow "A".',
      '- "Entry 4" (rule/r4): Sentence 4 is gone.',
      '',
      'Used until Monday, 18 January 2027 at 10:00 CET, and not after it without your word:',
      '- "Entry 1" (rule/r1): Sentence 1 is gone. Used by the workflows "A", "B", "C" and 2 more.',
      '',
      'https://agents.example.com/areas/finance/sources',
      '',
    ])
    // a last day is nothing that anybody can answer, so the words are others, alone and among other changes (#1680)
    const dated = (n: number, day: string, over = false) => entry(n, { kind: 'dates', ...(!over && { state: 'asked', until }), changes: [{ effect: over ? 'broken' : 'maybe', code: over ? 'over' : 'ends', place: 'valid', text: `Its last day ${over ? 'was' : 'is'} ${day}.` }] })
    expect(mail([dated(5, '2027-01-18'), dated(6, '2027-01-12'), dated(7, '2027-01-03', true)]).text.split('\n').slice(0, 9)).toEqual([
      'The last day of these entries of the business map is near, or it is over. Nobody can say here that they are still right: have a new version of the package made that names a later day.',
      '',
      'Not used any more:',
      '- "Entry 7" (rule/r7): Its last day was 2027-01-03.',
      '',
      'Used to the end of the last day, and not after it until a new version names a later one:',
      '- "Entry 5" (rule/r5): Its last day is 2027-01-18.',
      '- "Entry 6" (rule/r6): Its last day is 2027-01-12.',
      '',
    ])
    const [first] = mail([entry(8), dated(9, '2027-01-18')]).text.split('\n')
    expect(first).toBe('The sources of these entries of the business map are not as they were when the entries were approved. Say whether each one is still right, or have it changed. Of others, the last day is near or over: those need a new version of the package that names a later day.')
    const many = (count: number) => mail(Array.from({ length: count }, (_, n) => entry(n))).text
    expect(many(20)).not.toContain('more.')
    expect(many(21)).toContain('\n\nAnd 1 more.\n')
  })

  test('the link of an entry holds its id as one part of the path', () => {
    expect(inboxLink('https://a.example//', 'finance', 'x/../y?z')).toBe('https://a.example/areas/finance/inbox/x%2F..%2Fy%3Fz')
  })
})

test('a mailer that writes files, for a machine without a mail server', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-mail-'))
  try {
    const mailer = fileMailer(join(folder, 'mail'))
    for (let i = 0; i < 2; i++) await mailer.send({ id: 'one', to: 'mia@acme.test', subject: 'Hello', text: 'Text', reply })
    expect(await readdir(join(folder, 'mail'))).toEqual(['one.txt'])
    expect(await readFile(join(folder, 'mail', 'one.txt'), 'utf8')).toBe('To: mia@acme.test\nSubject: Hello\nReply-To: Nobody reads replies\n\nText')
    // its files lie beside it, and a name is no way out of the folder
    await mailer.send({ id: 'two', to: 'mia@acme.test', subject: 'Hello', text: 'Text', reply, files: [{ name: '../../use.csv', type: 'text/csv', bytes: new TextEncoder().encode('a,b') }] })
    expect((await readdir(join(folder, 'mail'))).toSorted()).toEqual(['one.txt', 'two-use.csv', 'two.txt'])
    expect(await readFile(join(folder, 'mail', 'two-use.csv'), 'utf8')).toBe('a,b')
  } finally {
    await rm(folder, { recursive: true })
  }
})

test('two programs write the same mail with its design at once: whoever reads the folder sees the whole of it each time', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-mail-'))
  try {
    // large enough that a file is not written in one go
    const mail = { id: 'one', to: 'mia@acme.test', subject: 'Hello', text: 'x'.repeat(1_000_000), html: 'y'.repeat(1_000_000), pictures: [], reply }
    const senders = Promise.all([fileMailer(folder), fileMailer(folder)].map(async (mailer) => {
      for (let times = 0; times < 20; times++) await mailer.send(mail)
    }))
    let isOver = false
    void senders.finally(() => (isOver = true))
    const sizes = new Set<number>()
    while (!isOver) {
      const text = await readFile(join(folder, 'one.txt'), 'utf8').catch(() => null)
      if (text !== null) sizes.add(text.length)
      await Bun.sleep(1)
    }
    await senders
    expect([...sizes]).toEqual([`To: mia@acme.test\nSubject: Hello\nReply-To: Nobody reads replies\n\n`.length + 1_000_000])
    expect((await readdir(folder)).toSorted()).toEqual(['one.html', 'one.txt'])
  } finally {
    await rm(folder, { recursive: true })
  }
})

describe('a mail server', () => {
  let server: TestMailServer
  beforeAll(async () => {
    server = await startMailServer()
  })
  afterAll(() => server.stop())
  beforeEach(() => server.reset())
  const mailerOf = (requireTls = false, url = server.url) => smtpMailer({ url, from: 'Agents <agents@example.com>', requireTls })
  const send = async (requireTls = false, to = 'mia@acme.test') => {
    const mailer = mailerOf(requireTls)
    try {
      await mailer.send({ id: 'n-1', to, subject: 'Finance: an approval waits', text: 'Grüße', reply })
    } finally {
      await mailer.close()
    }
  }
  const errorOf = (work: Promise<void>) => work.then(() => null, (error: unknown) => error as Error)

  test('takes the mail as text, with an id that is the same the second time', async () => {
    await send()
    const received = server.mails.join()
    expect(received).toContain('Message-ID: <n-1@example.com>')
    expect(received).toContain('Auto-Submitted: auto-generated')
    expect(received).toContain('To: mia@acme.test')
    expect(received).toContain('Content-Type: text/plain; charset=utf-8')
    expect(received).not.toContain('text/html')
  })

  test('says to whoever presses Reply that nobody reads it, or gets the answer to the one who does', async () => {
    const mailer = smtpMailer({ url: server.url, from: 'agents@example.com', requireTls: false })
    const replyTo = async (to: Mail['reply']): Promise<string | undefined> => {
      server.reset()
      await mailer.send({ id: 'n-3', to: 'mia@acme.test', subject: 'x', text: 'y', reply: to })
      return /^Reply-To: (.*)$/m.exec(server.mails.join().replaceAll('\r', ''))?.[1]
    }
    try {
      // the address is one of ours, because a reply has to go somewhere
      expect(await replyTo({ nobody: 'Nobody reads replies' })).toMatch(/^"?Nobody reads replies"? <agents@example\.com>$/)
      expect(await replyTo({ to: 'service@example.com' })).toBe('service@example.com')
    } finally {
      await mailer.close()
    }
  })

  test('takes a mail with files: each has its name, its kind and every byte', async () => {
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) % 256)
    const mailer = mailerOf()
    try {
      // a part of a larger buffer, as a file is that was cut out of one
      await mailer.send({ id: 'n-2', to: 'mia@acme.test', subject: 'Use by agent', text: 'Its lines are in the file.', reply, files: [
        { name: 'use of Köln.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: bytes.subarray(1000, 4000) }, { name: 'use.csv', type: 'text/csv; charset=utf-8', bytes: new TextEncoder().encode('a;ä\r\n') },
      ] })
    } finally {
      await mailer.close()
    }
    const received = server.mails.join()
    expect(received).toContain('Content-Type: multipart/mixed')
    expect(received).toContain('Message-ID: <n-2@example.com>')
    const parts = received.split(/\r\n--[-=\w]+(?:--)?/).slice(1).map((part) => {
      const [head, ...body] = part.trim().split('\r\n\r\n')
      return { head: head!.replaceAll(/\r\n\s+/g, ' '), body: body.join('\r\n\r\n') }
    }).filter(({ head }) => head.includes('Content-Disposition: attachment'))
    expect(parts.map(({ head }) => /filename\S*=(.*)$/m.exec(head)![1])).toEqual([expect.stringContaining('K%C3%B6ln'), 'use.csv'])
    expect(parts[0]!.head).toContain('spreadsheetml.sheet')
    expect(Buffer.from(parts[0]!.body, 'base64').equals(Buffer.from(bytes.subarray(1000, 4000)))).toBe(true)
  })

  test('says no for ever, or not now, or nothing at all; no address is in the error', async () => {
    server.answers.recipient = '550 5.1.1 <mia@acme.test> does not exist'
    const refused = await errorOf(send())
    expect(refused).toBeInstanceOf(MailRefused)
    expect(refused!.message).not.toContain('acme.test')
    expect((refused as MailRefused).code).toBe('550_5_1_1')
    server.answers.recipient = '451 come back later'
    expect(await errorOf(send())).toBeInstanceOf(MailDelayed)
    server.answers.recipient = 'hang'
    expect(await errorOf(send())).toBeInstanceOf(MailDelayed)
    server.answers.recipient = '250 ok'
    // what is no address never reaches the server
    for (const to of ['nobody', '']) expect(await errorOf(send(false, to))).toBeInstanceOf(MailRefused)
  })

  test('refuses the login or the sender: a fault of the settings, so the mail is kept and tried again', async () => {
    server.answers.login = '535 5.7.8 agents is not known'
    const noLogin = await errorOf(send())
    expect(noLogin).toBeInstanceOf(MailDelayed)
    expect((noLogin as MailDelayed).code).toBe('535_5_7_8')
    server.answers.login = '235 come in'
    server.answers.sender = '553 not for you'
    expect(await errorOf(send())).toBeInstanceOf(MailDelayed)
  })

  test('says at the address what it has against the login, the sender or the relay: the mail is kept as well', async () => {
    for (const recipient of [
      // Postfix, which waits with every no until the address
      '554 5.7.1 <mia@acme.test>: Recipient address rejected: Access denied',
      '554 5.7.1 <mia@acme.test>: Relay access denied',
      '553 5.7.1 <agents@example.com>: Sender address rejected: not owned by user agents@example.com',
      '550 5.1.8 <agents@example.com>: Sender address rejected: Domain not found',
      '550 5.1.7 bad address syntax',
      // Microsoft 365
      '550 5.7.64 TenantAttribution; Relay Access Denied',
      '550 5.4.1 Relay Access Denied',
      "550 5.1.90 Your message can't be sent because you've reached your daily limit",
      '550 5.2.2 Submission quota exceeded',
      // Exim, which has no longer codes
      '550 relay not permitted',
      '550 Please turn on SMTP Authentication in your mail client',
      '503 need login first',
    ]) {
      server.answers.recipient = recipient
      expect([recipient, (await errorOf(send()))?.name]).toEqual([recipient, 'MailDelayed'])
    }
    server.answers.recipient = '250 ok'
    for (const end of ['554 5.2.252 SendAsDenied; agents@example.com not allowed to send as boss@example.com', '550 5.7.1 looks like spam', '554 no']) {
      server.answers.end = end
      expect([end, (await errorOf(send()))?.name]).toEqual([end, 'MailDelayed'])
    }
    expect(server.mails).toEqual([])
  })

  test('does not know the address: that is the only no for ever, in every way in which servers say it', async () => {
    for (const recipient of [
      '550 5.1.1 <mia@acme.test>: Recipient address rejected: User unknown in virtual mailbox table',
      '550 5.1.1 <relay.sender@login.test>: Recipient address rejected: User unknown in local recipient table',
      '550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup',
      '550 5.4.1 Recipient address rejected: Access denied',
      '550 5.2.1 Mailbox disabled',
      '550 5.5.0 Requested action not taken: mailbox unavailable',
      '550 Unrouteable address',
    ]) {
      server.answers.recipient = recipient
      expect([recipient, (await errorOf(send()))?.name]).toEqual([recipient, 'MailRefused'])
    }
  })

  test('takes its time, as one that looks for viruses or an Exchange does: the mail goes out once', async () => {
    await Promise.all((['greeting', 'end'] as const).map(async (when) => {
      const slow = await startMailServer()
      slow.waitMs[when] = 11_000
      try {
        await mailerOf(false, slow.url).send({ id: 'n-1', to: 'mia@acme.test', subject: 'x', text: 'y', reply })
        expect(slow.mails).toHaveLength(1)
      } finally {
        await slow.stop()
      }
    }))
  }, 30_000)

  test('is left at once when the program ends, also in the middle of a mail', async () => {
    server.waitMs.end = 60_000
    const mailer = mailerOf()
    const sending = errorOf(mailer.send({ id: 'n-1', to: 'mia@acme.test', subject: 'x', text: 'y', reply }))
    while (server.mails.length === 0) await Bun.sleep(5)
    const at = performance.now()
    await mailer.close()
    expect(await sending).toMatchObject({ name: 'MailDelayed', code: 'EABORT' })
    expect(performance.now() - at).toBeLessThan(1_000)
  })

  test('is asked at the start whether it takes the login, without a mail', async () => {
    const check = async (url = server.url) => {
      const mailer = mailerOf(false, url)
      return await errorOf(mailer.check()).finally(() => mailer.close())
    }
    expect(await check()).toBeNull()
    expect(server.mails).toEqual([])
    server.answers.login = '535 no'
    expect(await check()).toMatchObject({ name: 'MailDelayed', code: '535' })
    expect(await check('smtp://127.0.0.1:1')).toMatchObject({ name: 'MailDelayed', code: 'ECONNREFUSED' })
  })

  test('that takes no password: says so for the one in the address, and takes a token in its place, which is asked for again when it is refused', async () => {
    server.takes = (token) => token === 'second'
    expect(await errorOf(send())).toMatchObject({ name: 'MailDelayed', code: '535_5_7_139' })
    expect(server.logins).toEqual([{ user: 'agents', password: 'made-up' }])

    const asked: Array<string | null> = []
    const given = ['first', 'second', 'second', 'third', 'fourth']
    const mailer = smtpMailer({ url: server.url.replace('agents:made-up@', ''), from: 'Agents <agents@example.com>', requireTls: false, token: { user: 'agents@example.com', get: async (refused) => (asked.push(refused), given.shift()!) } })
    const mail = { to: 'mia@acme.test', subject: 'Finance: an approval waits', text: 'Grüße', reply }
    server.logins.length = 0
    await mailer.check()
    expect(asked).toEqual([null, 'first'])
    expect(server.logins).toEqual(['first', 'second'].map((token) => ({ user: 'agents@example.com', token })))
    // each connection asks for one: whoever gives it knows whether the last one still holds
    await mailer.send({ id: 'n-1', ...mail })
    expect([asked.length, server.mails.length]).toEqual([3, 1])
    // one that is refused twice is a fault of the settings, and the mail is kept
    expect(await errorOf(mailer.send({ id: 'n-2', ...mail }))).toMatchObject({ name: 'MailDelayed', code: '535_5_7_3' })
    expect([asked, server.mails.length]).toEqual([[null, 'first', 'first', 'first', 'third'], 1])
    await mailer.close()
  })

  test('is not asked when there is no token to sign in with: the error says why, in the words of whoever gives it', async () => {
    server.takes = () => true
    const mailer = smtpMailer({ url: server.url.replace('agents:made-up@', ''), from: 'agents@example.com', requireTls: false, token: { user: 'agents@example.com', get: () => Promise.reject(new Error('The secret of the client has ended.')) } })
    for (const work of [mailer.check(), mailer.send({ id: 'n-1', to: 'mia@acme.test', subject: 'x', text: 'y', reply })]) {
      expect(await errorOf(work)).toMatchObject({ name: 'MailDelayed', code: 'no_token', message: 'no_token: The secret of the client has ended.', why: 'The secret of the client has ended.' })
    }
    expect([server.logins, server.mails]).toEqual([[], []])
    await mailer.close()
  })

  test('that cannot encrypt gets nothing, when encryption is asked for, and the code says which mistake it is', async () => {
    expect(await errorOf(send(true))).toMatchObject({ name: 'MailDelayed', code: 'no_encryption' })
    // it says yes and speaks on without encryption
    server.answers.encryption = '220 go on'
    expect(await errorOf(send(true))).toBeInstanceOf(MailDelayed)
    expect(server.mails).toEqual([])
    // smtps:// at a port where encryption begins later
    const mailer = mailerOf(true, server.url.replace('smtp:', 'smtps:'))
    expect(await errorOf(mailer.check()).finally(() => mailer.close())).toMatchObject({ name: 'MailDelayed', code: 'handshake' })
  })

  test('an address of another kind, and a sender without an address, are faults of the settings', () => {
    expect(() => smtpMailer({ url: 'http://mail.example.com', from: 'a@example.com', requireTls: true })).toThrow('smtps://')
    expect(() => smtpMailer({ url: 'smtps://mail.example.com', from: 'Agents', requireTls: true })).toThrow('sender')
  })
})
