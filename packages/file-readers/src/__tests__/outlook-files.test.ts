/** Emails as Outlook itself saves and sends them: the page lies only as packed rich text, files stand in the text, and a screenshot is an object of another program. */
import { describe, expect, test } from 'bun:test'
import { crc32 } from 'node:zlib'
import { unzlibSync, zipSync } from 'fflate'
import { imageInfo } from '../image-info.ts'
import { convertMessage } from '../message.ts'
import { attachedFiles, type AttachmentRules, readMessage } from '../message-parts.ts'
import { picturesShown } from '../message-pictures.ts'
import { bitmap, shownAs } from '../testing/clipboard-picture.ts'
import { emlFile, type MadeMessage, msgFile } from '../testing/message-file.ts'
import { type MadeWinmail, winmailFile } from '../testing/packed-email.ts'
import { packedRich, richText, unpackedRich, wrappedPage } from '../testing/rich-text.ts'

const MSG = 'application/vnd.ms-outlook'
const TYPES: Readonly<Record<string, string>> = { png: 'image/png', pdf: 'application/pdf', msg: MSG, xlsx: 'xlsx', xls: 'xls', txt: 'text/plain' }
const RULES: AttachmentRules = { typeOf: (name) => (name.includes('.') ? (TYPES[name.split('.').at(-1)!.toLowerCase()] ?? null) : null), max: 50 }
const TABLE = '<table><tr><td>Lamp</td><td><s>1.200</s> 980 €</td></tr><tr><td>Desk</td><td>410 €</td></tr></table>'
const PLAIN = 'Lamp\r\n\t1.200 980 €\r\nDesk\r\n\t410 €'
const AS_TABLE = '| Lamp | ~~1.200~~ (removed) 980 € |\n| --- | --- |\n| Desk | 410 € |'

const ofFile = async (bytes: Uint8Array, type: 'message/rfc822' | typeof MSG = MSG) => {
  const { markdown, notes, pictures } = await convertMessage(bytes, type, RULES)
  return { text: markdown, notes: notes.map(({ code }) => code), pictures: pictures.length, files: (await attachedFiles(bytes, type, RULES)).map(({ name }) => name) }
}
const read = (message: MadeMessage) => ofFile(msgFile(message))
const textOf = async (message: MadeMessage) => (await read(message)).text

const withFileHead = (own: Uint8Array): Uint8Array => {
  const head = Buffer.alloc(14)
  head.write('BM')
  head.writeUInt32LE(own.length + 14, 2)
  head.writeUInt32LE(54, 10)
  return new Uint8Array(Buffer.concat([head, own]))
}

describe('a file that Outlook has saved', () => {
  test('its table, and what is crossed out in it, come from its rich text', async () => {
    expect(await textOf({ text: PLAIN, rich: packedRich(wrappedPage(TABLE)) })).toBe(AS_TABLE)
    expect(await textOf({ text: PLAIN, rich: unpackedRich(wrappedPage(TABLE)) })).toBe(AS_TABLE)
    expect(await textOf({ rich: packedRich(wrappedPage(TABLE)) })).toBe(AS_TABLE)
    const rich = richText(`\\trowd\\cellx1000\\cellx2000\\pard\\intbl Lamp\\cell {\\strike 1.200} 980 \\'80\\cell\\row Desk\\cell 410 \\'80\\cell\\row\\pard`)
    expect(await textOf({ text: PLAIN, rich: packedRich(rich) })).toBe(AS_TABLE)
  })

  test('a page beside it counts before it', async () => {
    expect(await textOf({ html: TABLE, rich: packedRich(wrappedPage('<p>older</p>')) })).toBe(AS_TABLE)
  })

  test('the plain text counts where the rich one is an old one, damaged, empty or made from it', async () => {
    const good = packedRich(wrappedPage(TABLE))
    const changed = good.slice()
    changed[200]! ^= 1
    for (const [rich, isRichOld] of [[good, true], [changed, false], [good.slice(0, -40), false], [new Uint8Array(), false], [packedRich('no rich text'), false], [packedRich(wrappedPage('<p>&nbsp;</p>')), false], [packedRich('{\\rtf1\\ansi\\fromtext \\deff0 Lamp}'), false]] as const) {
      expect(await textOf({ text: 'The plain one.', rich, isRichOld })).toBe('The plain one.')
    }
    // where nothing else has the words, what can be read is better than nothing
    expect(await textOf({ rich: good, isRichOld: true })).toBe(AS_TABLE)
    expect(await textOf({ rich: packedRich('{\\rtf1\\ansi\\fromtext \\deff0 Lamp\\par Desk}') })).toBe('Lamp  \nDesk')
    expect(await textOf({ rich: packedRich(wrappedPage(`<p>It opens in March.</p>${TABLE}`)).slice(0, -60) })).toStartWith('It opens in March.')
  })

  test('a message in it has its page too', async () => {
    const bytes = msgFile({ text: 'See below', attachments: [{ name: 'Older', bytes: '', message: { subject: 'Older', text: PLAIN, rich: packedRich(wrappedPage(TABLE)) } }] })
    const [inner] = await attachedFiles(bytes, MSG, RULES)
    expect(inner!.name).toBe('Older.msg')
    expect((await ofFile(inner!.bytes)).text).toBe(`# Older\n\n${AS_TABLE}`)
    // an old text of the message in it says nothing of the one around it
    const around = msgFile({ text: PLAIN, rich: packedRich(wrappedPage(TABLE)), attachments: [{ name: 'Older', bytes: '', message: { subject: 'Older', text: 'x', rich: packedRich(wrappedPage('<p>y</p>')), isRichOld: true } }] })
    expect((await ofFile(around)).text).toEndWith(AS_TABLE)
  })
})

