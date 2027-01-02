/** The pictures that somebody has put into an email (`message-pictures.ts`): the text says where each one stands, and its bytes are there for who wants to look at it. */
import { describe, expect, test } from 'bun:test'
import { imageInfo } from '../image-info.ts'
import { convertMessage } from '../message.ts'
import { attachedFiles, type AttachmentRules } from '../message-parts.ts'
import { pictureIn } from '../picture-bytes.ts'
import { picturesShown } from '../message-pictures.ts'
import { PICTURES_MAX } from '../pictures.ts'
import { encodePng } from '../png.ts'
import { emlFile, type MadeAttachment, type MadeMessage, msgFile, savedByOutlook } from '../testing/message-file.ts'
import { signedPackage, winmailFile } from '../testing/packed-email.ts'

const EML = 'message/rfc822'
const MSG = 'application/vnd.ms-outlook'
const KINDS = [
  { name: EML, type: EML, make: emlFile },
  { name: MSG, type: MSG, make: msgFile },
  { name: 'a file that Outlook has saved', type: MSG, make: savedByOutlook },
] as const
const TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', heic: 'image/heic', pdf: 'application/pdf' }
const RULES: AttachmentRules = { typeOf: (name) => TYPES[name.split('.').at(-1)!.toLowerCase()] ?? null, max: 50 }

const RGB = 2
/** A picture of its own colour, so that no two have the same bytes. */
const picture = (width: number, height: number, colour = 0): Uint8Array => encodePng({ width, height, kind: RGB, data: new Uint8Array(width * height * 3).fill(colour) }, Infinity)!
const asText = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const inline = (name: string, number: string, bytes: Uint8Array | string, more: Partial<MadeAttachment> = {}): MadeAttachment => ({ name, type: 'image/png', bytes, inline: number, ...more })
/** The logo is twice as large as it is shown, and the small one is as large as it is. */
const [SHOT, LINE, LOGO, SMALL] = [picture(1248, 650, 1), picture(1400, 68, 2), picture(240, 80, 3), picture(180, 60, 4)]

async function read(bytes: Uint8Array, type: typeof EML | typeof MSG = EML) {
  const { markdown, notes, pictures, whole, holds } = await convertMessage(bytes, type, RULES)
  const files = await attachedFiles(bytes, type, RULES)
  for (const { number, at } of pictures) expect(markdown.slice(at)).toStartWith(`[Picture ${number}: not read]`)
  expect(whole).not.toMatch(/[\ufdd0-\ufdef]/)
  const shown = await Promise.all(pictures.map(({ key }) => pictureIn(bytes, type, key)))
  return { text: markdown.split('\n\n'), notes, pictures, shown, files: files.map(({ name }) => name), holds: holds.files, whole }
}
const textOf = async (message: MadeMessage): Promise<string> => (await read(emlFile(message))).text.join('\n\n')
const onPage = (html: string, ...attachments: MadeAttachment[]): MadeMessage => ({ html, attachments })

