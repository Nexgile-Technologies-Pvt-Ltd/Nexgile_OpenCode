/** What mail programs pack around an email (`message-opened.ts`): a signature, `winmail.dat`, an invitation, and what nobody else can read. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { convertMessage } from '../message.ts'
import { attachedFiles, type AttachmentRules } from '../message-parts.ts'
import { emlFile, msgFile, type MadeMessage } from '../testing/message-file.ts'
import { encryptedPackage, type MadeWinmail, signedPackage, winmailFile } from '../testing/packed-email.ts'

const EML = 'message/rfc822'
const MSG = 'application/vnd.ms-outlook'
const TYPES: Readonly<Record<string, string>> = { pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', eml: EML }
const RULES: AttachmentRules = { typeOf: (name) => TYPES[name.split('.').at(-1)!] ?? null, max: 50 }
const decoder = new TextDecoder()

const WRITTEN: MadeMessage = { subject: 'The bridge', from: ['Ada Example', 'ada@acme.test'], date: '2026-03-05T09:30:00Z' }
const FACTS = ['# The bridge', '', '- From: Ada Example (acme.test)', '- Date: 2026-03-05 09:30 UTC']
/** What was signed of a message: it begins with the type of its text. */
const entity = (message: MadeMessage): string => {
  const whole = decoder.decode(emlFile(message))
  return whole.slice(whole.indexOf('Content-Type: '))
}
const INNER: MadeMessage = { text: 'It opens in März.', attachments: [{ name: 'prices.csv', type: 'text/csv', bytes: 'Item,Price\nSteel,400\n' }] }
const signed = (bytes: Uint8Array, name = 'smime.p7m', type = 'application/pkcs7-mime') => ({ name, type, bytes })

async function read(bytes: Uint8Array, type: typeof EML | typeof MSG = EML) {
  const { markdown, notes } = await convertMessage(bytes, type, RULES)
  const files = await attachedFiles(bytes, type, RULES)
  return { text: markdown.split('\n'), notes, files: files.map(({ name, bytes: of }) => [name, decoder.decode(of)]) }
}

