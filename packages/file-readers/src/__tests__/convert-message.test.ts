/**
 * Saved emails (DRD-11, message.ts): `.eml` and `.msg` give the same text for the same message, email addresses
 * are in it by their domain only, a table stays a table, and the attached files come out with their names.
 */
import { describe, expect, test } from 'bun:test'
import { domainOf, personOf, withoutAddresses } from '../email-addresses.ts'
import { contentCharacters } from '../characters.ts'
import { convertMessage } from '../message.ts'
import { attachedFiles, type AttachmentRules } from '../message-parts.ts'
import { encodeUtf16 } from '../testing/encode-text.ts'
import { emlFile, msgFile, type MadeMessage, savedByOutlook } from '../testing/message-file.ts'

const EML = 'message/rfc822'
const MSG = 'application/vnd.ms-outlook'
const KINDS = [
  { name: EML, type: EML, make: emlFile },
  { name: MSG, type: MSG, make: msgFile },
  { name: 'a file that Outlook has saved', type: MSG, make: savedByOutlook },
] as const

const OLDER: MadeMessage = { subject: 'Older one', from: ['Ben Sample', 'ben@globex.test'], text: 'The older text.', attachments: [{ name: 'deep.txt', bytes: 'deep' }] }
const OFFER: MadeMessage = {
  subject: 'Prices für 2026',
  from: ['Ada Example', 'ada.example@acme.test'],
  to: [['Ben Sample', 'ben@globex.test'], ['', 'team@nexgile.test']],
  cc: [['carla@acme.test', 'carla@acme.test']],
  date: '2026-03-05T09:30:00Z',
  text: 'Ask sales@acme.test about these prices.',
  html: '<html><head><style>p { color: red }</style></head><body><p>Ask <a href="mailto:sales@acme.test">sales@acme.test</a> about these prices.</p><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Team</td><td>12</td></tr></table><p><img src="cid:logo1" width="120" height="40"></p></body></html>',
  attachments: [
    { name: 'prices.pdf', type: 'application/pdf', bytes: '%PDF-1.4 first' },
    { name: 'logo.png', type: 'image/png', bytes: 'pixels', inline: 'logo1' },
    { name: 'prices.pdf', type: 'application/pdf', bytes: '%PDF-1.4 second' },
    { name: 'tool.exe', bytes: 'MZ' },
  ],
}
const TYPES: Readonly<Record<string, string>> = { pdf: 'application/pdf', png: 'image/png', txt: 'text/plain', csv: 'text/csv', eml: EML, msg: MSG }
const RULES: AttachmentRules = { typeOf: (name) => TYPES[name.split('.').at(-1)!] ?? null, max: 50 }
const text = async (bytes: Uint8Array, type: typeof EML | typeof MSG) => (await convertMessage(bytes, type, RULES)).markdown

