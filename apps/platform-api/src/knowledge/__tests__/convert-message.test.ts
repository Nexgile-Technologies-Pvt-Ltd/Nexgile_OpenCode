/**
 * Saved emails (DRD-11, convert/message.ts): `.eml` and `.msg` give the same text for the same message, email addresses
 * are in it by their domain only, a table stays a table, and the attached files come out with their names; a list of files
 * from another process is checked before it is used (attached-files.ts).
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_ATTACHMENTS_MAX } from '@nexgile/platform-client'
import { attachedName } from '../attachments.ts'
import { packFiles, unpackFiles, type AttachedFile } from '../attached-files.ts'
import { domainOf, personOf, withoutAddresses } from '../convert/email-addresses.ts'
import { attachedFiles, convertMessage } from '../convert/message.ts'
import { convertFile } from '../ingest-worker.ts'
import { emlFile, msgFile, type MadeMessage } from './message-file.ts'

const EML = 'message/rfc822'
const MSG = 'application/vnd.ms-outlook'
const KINDS = [
  { type: EML, make: emlFile },
  { type: MSG, make: msgFile },
] as const

const OLDER: MadeMessage = { subject: 'Older one', from: ['Ben Sample', 'ben@globex.test'], text: 'The older text.', attachments: [{ name: 'deep.txt', bytes: 'deep' }] }
const OFFER: MadeMessage = {
  subject: 'Prices für 2026',
  from: ['Ada Example', 'ada.example@acme.test'],
  to: [['Ben Sample', 'ben@globex.test'], ['', 'team@nexgile.test']],
  cc: [['carla@acme.test', 'carla@acme.test']],
  date: '2026-03-05T09:30:00Z',
  text: 'Ask sales@acme.test about these prices.',
  html: '<html><head><style>p { color: red }</style></head><body><p>Ask <a href="mailto:sales@acme.test">sales@acme.test</a> about these prices.</p><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Team</td><td>12</td></tr></table></body></html>',
  attachments: [
    { name: 'prices.pdf', type: 'application/pdf', bytes: '%PDF-1.4 first' },
    { name: 'logo.png', type: 'image/png', bytes: 'pixels', inline: 'logo1' },
    { name: 'prices.pdf', type: 'application/pdf', bytes: '%PDF-1.4 second' },
    { name: 'tool.exe', bytes: 'MZ' },
  ],
}
const text = async (bytes: Uint8Array, type: typeof EML | typeof MSG) => (await convertMessage(bytes, type)).markdown

describe.each([...KINDS])('$type', ({ type, make }) => {
  test('subject, people by name and domain, date, attached files and the page with its table', async () => {
    const { markdown, notes, whole } = await convertMessage(make(OFFER), type)
    expect(markdown).toBe(
      [
        '# Prices für 2026',
        '',
        '- From: Ada Example (acme.test)',
        '- To: Ben Sample (globex.test); …@nexgile.test',
        '- Cc: …@acme.test',
        '- Date: 2026-03-05 09:30 UTC',
        '- Attached: prices.pdf; prices (2).pdf; tool.exe',
        '',
        'Ask …@acme.test about these prices.',
        '',
        '| Plan | Price |',
        '| --- | --- |',
        '| Team | 12 |',
      ].join('\n'),
    )
    expect(notes).toEqual([{ code: 'attachments_left_out', count: 1, places: ['tool.exe'] }])
    // for the check for personal data, which counts what the file holds
    expect(whole).toContain('ada.example@acme.test')
  })

  test('the attached files that Knowledge reads, two of one name with a number, a picture of the text not among them', async () => {
    const files = await attachedFiles(make(OFFER), type)
    expect(files.map((f) => [f.name, f.contentType, new TextDecoder().decode(f.bytes)])).toEqual([
      ['prices.pdf', 'application/pdf', '%PDF-1.4 first'],
      ['prices (2).pdf', 'application/pdf', '%PDF-1.4 second'],
    ])
  })

  test('a message without a page is its plain text; without text it is an empty file', async () => {
    expect(await text(make({ subject: 'Short', text: 'Line 1\r\nLine 2\r\n\r\nLine 3' }), type)).toBe('# Short\n\nLine 1\nLine 2\n\nLine 3')
    const empty = await convertFile(make({ from: ['Ada Example', 'ada@acme.test'], attachments: [{ name: 'a.pdf', bytes: '%PDF' }] }), type)
    expect(empty.report).toEqual([{ code: 'no_text', count: 1, places: [] }])
  })

  test('a page that says less than the plain text beside it gives way to it', async () => {
    const plain = 'The whole agreement stands here, with its price, its dates and the people who made it.'
    expect(await text(make({ subject: 'Agreed', text: plain, html: '<p>See the text.</p>' }), type)).toBe(`# Agreed\n\n${plain}`)
  })

  test('a quoted reply that the message holds twice stands in its text once (SRC-13)', async () => {
    const asked = 'How long may a customer keep a parcel?'
    const plain = `14 days, as in the contract.\n\nOn 3 December Ben wrote:\n> ${asked}\n>\n> On 2 December Ada wrote:\n>> The contract says 14 days, not more.\n>\n> Thank you.\n\nOn 2 December Ada wrote:\n> The contract says 14 days, not more.`
    const got = await text(await make({ ...OLDER, attachments: [], text: plain }), type)
    expect(got.match(/The contract says 14 days/g)).toHaveLength(1)
    expect(got).toEndWith('On 2 December Ada wrote:\n> …')
    expect(got).toContain(asked)
    const page = `<p>Yes.</p><p>${asked}</p><div>Ben wrote:</div><blockquote><p>${asked}</p></blockquote>`
    expect(await text(await make({ ...OLDER, attachments: [], text: '', html: page }), type)).toEndWith(`Yes.\n\n${asked}\n\nBen wrote:\n\n> …`)
  })

  test('a message attached to a message is a file of its own, with what is attached to it', async () => {
    const attached = type === EML ? { name: 'Older one.eml', type: EML, bytes: emlFile(OLDER) } : { name: 'Older one', bytes: '', message: OLDER }
    const [file] = await attachedFiles(make({ subject: 'Fwd', text: 'See below', attachments: [attached] }), type)
    expect([file!.name, file!.contentType]).toEqual([type === EML ? 'Older one.eml' : 'Older one.msg', type])
    expect(await text(file!.bytes, type)).toBe('# Older one\n\n- From: Ben Sample (globex.test)\n- Attached: deep.txt\n\nThe older text.')
    expect((await attachedFiles(file!.bytes, type)).map((f) => f.name)).toEqual(['deep.txt'])
  })

  test(`at most ${KNOWLEDGE_ATTACHMENTS_MAX} files come out, the others are named in the report`, async () => {
    const message = make({ subject: 'Many', text: 'Many files', attachments: Array.from({ length: KNOWLEDGE_ATTACHMENTS_MAX + 2 }, (_, i) => ({ name: `${i + 1}.txt`, bytes: `${i}` })) })
    expect(await attachedFiles(message, type)).toHaveLength(KNOWLEDGE_ATTACHMENTS_MAX)
    expect((await convertMessage(message, type)).notes).toEqual([{ code: 'attachments_left_out', count: 2, places: [`${KNOWLEDGE_ATTACHMENTS_MAX + 1}.txt`, `${KNOWLEDGE_ATTACHMENTS_MAX + 2}.txt`] }])
  })

  test("a name that would lead out of its folder, turn the text around or show an address is changed; the file's type is by its name", async () => {
    const files = await attachedFiles(make({ subject: 'Names', text: 'x', attachments: [{ name: '../../etc/pass\u202ewd.txt', bytes: '1' }, { name: 'from ada@acme.test.csv', bytes: 'a;b' }] }), type)
    expect(files.map((f) => f.name)).toEqual(['..-..-etc-pass wd.txt', 'from …@acme.test.csv'])
  })

  test('personal data is counted in the whole message, of which the stored text shows less', async () => {
    // an address of a made-up domain such as acme.test is no personal data
    const { personalData, markdown } = await convertFile(make({ subject: 'Offer', from: ['Ada Example', 'ada.example@acme-made-up.eu'], to: [['', 'ben@globex-made-up.eu']], text: 'Ask carla@acme-made-up.eu' }), type)
    expect(personalData?.map((f) => [f.kind, f.count])).toEqual([['email', 3]])
    expect(markdown).toBe('# Offer\n\n- From: Ada Example (acme-made-up.eu)\n- To: …@globex-made-up.eu\n\nAsk …@acme-made-up.eu')
  })

  test('bytes that are no such message are an error', async () => {
    for (const bytes of [new TextEncoder().encode('Just some text without a header.'), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array<number>(600).fill(0)]), new Uint8Array(0)]) {
      expect(await convertMessage(bytes, type).then(() => 'read', () => 'refused')).toBe('refused')
    }
  })
})

test('an old Outlook message in the code page it names', async () => {
  // bytes of windows-1251 where a newer one has UTF-16: the same streams with the type 001E
  const { burn } = await import('@kenjiuno/msgreader/lib/Burner')
  const stream = (name: string, bytes: Uint8Array) => ({ name, type: 2, length: bytes.length, binaryProvider: () => bytes })
  const properties = new DataView(new ArrayBuffer(48))
  properties.setUint32(32, 0x3ffd0003, true)
  properties.setUint32(40, 1251, true)
  const cyrillic = new Uint8Array([0xd6, 0xe5, 0xed, 0xe0]) // «Цена», price
  const bytes = burn([{ name: 'Root Entry', type: 5, length: 0, children: [1, 2, 3] }, stream('__substg1.0_0037001E', cyrillic), stream('__substg1.0_1000001E', cyrillic), stream('__properties_version1.0', new Uint8Array(properties.buffer))])
  expect(await text(new Uint8Array(bytes), MSG)).toBe('# Цена\n\nЦена')
})

describe('email addresses', () => {
  test('are cut to their domain wherever they stand', () => {
    expect(withoutAddresses('Ask ada.example+x@acme.test, <ben@mail.globex.test> or "Ada Example"@acme.test.')).toBe('Ask …@acme.test, <…@mail.globex.test> or …@acme.test.')
    expect(withoutAddresses('[link](https://acme.test/?to=ada%40acme.test) and mailto:jörg@bücher.test')).toBe('[link](https://acme.test/?to=…@acme.test) and mailto:…@bücher.test')
    // no addresses: a mention, a price, a package
    for (const other of ['@ada said so', '3 @ 4.50 each', 'npm i @nexgile/shared@1.2.3', 'user@localhost']) expect(withoutAddresses(other)).toBe(other)
  })

  test('a very long run of letters does not hold it up', () => {
    const before = process.cpuUsage()
    withoutAddresses('a.'.repeat(200_000))
    withoutAddresses(`${'a'.repeat(200_000)}@`)
    const { user } = process.cpuUsage(before)
    expect(user).toBeLessThan(2_000_000)
  })

  test('a person is a name and a domain', () => {
    expect(personOf({ name: "'Ada Example'", address: 'ada@acme.test' })).toBe('Ada Example (acme.test)')
    expect(personOf({ name: 'ada@acme.test', address: 'ada@acme.test' })).toBe('…@acme.test')
    // inside an Exchange server a person has no address, but a path
    expect(personOf({ name: 'Ada Example', address: '/o=Acme/ou=First/cn=Recipients/cn=ada' })).toBe('Ada Example')
    expect(personOf({})).toBeNull()
    expect(domainOf('Ada@ACME.test')).toBe('acme.test')
  })
})

describe('the attached files between two processes', () => {
  const file = (name: string, content: string): AttachedFile => ({ name, contentType: 'text/plain', bytes: new TextEncoder().encode(content) })
  const packed = (list: unknown, bytes = '') => new TextEncoder().encode(`${JSON.stringify(list)}\n${bytes}`)

  test('come out as they went in', () => {
    const files = [file('a.txt', 'one\ntwo'), file('ü b.txt', 'three')]
    expect(unpackFiles(packFiles(files))).toEqual(files)
    expect(unpackFiles(packFiles([]))).toEqual([])
  })

  test('a list that is damaged or does not fit its bytes is none', () => {
    const one = { name: 'a.txt', contentType: 'text/plain', size: 3 }
    expect(unpackFiles(packed([one], 'abc'))).toHaveLength(1)
    const bad: Uint8Array[] = [
      packed([one], 'ab'),
      packed([one], 'abcd'),
      packed([{ ...one, size: 0 }], ''),
      packed([{ ...one, size: 1.5 }], 'abc'),
      packed([{ ...one, name: 'a/b.txt' }], 'abc'),
      packed([{ ...one, contentType: 'application/x-msdownload' }], 'abc'),
      packed([null], 'abc'),
      packed({ files: [] }),
      packed(Array.from({ length: KNOWLEDGE_ATTACHMENTS_MAX + 1 }, () => ({ ...one, size: 1 })), 'a'.repeat(KNOWLEDGE_ATTACHMENTS_MAX + 1)),
      new TextEncoder().encode('no list'),
      new Uint8Array(0),
    ]
    for (const bytes of bad) expect(unpackFiles(bytes)).toBeNull()
  })

  test('the name of a file beside its email: both names, within 255 characters, the end whole', () => {
    expect(attachedName('Offer from Acme.msg', 'prices.xlsx')).toBe('Offer from Acme - prices.xlsx')
    expect(attachedName('Offer v1.2 final.eml', 'notes')).toBe('Offer v1.2 final - notes')
    for (const [email, attachment] of [['e'.repeat(250) + '.msg', 'a'.repeat(250) + '.xlsx'], ['e'.repeat(250) + '.msg', 'a.xlsx'], ['e.msg', 'a'.repeat(250) + '.xlsx']] as const) {
      const name = attachedName(email, attachment)
      expect(name.length).toBeLessThanOrEqual(255)
      expect(name.length).toBeGreaterThan(240)
      expect(name).toMatch(/^e+ - a+\.xlsx$/)
    }
  })
})