describe('a signed email', () => {
  test.each([
    ['in one piece', signedPackage(entity(INNER))],
    ['in pieces, as a program writes it that does not know the length', signedPackage(entity(INNER), { inPieces: 100 })],
    ['signed twice', signedPackage(`Content-Type: application/pkcs7-mime; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(signedPackage(entity(INNER))).toString('base64')}`)],
  ])('%s: its text and its files are there, and no package', async (_, bytes) => {
    for (const type of ['application/pkcs7-mime', 'application/x-pkcs7-mime', 'application/octet-stream']) {
      expect(await read(emlFile({ ...WRITTEN, attachments: [signed(bytes, 'smime.p7m', type)] }))).toEqual({
        text: [...FACTS, '- Attached: prices.csv', '', 'It opens in März.'],
        notes: [],
        files: [['prices.csv', 'Item,Price\nSteel,400\n']],
      })
    }
  })

  test('as another program signs it', async () => {
    const { text, files } = await read(new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', 'signed-by-openssl.eml'))))
    expect(text.at(-1)).toBe('The bridge opens in März.')
    expect(files).toEqual([['prices.csv', 'Item;Price\r\nSteel;400']])
  })

  test('a page stays a page, and the line that a list of readers adds stays too', async () => {
    const page = { text: 'Steel 400', html: '<table><tr><th>Item</th><th>Price</th></tr><tr><td>Steel</td><td>400</td></tr></table>' }
    const made = emlFile({ ...WRITTEN, text: 'Sent to <all> builders', attachments: [signed(signedPackage(entity(page)))] })
    expect((await read(made)).text.slice(5)).toEqual(['Sent to <all> builders', '', '| Item | Price |', '| --- | --- |', '| Steel | 400 |'])
  })

  test('a signature beside the text is no file of the sender', async () => {
    const signatures = [
      { name: 'smime.p7s', type: 'application/pkcs7-signature', bytes: signedPackage(null) },
      { name: 'smime.p7s', type: 'application/x-pkcs7-signature', bytes: signedPackage(null) },
      { name: 'signature.asc', type: 'application/pgp-signature', bytes: '-----BEGIN PGP SIGNATURE-----' },
    ]
    for (const signature of signatures) {
      expect(await read(emlFile({ ...WRITTEN, text: 'It opens in March.', attachments: [signature] }))).toEqual({ text: [...FACTS, '', 'It opens in March.'], notes: [], files: [] })
    }
  })

  test('saved by Outlook: the text stands beside the package, and the files come out of it', async () => {
    const package_ = (bytes: Uint8Array | string, type: string) => [{ name: 'SMIME.p7m', type, bytes }]
    for (const [kind, attachments] of [
      ['IPM.Note.SMIME.MultipartSigned', package_(entity(INNER), 'multipart/signed')],
      ['IPM.Note.SMIME', package_(signedPackage(entity(INNER)), 'application/pkcs7-mime')],
    ] as const) {
      const expected = { text: [...FACTS, '- Attached: prices.csv', '', 'It opens in März.'], notes: [], files: [['prices.csv', 'Item,Price\nSteel,400\n']] }
      expect(await read(msgFile({ ...WRITTEN, kind, text: 'It opens in März.', attachments }), MSG)).toEqual(expected)
      // some versions leave its text out
      expect(await read(msgFile({ ...WRITTEN, kind, attachments }), MSG)).toEqual(expected)
    }
  })

  test('a file that was signed by itself is that file', async () => {
    const made = emlFile({ ...WRITTEN, text: 'The offer.', attachments: [signed(signedPackage('Item,Price'), 'offer.csv.p7m')] })
    expect(await read(made)).toEqual({ text: [...FACTS, '- Attached: offer.csv', '', 'The offer.'], notes: [], files: [['offer.csv', 'Item,Price']] })
  })

  test('packed again and again it ends, and a damaged package is named', async () => {
    let bytes = signedPackage(entity(INNER))
    for (let times = 0; times < 20; times++) bytes = signedPackage(`Content-Type: application/pkcs7-mime; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(bytes).toString('base64')}`)
    const whole = signedPackage(entity(INNER))
    for (const given of [bytes, whole.subarray(0, 200), signedPackage(null), new TextEncoder().encode('no package'), new Uint8Array([0x30, 0x80, 0x30, 0x80, 0x30, 0x80])]) {
      const { text, notes, files } = await read(emlFile({ ...WRITTEN, attachments: [signed(given)] }))
      expect(text).toEqual([...FACTS, '- Attached: smime.p7m'])
      expect(notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['smime.p7m'] }])
      expect(files).toEqual([])
    }
  })

  test('each place at which a package can be cut off is read or named, and nothing fails', async () => {
    const whole = signedPackage('Content-Type: text/plain\r\n\r\nIt opens.', { inPieces: 7 })
    for (let size = 0; size < whole.length; size++) {
      const { text } = await read(emlFile({ ...WRITTEN, text: 'Beside it', attachments: [signed(whole.slice(0, size))] }))
      expect(text).toContain('Beside it')
    }
  })
})