describe.each([...KINDS])('$name', ({ type, make }) => {
  const ofMessage = (message: MadeMessage) => read(make(message), type)

  test('the text says where a screenshot stands, and a logo is neither in the text nor a file', async () => {
    const { text, notes, pictures, shown, files, holds } = await ofMessage({
      subject: 'Login fails',
      html: `<html><body><p>Since the update I see this:</p><p><img width=624 height=325 style='width:6.5in;height:3.3854in' src="cid:image001.png@01DC7B3A.5E0C2B10"></p>
        <p>and in the log only this line:</p><p><img style="width:7.29in;height:.3541in" src="cid:image002.png@01DC7B3A.5E0C2B10"></p>
        <p>Ada</p><p><img width=120 height=40 src="cid:image003.png@01DC7B3A.5E0C2B10"></p></body></html>`,
      attachments: [inline('image001.png', 'image001.png@01DC7B3A.5E0C2B10', SHOT), inline('image002.png', 'image002.png@01DC7B3A.5E0C2B10', LINE), inline('image003.png', 'image003.png@01DC7B3A.5E0C2B10', LOGO), { name: 'log.pdf', type: 'application/pdf', bytes: '%PDF' }],
    })
    expect(text).toEqual(['# Login fails', '- Attached: log.pdf', 'Since the update I see this:', '[Picture 1: not read]', 'and in the log only this line:', '[Picture 2: not read]', 'Ada'])
    expect(notes).toEqual([{ code: 'pictures', count: 2, places: ['picture 1 under "Login fails"', 'picture 2 under "Login fails"'] }])
    expect(pictures.map(({ viewable }) => viewable)).toEqual([true, true])
    expect(shown).toEqual([SHOT, LINE])
    expect([files, holds]).toEqual([['log.pdf'], 1])
  })

  test('an email that holds a picture and no word is no empty one', async () => {
    const { text, shown } = await ofMessage(onPage('<div><img src="cid:one"></div>', inline('image.png', 'one', SHOT)))
    expect([text, shown]).toEqual([['[Picture 1: not read]'], [SHOT]])
  })

  test('without a page the place is in the text, and what nobody has sent along stays as it was', async () => {
    const { text, files } = await ofMessage({ text: 'I see this:\r\n\r\n[cid:image001.png@01DC7B3A]\r\n\r\nand that:\r\n\r\n[cid:image009.png@01DC7B3A]\r\n\r\nAda\r\n[cid:image003.png@01DC7B3A]', attachments: [inline('image001.png', 'image001.png@01DC7B3A', SHOT), inline('image003.png', 'image003.png@01DC7B3A', SMALL)] })
    expect(text).toEqual(['I see this:', '[Picture 1: not read]', 'and that:', '[cid:image009.png@01DC7B3A]', 'Ada'])
    expect(files).toEqual([])
  })

  test('a photo that no word names is a file, as a telephone sends it, and the logo of a signature is none', async () => {
    const photo = inline('IMG_0412.png', '8A1F-22', picture(1200, 900, 7))
    for (const message of [{ text: 'This is the meter.' }, { html: '<p>This is the meter.</p>' }]) {
      const { text, files, notes } = await ofMessage({ ...message, attachments: [photo, inline('logo.png', 'logo@1', SMALL)] })
      expect([text, files, notes]).toEqual([['- Attached: IMG_0412.png', 'This is the meter.'], ['IMG_0412.png'], []])
    }
  })

  test('the photo of an iPhone stays a file, because no browser shows it, and the text says where it stands', async () => {
    const heic = `\0\0\0\u0018ftypheic\0\0\0\0mif1heic${'x'.repeat(50)}`
    for (const name of ['IMG_0413.heic', 'IMG_0413.jpg']) {
      const { text, files, pictures } = await ofMessage(onPage('<p>Look:</p><p><img src="cid:77F0"></p><p>Thanks</p>', inline(name, '77F0', heic)))
      expect([text, files, pictures]).toEqual([[`- Attached: ${name}`, 'Look:', `[Picture: ${name}, attached]`, 'Thanks'], [name], []])
    }
  })

  test('one that a part of the page names which nobody sees is not in the text, and no file', async () => {
    for (const html of ['<p>Hi</p><!--[if gte vml 1]><v:imagedata src="cid:one"/><![endif]-->', '<p>Hi</p><div style="display:none"><img src="cid:one"></div>', '<style>td { background: url(cid:one) }</style><p>Hi</p>']) {
      const { text, files, pictures } = await ofMessage(onPage(html, inline('image.png', 'one', SHOT)))
      expect([text, files, pictures]).toEqual([['Hi'], [], []])
    }
  })
})