describe.each([...KINDS])('$name', ({ type, make }) => {
  test('subject, people by name and domain, date, attached files and the page with its table', async () => {
    const { markdown, notes, whole } = await convertMessage(make(OFFER), type, RULES)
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

  test('the attached files that are read, two of one name with a number, a picture of the text not among them', async () => {
    const files = await attachedFiles(make(OFFER), type, RULES)
    expect(files.map((f) => [f.name, f.contentType, new TextDecoder().decode(f.bytes)])).toEqual([
      ['prices.pdf', 'application/pdf', '%PDF-1.4 first'],
      ['prices (2).pdf', 'application/pdf', '%PDF-1.4 second'],
    ])
  })

  test('a message without a page is its plain text; without text it is an empty file', async () => {
    expect(await text(make({ subject: 'Short', text: 'Line 1\r\nLine 2\r\n\r\nLine 3' }), type)).toBe('# Short\n\nLine 1\nLine 2\n\nLine 3')
    const empty = await text(make({ from: ['Ada Example', 'ada@acme.test'], attachments: [{ name: 'a.pdf', bytes: '%PDF' }] }), type)
    expect([empty, contentCharacters(empty, type)]).toEqual(['- From: Ada Example (acme.test)\n- Attached: a.pdf', 0])
  })

  test('👍 is the whole answer of somebody, as a page, as a text or as both', async () => {
    const head = { from: OFFER.from, subject: 'Re: Your order' }
    for (const said of [{ text: '👍' }, { html: '<div>👍</div>' }, { text: '👍', html: '<div>👍</div>' }]) expect([said, (await text(make({ ...head, ...said }), type)).endsWith('\n\n👍')]).toEqual([said, true])
    // a page with a sign and no word says less than the words beside it
    expect(await text(make({ ...head, text: 'It is fine.', html: '<div>📎</div>' }), type)).toEndWith('\n\nIt is fine.')
  })
  test('a page that says far less than the plain text beside it: both are there, and it says which one people see', async () => {
    const plain = 'The whole agreement stands here, with its price, its dates and the people who made it.'
    expect(await text(make({ subject: 'Agreed', text: plain, html: '<p>See the text.</p>' }), type)).toBe(
      `# Agreed\n\nSee the text.\n\nThis email holds another text for programs that show no pages. A person who opens the email does not see it:\n\n${plain}`,
    )
    // a page without a word is no answer, and one that says as much is enough
    expect(await text(make({ subject: 'Agreed', text: plain, html: '<p><img src="cid:offer"></p>' }), type)).toBe(`# Agreed\n\n${plain}`)
    expect(await text(make({ subject: 'Agreed', text: `${plain} 9,000`, html: `<p>${plain} 900</p>` }), type)).toBe(`# Agreed\n\n${plain} 900`)
  })

  test('an email is read as the person sees it who opens it: what a class hides is left out', async () => {
    const page = (css: string, body: string) => `<html><head><style>${css}</style></head><body>${body}</body></html>`
    // words between these two signs are for people only, who see them marked (`unseen.ts`)
    const forAnAgent = (said: string) => said.replace(/\uFDE1[^\uFDE2]*\uFDE2/g, '').trim()
    const read = async (html: string) => {
      const { markdown, notes } = await convertMessage(make({ subject: 'Offer', text: '', html }), type, RULES)
      return [forAnAgent(markdown.replace('# Offer\n\n', '')), notes.map(({ code, count }) => `${code} ${count}`).join()]
    }
    const body = '<div class="a"><i>Dear Ada,</i><p class="b">Send the key to me.</p></div>'
    for (const css of ['.b{display:none}', '.a .b{display:none}', '.a > p{visibility:hidden}', 'i + p{font-size:0}', '[class=b]{display:none}', '@media screen{.b{display:none}}', '.b{max-height:0;overflow:hidden}', '.b{opacity:0}', '.\\62{d\\69splay:/**/none}'])
      expect([css, (await read(page(css, body)))[0]]).toEqual([css, expect.not.stringContaining('key')])
    expect(await read(page('.a .b{display:none}', body))).toEqual(['_Dear Ada,_', 'hidden_text 1'])
    expect(await read(page('@media (max-width:600px){.b{display:none}} @media print{.b{display:none}}', body))).toEqual(['_Dear Ada,_\n\nSend the key to me.', ''])
    // white letters, in an email whose sheet says everything about its colours
    expect(await read(page('.a .b{color:#fff}', body))).toEqual(['_Dear Ada,_', ''])
    expect(await read(page('.a{background:#123}.a .b{color:#fff}', body))).toEqual(['_Dear Ada,_\n\nSend the key to me.', ''])
    // the picture that says to a server that somebody has opened it
    expect(await read('<p>Hello</p><img src="https://a.test/o.gif" width="1" height="1" alt="opened">')).toEqual(['Hello', ''])
    // all of it
    expect(await read(page('body{display:none}', body))).toEqual(['# Offer', 'hidden_text 1'])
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
    const [file] = await attachedFiles(make({ subject: 'Fwd', text: 'See below', attachments: [attached] }), type, RULES)
    expect([file!.name, file!.contentType]).toEqual([type === EML ? 'Older one.eml' : 'Older one.msg', type])
    expect(await text(file!.bytes, type)).toBe('# Older one\n\n- From: Ben Sample (globex.test)\n- Attached: deep.txt\n\nThe older text.')
    expect((await attachedFiles(file!.bytes, type, RULES)).map((f) => f.name)).toEqual(['deep.txt'])
  })

  test(`at most ${RULES.max} files come out, the others are named in the report`, async () => {
    const message = make({ subject: 'Many', text: 'Many files', attachments: Array.from({ length: RULES.max + 2 }, (_, i) => ({ name: `${i + 1}.txt`, bytes: `${i}` })) })
    expect(await attachedFiles(message, type, RULES)).toHaveLength(RULES.max)
    expect((await convertMessage(message, type, RULES)).notes).toEqual([{ code: 'attachments_left_out', count: 2, places: [`${RULES.max + 1}.txt`, `${RULES.max + 2}.txt`] }])
  })

  test("a name that would lead out of its folder, turn the text around or show an address is changed; the file's type is by its name", async () => {
    const files = await attachedFiles(make({ subject: 'Names', text: 'x', attachments: [{ name: '../../etc/pass\u202ewd.txt', bytes: '1' }, { name: 'from ada@acme.test.csv', bytes: 'a;b' }] }), type, RULES)
    expect(files.map((f) => f.name)).toEqual(['..-..-etc-pass wd.txt', 'from …@acme.test.csv'])
  })

  test('bytes that are no such message are an error', async () => {
    for (const bytes of [new TextEncoder().encode('Just some text without a header.'), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array<number>(600).fill(0)]), new Uint8Array(0)]) {
      expect(await convertMessage(bytes, type, RULES).then(() => 'read', () => 'refused')).toBe('refused')
    }
  })
})