describe('an encrypted email', () => {
  const SAID = 'This email is encrypted. What it says can be read only in the mail program of a person to whom it was sent.'

  test('says so, whatever it was encrypted with', async () => {
    const byOther = await read(new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', 'encrypted-by-openssl.eml'))))
    expect(byOther.text.at(-1)).toBe(SAID)
    const made = await read(emlFile({ ...WRITTEN, attachments: [signed(encryptedPackage())] }))
    expect(made.text).toEqual([...FACTS, '- Attached: smime.p7m', '', SAID])
    expect(made.notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['smime.p7m'] }])
    const both = await read(emlFile({ ...WRITTEN, attachments: [signed(signedPackage(entity({ attachments: [signed(encryptedPackage())] })))] }))
    expect(both).toEqual(made)
    const pgp = [{ name: '', type: 'application/pgp-encrypted', bytes: 'Version: 1' }, { name: 'encrypted.asc', bytes: '-----BEGIN PGP MESSAGE-----\n\nabc\n-----END PGP MESSAGE-----' }]
    expect(await read(emlFile({ ...WRITTEN, attachments: pgp }))).toEqual({ text: [...FACTS, '', SAID], notes: [], files: [] })
  })

  test('in the text itself: the words around it stay, and a signature is no words', async () => {
    const secret = 'Hello,\n-----BEGIN PGP MESSAGE-----\n\nhQEMA0\n=abcd\n-----END PGP MESSAGE-----\nAda'
    expect((await read(emlFile({ ...WRITTEN, text: secret }))).text.slice(5)).toEqual(['Hello,', SAID, 'Ada'])
    const signedText = '-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nIt opens: in March.\n-----BEGIN PGP SIGNATURE-----\n\niQEz\n-----END PGP SIGNATURE-----'
    expect((await read(emlFile({ ...WRITTEN, text: signedText }))).text.slice(5)).toEqual(['It opens: in March.'])
  })
})

describe('winmail.dat', () => {
  const withWinmail = (made: MadeWinmail | Uint8Array, text?: string, type = 'application/ms-tnef') =>
    read(emlFile({ ...WRITTEN, ...(text === undefined ? {} : { text }), attachments: [{ name: 'winmail.dat', type, bytes: made instanceof Uint8Array ? made : winmailFile(made) }] }))
  const PRICES = { title: 'PRICES~1.CSV', longName: 'Preise für März.csv', type: 'text/csv', bytes: 'Item,Price\nSteel,400\n' }

  test('its files are the files of the email, by their long names', async () => {
    const files = [PRICES, { title: 'notes.txt', bytes: 'In the list', isInProperties: true }, { title: 'logo.png', bytes: 'pixels', isHidden: true }]
    for (const type of ['application/ms-tnef', 'application/vnd.ms-tnef', 'application/octet-stream']) {
      expect(await withWinmail({ rich: 'rich', files }, 'It opens in March.', type)).toEqual({
        text: [...FACTS, '- Attached: Preise für März.csv; notes.txt', '', 'It opens in March.'],
        notes: [],
        files: [['Preise für März.csv', PRICES.bytes], ['notes.txt', 'In the list']],
      })
    }
  })

  test('its text counts when the email has none, and one that nobody reads is named', async () => {
    expect((await withWinmail({ text: 'In März.' })).text.slice(5)).toEqual(['In März.'])
    expect((await withWinmail({ html: '<p>On a <b>page</b>.</p>' })).text.slice(5)).toEqual(['On a **page**.'])
    expect((await withWinmail({ oldText: 'In M\u00e4rz.', rich: 'rich' })).text.slice(4)).toEqual(['', 'In März.'])
    const rich = await withWinmail({ rich: 'rich', files: [PRICES] })
    expect(rich.text).toEqual([...FACTS, '- Attached: winmail.dat; Preise für März.csv'])
    expect(rich.notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['winmail.dat'] }])
  })

  test('a name in the code page that the file says', async () => {
    const title = String.fromCharCode(0xd6, 0xe5, 0xed, 0xfb) + '.txt'
    expect((await withWinmail({ page: 1251, files: [{ title, bytes: 'four' }] }, 'See it')).files).toEqual([['Цены.txt', 'four']])
  })

  test('a message in it is named', async () => {
    const { text, notes } = await withWinmail({ files: [{ title: 'The older one', bytes: winmailFile({ text: 'older' }), isMessage: true }] }, 'See it')
    expect(text[4]).toBe('- Attached: The older one.msg')
    expect(notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['The older one.msg'] }])
  })

  test('another file of this name stays one, and wherever it is cut off nothing fails', async () => {
    expect((await withWinmail(new TextEncoder().encode('a list of winners'), 'See it')).text).toContain('- Attached: winmail.dat')
    const whole = winmailFile({ text: 'It opens', files: [PRICES] })
    for (let size = 0; size < whole.length; size += 3) expect((await withWinmail(whole.slice(0, size), 'Beside it')).text).toContain('Beside it')
  })
})