describe('which pictures count', () => {
  const ONE = (attributes: string, bytes: Uint8Array = SHOT) => textOf(onPage(`<p>Hi</p><p><img src="cid:one" ${attributes}></p>`, inline('image.png', 'one', bytes)))

  test('the size that it is shown with counts, and where the page says none its own', async () => {
    const SEEN = 'Hi\n\n[Picture 1: not read]'
    expect(await ONE('')).toBe(SEEN)
    expect(await ONE('width="100%"')).toBe(SEEN)
    expect(await ONE('style="width:100%;height:auto"')).toBe(SEEN)
    expect(await ONE('width="472"')).toBe(SEEN)
    expect(await ONE('', LOGO)).toBe(SEEN)
    // a large file, shown small
    for (const small of ['width="120" height="60"', 'width="120"', 'height="40"', 'style="width:90pt"', 'style="height: 1cm"', 'style="max-width:100%; width: 100px"', 'width="1" height="1"']) expect(await ONE(small)).toBe('Hi')
    // a style says more than an attribute
    expect(await ONE('width="1248" height="650" style="width:60px;height:31px"')).toBe('Hi')
    expect(await ONE('width="20" height="20" style="width:624px;height:325px"')).toBe(SEEN)
    // a small file, shown large
    expect(await ONE('width="600" height="600"', picture(1, 1))).toBe('Hi')
  })

  test('one whose bytes nobody can show is said to be there', async () => {
    const { text, pictures, shown } = await read(emlFile(onPage('<p>Hi <img width="400" height="300" src="cid:one"> and <img width="400" height="300" src="cid:two"> and <img width="400" height="300" src="cid:three"></p>', inline('image001.emf', 'one', 'pixels', { type: 'image/x-emf' }), inline('a.png', 'two', ''), inline('b.png', 'three', ''))))
    expect(text).toEqual(['Hi [Picture 1: not read] and [Picture 2: not read] and [Picture 3: not read]'])
    expect(pictures.map(({ viewable }) => viewable)).toEqual([false, false, false])
    expect(shown).toEqual([new TextEncoder().encode('pixels'), null, null])
  })

  test('the same one is said once, also where a quote shows it again', async () => {
    const html = `<div>Is this still so?</div><div><img src="cid:a"></div><blockquote><div>Ada wrote:</div><div><img src="cid:b"></div><div>It fails.</div></blockquote><p><img src="cid:c"></p>`
    const { text, pictures } = await read(emlFile(onPage(html, inline('image.png', 'a', SHOT), inline('image001.png', 'b', SHOT), inline('image002.png', 'c', LINE))))
    expect(text.join('\n\n')).toBe('Is this still so?\n\n[Picture 1: not read]\n\n> Ada wrote:\n> \n> It fails.\n\n[Picture 2: not read]')
    expect(pictures).toHaveLength(2)
  })

  test('a quote that only repeats a sentence and its picture is left out', async () => {
    const said = 'Here is what I see in my browser since this morning.'
    const html = `<p>${said}</p><p><img src="cid:a"></p><blockquote><p>${said}</p><p><img src="cid:a"></p></blockquote>`
    expect(await textOf(onPage(html, inline('image.png', 'a', SHOT)))).toBe(`${said}\n\n[Picture 1: not read]\n\n> …`)
  })

  test(`more than ${PICTURES_MAX} are counted`, async () => {
    const html = Array.from({ length: PICTURES_MAX + 5 }, (_, i) => `<p><img width="400" height="300" src="data:image/png;base64,${asText(new TextEncoder().encode(`picture ${i}`))}"></p>`).join('')
    const { notes, pictures } = await read(emlFile({ html }))
    expect([notes[0]!.count, pictures.length]).toEqual([PICTURES_MAX + 5, PICTURES_MAX])
  })
})