describe('files that stand in the text of a rich email', () => {
  const rich = packedRich(richText("The offer \\objattph\\'20 and the terms \\objattph\\'20 .\\par"))

  test('each is named where Outlook shows it, in the order of their places', async () => {
    const attachments = [{ name: 'terms.pdf', bytes: '%PDF', place: 30 }, { name: 'beside.pdf', bytes: '%PDF' }, { name: 'offer.pdf', bytes: '%PDF', place: 10 }]
    expect(await read({ text: 'The offer and the terms .', rich, attachments })).toEqual({
      text: '- Attached: terms.pdf; beside.pdf; offer.pdf\n\nThe offer [File: offer.pdf, attached] and the terms [File: terms.pdf, attached] .',
      notes: [],
      pictures: 0,
      files: ['terms.pdf', 'beside.pdf', 'offer.pdf'],
    })
  })

  test('a screenshot from the clipboard is a picture of the text, and can be looked at', async () => {
    for (const contents of [bitmap(700, 300), withFileHead(bitmap(700, 300)), bitmap(700, 300, 32), bitmap(700, 300, 8), bitmap(700, 300, 1)]) {
      const message: MadeMessage = {
        text: 'The offer and the terms .',
        rich,
        attachments: [{ name: 'Picture (Device Independent Bitmap)', bytes: '', place: 10, object: { CONTENTS: contents, '\u0003MailStream': shownAs(700, 300), '\u0001CompObj': new Uint8Array(4) } }],
      }
      expect(await read(message)).toEqual({ text: 'The offer [Picture 1: not read] and the terms .', notes: ['pictures'], pictures: 1, files: [] })
      const files = await attachedFiles(msgFile(message), MSG, { ...RULES, picturesShown })
      expect(files.map(({ name, bytes }) => [name, imageInfo(bytes)])).toEqual([['Picture (Device Independent Bitmap).png', { contentType: 'image/png', width: 700, height: 300 }]])
    }
  })

  test('its colours are right, the highest line first', async () => {
    for (const [bits, low, high] of [[24, [255, 255, 255], [7, 7, 7]], [32, [255, 255, 255], [7, 7, 7]], [8, [255, 0, 255], [7, 0, 7]], [1, [255, 0, 1], [0, 0, 0]]] as const) {
      const message = await readMessage(msgFile({ rich, text: 'x', attachments: [{ name: 'Picture', bytes: '', place: 1, object: { CONTENTS: bitmap(3, 2, bits) } }] }), MSG)
      const png = Buffer.from(message.attachments[0]!.bytes())
      const at = png.indexOf('IDAT')
      expect([...unzlibSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)))]).toEqual([0, ...high, ...high, ...high, 0, ...low, ...low, ...low])
      expect(png.readUInt32BE(at + 4 + png.readUInt32BE(at - 4))).toBe(crc32(png.subarray(at, at + 4 + png.readUInt32BE(at - 4))))
    }
  })

  test('one that stands nowhere is an attached file, and a small one a logo', async () => {
    const object = { CONTENTS: bitmap(700, 300) }
    expect(await read({ text: 'See it', attachments: [{ name: 'Picture', bytes: '', object }] })).toMatchObject({ files: ['Picture.png'], pictures: 0 })
    expect(await read({ text: 'x', rich, attachments: [{ name: 'Picture', bytes: '', place: 1, object: { CONTENTS: bitmap(120, 40) } }] })).toMatchObject({ text: 'The offer  and the terms .', files: [], pictures: 0 })
  })

  test('a sheet of Excel, a file as a sign, and an object that nobody knows', async () => {
    const sheet = zipSync({ 'xl/workbook.xml': new TextEncoder().encode('<workbook/>') })
    const u32 = (value: number) => Buffer.from(Uint32Array.of(value).buffer)
    const own = Buffer.concat([Buffer.from([2, 0]), Buffer.from('notes.txt\0C:\\files\\notes.txt\0'), Buffer.from([0, 0, 3, 0]), u32(4), Buffer.from('C:\\\0'), u32(5), Buffer.from('hello')])
    const sign = new Uint8Array(Buffer.concat([u32(own.length), own]))
    const attachments: MadeMessage['attachments'] = [
      { name: 'Worksheet', bytes: '', place: 10, object: { Package: sheet } },
      { name: 'Package', bytes: '', place: 20, object: { '\u0001Ole10Native': sign } },
      { name: 'Old sheet', bytes: '', object: { Workbook: new Uint8Array(4_000).fill(9) } },
      { name: 'Chart of nobody', bytes: '', object: { Other: new Uint8Array(3) } },
    ]
    const { text, files, notes } = await read({ text: 'x', rich, attachments })
    expect(text).toBe('- Attached: Worksheet.xlsx; notes.txt; Old sheet.xls; Chart of nobody\n\nThe offer [File: Worksheet.xlsx, attached] and the terms [File: notes.txt, attached] .')
    expect(files).toEqual(['Worksheet.xlsx', 'notes.txt', 'Old sheet.xls'])
    expect(notes).toEqual(['attachments_left_out'])
    const [first, second, third] = await attachedFiles(msgFile({ rich, text: 'x', attachments }), MSG, RULES)
    expect([...first!.bytes]).toEqual([...sheet])
    expect(new TextDecoder().decode(second!.bytes)).toBe('hello')
    expect([...third!.bytes.subarray(0, 4)]).toEqual([0xd0, 0xcf, 0x11, 0xe0])
  })

  test('damaged objects are named, and nothing fails', async () => {
    for (const object of [{ CONTENTS: bitmap(700, 300).slice(0, 500) }, { CONTENTS: new Uint8Array() }, { CONTENTS: bitmap(700, 300).fill(255, 4, 12) }, { '\u0001Ole10Native': new Uint8Array([9, 0, 0, 0, 2, 0, 65]) }, { '\u0001Ole10Native': new Uint8Array(30).fill(255) }, {}] as Array<Record<string, Uint8Array>>) {
      expect(await read({ text: 'The offer', attachments: [{ name: 'Object of a program', bytes: '', object }] })).toEqual({ text: '- Attached: Object of a program\n\nThe offer', notes: ['attachments_left_out'], pictures: 0, files: [] })
    }
  })
})