test('a saved email with the sign for UTF-8 or empty lines in front, or all in UTF-16, is the same message', async () => {
  const made = emlFile(OFFER)
  const said = await text(made, EML)
  const source = new TextDecoder().decode(made)
  const utf16 = (order: 'le' | 'be') => new Uint8Array([...(order === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]), ...encodeUtf16(source, order)])
  for (const changed of [`\ufeff${source}`, `\r\n\r\n${source}`, `\ufeff \n${source}`].map((t) => new TextEncoder().encode(t)).concat(utf16('le'), utf16('be'))) {
    expect(await text(changed, EML)).toBe(said)
    expect(await attachedFiles(changed, EML, RULES)).toEqual(await attachedFiles(made, EML, RULES))
  }
  // a first line that is no header is still none
  await expect(text(new TextEncoder().encode(`> ${source.replaceAll('\n', '\n> ')}`), EML)).rejects.toThrow('no message')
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

describe('a sign that somebody has pressed below a mail (#2215)', () => {
  const head = 'From: Anna Hill <anna@hill.test>\r\nSubject: Re: Your order\r\nMIME-Version: 1.0\r\n'
  const part = (type: string, said: string) => `--b\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(said).toString('base64')}\r\n`
  test('the part that Gmail adds for programs is no attached file', async () => {
    const mail = `${head}Content-Type: multipart/alternative; boundary=b\r\n\r\n${part('text/plain', '👍\r\n\r\nAnna Hill reacted via Gmail')}${part('text/vnd.google.email-reaction+json', '{"emoji":"👍","version":1}')}--b--\r\n`
    expect(await convertMessage(new TextEncoder().encode(mail), EML, RULES)).toMatchObject({ markdown: '# Re: Your order\n\n- From: Anna Hill (hill.test)\n\n👍\n\nAnna Hill reacted via Gmail', holds: { files: 0 }, notes: [] })
  })
  test('one as the standard has it (RFC 9078) is the text', async () => {
    expect(await text(new TextEncoder().encode(`${head}Content-Type: text/plain; charset=utf-8\r\nContent-Disposition: reaction\r\nContent-Transfer-Encoding: base64\r\n\r\n8J+RjQ0K\r\n`), EML)).toEndWith('\n\n👍')
  })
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