describe('how a page names a picture', () => {
  test.each([
    ['in any letters', 'cid:Image001.PNG@01DC', 'image001.png@01dc'],
    ['with signs for an address', 'cid:image001.png%4001DC', 'image001.png@01DC'],
    ['with a sign that is none', 'cid:50%off', '50%off'],
    ['with room in it', 'cid:my picture.png', 'my picture.png'],
    ['with room around it', ' cid:one ', 'one'],
  ])('%s', async (_, address, number) => {
    const { text, files } = await read(emlFile(onPage(`<p>See <img src="${address}"></p>`, inline('image001.png', number, SHOT))))
    expect([text, files]).toEqual([['See [Picture 1: not read]'], []])
  })

  test('without quotes, and as a file without a number', async () => {
    expect(await textOf(onPage('<p>See <img src=cid:one width=400></p>', inline('image.png', 'one', SHOT)))).toBe('See [Picture 1: not read]')
    const { text, files } = await read(emlFile(onPage('<p>See <img src="cid:image001.png@01DC"></p>', { name: 'image001.png', type: 'image/png', bytes: SHOT })))
    expect([text, files]).toEqual([['See [Picture 1: not read]'], []])
  })

  test('two of one name are two pictures', async () => {
    const { shown } = await read(emlFile(onPage('<p>Before <img src="cid:a"> and after <img src="cid:b"></p>', inline('image.png', 'a', SHOT), inline('image.png', 'b', LINE))))
    expect(shown).toEqual([SHOT, LINE])
  })

  test('with the bytes in the page itself', async () => {
    const html = (bytes: string, more = '') => `<p>See <img src="data:image/png;base64,${bytes}"${more}></p>`
    const { text, shown } = await read(emlFile({ html: html(asText(SHOT).replace(/(.{76})/g, '$1\n')) }))
    expect([text, shown]).toEqual([['See [Picture 1: not read]'], [SHOT]])
    expect(await textOf({ html: html(asText(LOGO), ' width="120"') })).toBe('See')
    expect(await textOf({ html: '<p>See <img alt="the plan" src="data:image/svg+xml,%3Csvg/%3E"></p>' })).toBe('See the plan')
  })

  test('one in the web, and one that was not sent along, have their words and no place', async () => {
    expect(await textOf({ html: '<p>See <img src="https://acme.test/a.png" alt="the plan"> and <img src="cid:gone" alt="the house"></p>' })).toBe('See the plan and the house')
  })
})

describe('what stands beside it', () => {
  const ALT = (alt: string) => textOf(onPage(`<p>See <img src="cid:one" alt="${alt}"> here</p>`, inline('image.png', 'one', SHOT)))

  test('its own words stay, and a name that every program gives is none', async () => {
    expect(await ALT('A screenshot of a computer&#10;&#10;Description automatically generated')).toBe('See [Picture 1: not read] (A screenshot of a computer. Description automatically generated) here')
    for (const name of ['', ' ', 'image.png', 'Screenshot 2027-01-02.png', 'image', 'Image 1', 'inline image 1', 'Bild 2', 'picture', 'IMG_0412.JPG', '...']) expect(await ALT(name)).toBe('See [Picture 1: not read] here')
    expect(await ALT('The image of 3 doors')).toBe('See [Picture 1: not read] (The image of 3 doors) here')
    expect(await ALT(`${'long '.repeat(200)}`)).toBe(`See [Picture 1: not read] (${'long '.repeat(100)}…) here`)
  })

  test('a table with pictures stays one, and a picture stands also where letters have no size', async () => {
    const html = '<table><tr><th>Before</th><th>After</th></tr><tr><td><img src="cid:a"></td><td style="font-size:0;line-height:0"><img src="cid:b"></td></tr></table>'
    expect(await textOf(onPage(html, inline('a.png', 'a', SHOT), inline('b.png', 'b', LINE)))).toBe('| Before | After |\n| --- | --- |\n| [Picture 1: not read] | [Picture 2: not read] |')
  })

  test('a picture that is a link keeps it', async () => {
    expect(await textOf(onPage('<a href="https://acme.test/plan"><img src="cid:a"></a>', inline('a.png', 'a', SHOT)))).toBe('[[Picture 1: not read]](https://acme.test/plan)')
  })

  test('a text beside the page that only names the pictures says no more than the page', async () => {
    const attachments = [inline('image.png', 'one', SHOT)]
    for (const text of ['[image: image.png]', '[cid:one]', 'See\n[image: a very long name of a picture that somebody has pasted into it.png]']) expect(await textOf({ text, html: '<p>See <img src="cid:one"></p>', attachments })).toBe('See [Picture 1: not read]')
    // the text beside it says no size, and the page does
    const logo = await textOf({ text: 'A whole letter that the page does not have.\n[cid:logo]', html: '<p>See <img src="cid:logo" width="120"></p>', attachments: [inline('logo.png', 'logo', LOGO)] })
    expect(logo).not.toContain('[')
    const beside = await textOf({ text: 'A whole letter that the page does not have.\n[cid:one]', html: '<p>See <img src="cid:one"></p>', attachments })
    expect(beside).toStartWith('See [Picture 1: not read]\n\nThis email holds another text')
    expect(beside).toEndWith('A whole letter that the page does not have.')
  })

  test('nobody can write a mark himself', async () => {
    const mark = '\ufddf0\ufde0'
    const { text } = await read(emlFile({ subject: `Hi ${mark}`, from: [`Ada ${mark}`, 'ada@acme.test'], html: `<p>${mark} &#xfddf;0&#xfde0; and <img src="cid:one" alt="x ${mark}"></p>`, attachments: [inline('a.png', 'one', SHOT)] }))
    expect(text.join('\n\n').match(/Picture 1/g)).toHaveLength(1)
    expect(text.at(-1)).toBe('0 0 and [Picture 1: not read] (x 0)')
    expect((await read(emlFile({ text: `Hi ${mark} [cid:one]`, attachments: [inline('a.png', 'one', SHOT)] }))).text).toEqual(['Hi 0 [Picture 1: not read]'])
  })
})