describe('winmail.dat with rich text', () => {
  const sent = (made: MadeWinmail, own: Partial<MadeMessage> = {}) => ofFile(emlFile({ ...own, attachments: [{ name: 'winmail.dat', type: 'application/ms-tnef', bytes: winmailFile(made) }] }), 'message/rfc822')

  test('its page counts, also beside a text for programs that know nothing of it', async () => {
    expect(await sent({ rich: packedRich(wrappedPage(TABLE)) })).toEqual({ text: AS_TABLE, notes: ['struck_text'], pictures: 0, files: [] })
    expect((await sent({ rich: packedRich(wrappedPage(TABLE)) }, { text: PLAIN })).text).toBe(AS_TABLE)
    expect((await sent({ html: TABLE }, { text: PLAIN })).text).toBe(AS_TABLE)
    expect((await sent({ html: TABLE }, { text: PLAIN, html: '<p>The page of the email itself.</p>' })).text).toBe('The page of the email itself.')
    expect((await sent({ text: 'Plain', rich: packedRich('{\\rtf1\\fromtext x}') })).text).toBe('Plain')
  })

  test('its files and screenshots stand in the text', async () => {
    const rich = packedRich(richText("See \\objattph\\'20 and \\objattph\\'20 .\\par"))
    const object = Buffer.concat([Buffer.from('0b00000000000000c000000000000046', 'hex'), msgFile({ text: 'x' })])
    const files = [{ title: 'offer.pdf', bytes: '%PDF', place: 20 }, { title: 'Picture', bytes: new Uint8Array(object), isInProperties: true, place: 4 }]
    expect(await sent({ rich, files })).toMatchObject({ text: '- Attached: offer.pdf; Picture\n\nSee [File: Picture, attached] and [File: offer.pdf, attached] .', files: ['offer.pdf'] })
  })
})