describe('an invitation', () => {
  const calendar = (...lines: string[]) => ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Site visit', ...lines, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  const invite = (bytes: string, name = '') => ({ name, type: 'text/calendar', bytes })
  const WHEN = ['DTSTART;TZID="Europe/Berlin":20270114T100000', 'DTEND;TZID="Europe/Berlin":20270114T113000']
  const whenOf = async (...lines: string[]): Promise<string | undefined> =>
    (await read(emlFile({ ...WRITTEN, subject: 'Site visit', text: 'Come', attachments: [invite(calendar(...lines))] }))).text.find((line) => line.startsWith('- Meeting'))?.slice(11)

  test('the day, the time and the place stand with the email, once, and no file', async () => {
    const long = calendar(...WHEN, 'LOCATION:Old mill\\, gate 3\\nby the', '  river', 'BEGIN:VALARM', 'SUMMARY:Alarm', 'LOCATION:Bed', 'END:VALARM')
    expect(await read(emlFile({ ...WRITTEN, text: 'Please come.', attachments: [invite(long), invite(long, 'invite.ics')] }))).toEqual({
      text: [...FACTS, '- Meeting: Site visit, 2027-01-14 10:00 to 11:30 (Europe/Berlin)', '- Where: Old mill, gate 3 by the river', '', 'Please come.'],
      notes: [],
      files: [],
    })
  })

  test('its own text counts when the email has none, and one that is called off says so', async () => {
    const off = calendar(...WHEN, 'DESCRIPTION:Bring boots.').replace('REQUEST', 'CANCEL')
    const { text } = await read(emlFile({ ...WRITTEN, attachments: [invite(off)] }))
    const expected = ['- Meeting, called off: Site visit, 2027-01-14 10:00 to 11:30 (Europe/Berlin)', '', 'Bring boots.']
    expect(text.slice(4)).toEqual(expected)
    const byStatus = calendar(...WHEN, 'DESCRIPTION:Bring boots.', 'STATUS:CANCELLED')
    expect((await read(emlFile({ ...WRITTEN, attachments: [invite(byStatus)] }))).text.slice(4)).toEqual(expected)
  })

  test('in a signed email, and a second meeting beside the first stays a file', async () => {
    const one = calendar(...WHEN)
    const packed = signedPackage(entity({ text: 'Please come.', attachments: [invite(one)] }))
    const { text } = await read(emlFile({ ...WRITTEN, attachments: [signed(packed), invite(one.replace('0114T', '0115T'), 'second.ics')] }))
    expect(text.slice(4)).toEqual(['- Meeting: Site visit, 2027-01-14 10:00 to 11:30 (Europe/Berlin)', '- Attached: second.ics', '', 'Please come.'])
  })

  test('an answer says who answers what, and another time that is proposed is not the time of the meeting', async () => {
    const answered = (method: string, line: string, ...more: string[]) =>
      calendar(...WHEN, line, ...more).replace('METHOD:REQUEST', `METHOD:${method}`)
    const facts = async (bytes: string) => (await read(emlFile({ ...WRITTEN, attachments: [invite(bytes)] }))).text.slice(4)
    const meeting = '- Meeting: Site visit, 2027-01-14 10:00 to 11:30 (Europe/Berlin)'
    expect(await facts(answered('REPLY', 'ATTENDEE;CN=Anna Miller;PARTSTAT=DECLINED:mailto:anna@hill.test', 'COMMENT:I am away.'))).toEqual(['- Answer: Anna Miller (…@hill.test) does not come. They write: “I am away.”', meeting])
    expect(await facts(answered('REPLY', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@hill.test'))).toEqual(['- Answer: …@hill.test comes.', meeting])
    const other = answered('COUNTER', 'ATTENDEE;CN=Anna Miller;PARTSTAT=TENTATIVE:mailto:anna@hill.test', 'X-MS-OLK-ORIGINALSTART:20270113T090000Z', 'X-MS-OLK-ORIGINALEND:20270113T100000Z')
    expect(await facts(other)).toEqual(['- Answer: Anna Miller (…@hill.test) proposes another time, 2027-01-14 10:00 to 11:30 (Europe/Berlin). Nobody has agreed to it yet.', '- Meeting: Site visit, 2027-01-13 09:00 to 10:00 (UTC)'])
  })

  test('each way to write a time', async () => {
    expect(await whenOf('DTSTART:20270114T090000Z', 'DTEND:20270114T103000Z')).toBe('2027-01-14 09:00 to 10:30 (UTC)')
    expect(await whenOf('DTSTART:20270114T090000')).toBe('2027-01-14 09:00')
    expect(await whenOf('DTSTART:20270114T220000Z', 'DTEND:20270115T020000Z')).toBe('2027-01-14 22:00 to 2027-01-15 02:00 (UTC)')
    expect(await whenOf('DTSTART;TZID=Asia/Tokyo:20270114T090000', 'DTEND;TZID=Europe/Berlin:20270114T060000')).toBe('2027-01-14 09:00 (Asia/Tokyo) to 06:00 (Europe/Berlin)')
    expect(await whenOf('DTSTART;VALUE=DATE:20270114', 'DTEND;VALUE=DATE:20270115')).toBe('2027-01-14')
    expect(await whenOf('DTSTART;VALUE=DATE:20270228', 'DTEND;VALUE=DATE:20270303')).toBe('2027-02-28 to 2027-03-02')
    expect(await whenOf('DTSTART;VALUE=DATE:20270114')).toBe('2027-01-14')
    expect(await whenOf(...WHEN, 'RRULE:FREQ=WEEKLY')).toBe('2027-01-14 10:00 to 11:30 (Europe/Berlin), and again after that')
  })

  test('a whole calendar, or one that says no time, is a file', async () => {
    const two = calendar(...WHEN).replace('END:VEVENT', 'END:VEVENT\r\nBEGIN:VEVENT\r\nUID:2\r\nDTSTART:20270115T090000Z\r\nEND:VEVENT')
    for (const bytes of [two, calendar(), 'nothing of a calendar']) {
      const { text, notes } = await read(emlFile({ ...WRITTEN, text: 'See it', attachments: [invite(bytes, 'plan.ics')] }))
      expect(text[4]).toBe('- Attached: plan.ics')
      expect(notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['plan.ics'] }])
    }
  })

  test('saved by Outlook, which keeps the time in UTC', async () => {
    const meeting = { start: '2027-01-14T09:00:00Z', end: '2027-01-14T10:30:00Z', where: 'Old mill' }
    const made = (kind: string) => read(msgFile({ ...WRITTEN, kind, meeting, text: 'Please come.' }), MSG)
    const lines = (label: string) => [...FACTS, `- ${label}: 2027-01-14 09:00 to 10:30 (UTC)`, '- Where: Old mill', '', 'Please come.']
    expect((await made('IPM.Schedule.Meeting.Request')).text).toEqual(lines('Meeting'))
    expect((await made('IPM.Appointment')).text).toEqual(lines('Meeting'))
    expect((await made('IPM.Schedule.Meeting.Canceled')).text).toEqual(lines('Meeting, called off'))
    expect((await made('IPM.Note')).text).toEqual([...FACTS, '', 'Please come.'])
    const answers = await Promise.all(['Neg', 'Pos', 'Tent'].map((says) => made(`IPM.Schedule.Meeting.Resp.${says}`)))
    expect(answers.map(({ text }) => text.find((line) => line.startsWith('- Answer')))).toEqual(['does not come', 'comes', 'may come, and does not know it yet'].map((says) => `- Answer: Ada Example (…@acme.test) ${says}.`))
    expect(answers[0]!.text).toContain('- Meeting: 2027-01-14 09:00 to 10:30 (UTC)')
  })
})