describe('for a reader that looks at every picture', () => {
  const ALL: AttachmentRules = { ...RULES, picturesShown }
  const readAll = async (message: MadeMessage, type: typeof EML | typeof MSG = EML) => {
    const bytes = (type === EML ? emlFile : msgFile)(message)
    const { markdown, pictures, notes } = await convertMessage(bytes, type, ALL)
    const files = await attachedFiles(bytes, type, ALL)
    expect([pictures, notes]).toEqual([[], []])
    return { text: markdown.split('\n\n'), files: files.map(({ name }) => name), bytes: files.map(({ bytes: own }) => asText(own)) }
  }
  const [A, B] = [inline('image.png', 'a', SHOT), inline('image.png', 'b', LINE)]

  test.each([EML, MSG] as const)('%s: each one is a file behind the attached ones, and the text has its name', async (type) => {
    const { text, files, bytes } = await readAll(onPage('<p>Before:</p><p><img src="cid:b"></p><p>After:</p><p><img src="cid:a" alt="the new one"></p><p><img width=120 height=40 src="cid:logo"></p>', A, inline('logo.png', 'logo', LOGO), B, { name: 'plan.pdf', type: 'application/pdf', bytes: '%PDF' }), type)
    expect(text).toEqual(['- Attached: plan.pdf; image.png; image (2).png', 'Before:', '[Picture: image (2).png, attached]', 'After:', '[Picture: image.png, attached] (the new one)'])
    expect(files).toEqual(['plan.pdf', 'image.png', 'image (2).png'])
    expect(bytes.slice(1)).toEqual([asText(SHOT), asText(LINE)])
  })

  test('without a page, in the page itself, and the photo of an iPhone', async () => {
    expect(await readAll({ text: 'See [cid:a]', attachments: [A] })).toMatchObject({ text: ['- Attached: image.png', 'See [Picture: image.png, attached]'], files: ['image.png'] })
    expect(await readAll({ html: `<p>See <img src='data:image/png;base64,${asText(SHOT)}'> and <img src=data:image/jpeg;base64,${asText(LINE)} width=700></p>` })).toMatchObject({ text: ['- Attached: picture.png; picture.jpg', 'See [Picture: picture.png, attached] and [Picture: picture.jpg, attached]'], bytes: [asText(SHOT), asText(LINE)] })
    expect(await readAll(onPage('<p>See <img src="cid:c"></p>', inline('IMG_1.HEIC', 'c', 'photo')))).toMatchObject({ text: ['- Attached: IMG_1.HEIC', 'See [Picture: IMG_1.HEIC, attached]'], files: ['IMG_1.HEIC'] })
  })

  test('one that came twice is one file, also where the second has another name', async () => {
    const { text, files } = await readAll(onPage('<p><img src="cid:b"> and <img src="cid:a"></p>', A, inline('image001.png', 'b', SHOT)))
    expect([text, files]).toEqual([['- Attached: image001.png', '[Picture: image001.png, attached] and [Picture: image001.png, attached]'], ['image001.png']])
  })

  test('a logo that only the page shows small is none of them, and neither is one that nobody sees', async () => {
    const attachments = [A, inline('logo.png', 'logo', LOGO)]
    for (const html of ['<p>See <img src="cid:a"></p><p><img src="cid:logo" width="120"></p>', '<p>See <img src="cid:a"></p><p style="display:none"><img src="cid:logo"></p>', '<style>.l{width:90px}</style><p>See <img src="cid:a"></p><p><img class="l" src="cid:logo"></p>'])
      expect(await readAll({ text: 'See [cid:a]\n\n[cid:logo]', html, attachments })).toMatchObject({ text: ['- Attached: image.png', 'See [Picture: image.png, attached]'], files: ['image.png'] })
  })

  test('what its program calls attached stays a file under its number, whatever the page says of it', async () => {
    const attached = (name: string, bytes: Uint8Array): MadeAttachment => ({ name, type: 'image/png', bytes })
    const message = onPage('<p><img src="cid:image002.png@01DC"> <img width="40" src="cid:image001.png"></p>', A, attached('image001.png', LOGO), attached('image002.png', SHOT), attached('image003.png', SHOT))
    expect((await readAll(message)).files).toEqual(['image001.png', 'image002.png', 'image003.png', 'image.png'])
  })
})

describe('in what mail programs pack around an email', () => {
  const PAGE = '<p>See <img src="cid:one"></p>'

  test('a signed one', async () => {
    const whole = new TextDecoder().decode(emlFile(onPage(PAGE, inline('image.png', 'one', SHOT))))
    const { text, files, shown } = await read(emlFile({ subject: 'Signed', attachments: [{ name: 'smime.p7m', type: 'application/pkcs7-mime', bytes: signedPackage(whole.slice(whole.indexOf('Content-Type: '))) }] }))
    expect([text, files, shown]).toEqual([['# Signed', 'See [Picture 1: not read]'], [], [SHOT]])
  })

  test('winmail.dat, where Outlook hides the pictures of the text', async () => {
    const files = [{ title: 'IMAGE0~1.PNG', longName: 'image001.png', number: 'one', bytes: SHOT, isHidden: true }, { title: 'IMAGE0~2.PNG', longName: 'image002.png', number: 'two', bytes: LINE, isHidden: true }, { title: 'plan.pdf', bytes: '%PDF' }]
    const given = await read(emlFile({ subject: 'Packed', attachments: [{ name: 'winmail.dat', type: 'application/ms-tnef', bytes: winmailFile({ html: PAGE, files }) }] }))
    expect([given.text, given.files, given.shown]).toEqual([['# Packed', '- Attached: plan.pdf', 'See [Picture 1: not read]'], ['plan.pdf'], [SHOT]])
  })

  test('saved by Outlook, which hides them too: one that the text does not name is no file', async () => {
    const hidden = { hidden: true }
    const given = await read(msgFile(onPage(PAGE, inline('image001.png', 'one', SHOT, hidden), inline('image002.png', 'two', picture(900, 700, 9), hidden), { name: 'notes.txt', bytes: 'x', hidden: true })), MSG)
    expect([given.text, given.files, given.shown, given.holds]).toEqual([['See [Picture 1: not read]'], [], [SHOT], 0])
  })

  test('a large one is read from the file when somebody asks for it', async () => {
    const noise = new Uint8Array(2_000 * 1_500 * 3)
    for (let i = 0, seed = 7; i < noise.length; i++) {
      seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5
      noise[i] = seed >>> 24
    }
    const large = encodePng({ width: 2_000, height: 1_500, kind: RGB, data: noise }, Infinity)!
    expect(large.length).toBeGreaterThan(2_000_000)
    const { text, shown } = await read(emlFile(onPage(PAGE, inline('image.png', 'one', large))))
    expect(text).toEqual(['See [Picture 1: not read]'])
    expect(Buffer.compare(shown[0]!, large)).toBe(0)
    expect(imageInfo(shown[0]!)).toMatchObject({ width: 2_000, height: 1_500 })
  })

  test('a key that no picture has', async () => {
    expect(await pictureIn(emlFile(onPage(PAGE, inline('image.png', 'one', SHOT))), EML, 'f'.repeat(32))).toBeNull()
  })
})
