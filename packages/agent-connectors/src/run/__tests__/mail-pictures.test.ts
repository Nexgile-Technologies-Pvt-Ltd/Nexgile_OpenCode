/** The pictures that somebody has put into the text of a mail: where each stands, by which name, which ones are only signs of a company, and how they come along. */
import { describe, expect, test } from 'bun:test'
import { isSmallPicture } from '@nexgile/agent-spec/page-looks'
import type { JsonObject } from '../../json.ts'
import { filesAt, MOST_FILES, type Piece, withAll } from '../mail-files.ts'
import { inParts, noteOlder, wholeText, type Written, writtenIn } from '../texts/mail.ts'
import { bytesInPage, isLogo, MailPictures, nameFor, namesPictures, pictureByNumber, placeIn, withoutPictures } from '../texts/mail-pictures.ts'
import { everyPart, type MimePart, partsOf, textFrom } from '../texts/mime.ts'

/** The first bytes of a PNG with this size. They say all that we look for. */
function png(width: number, height: number, length = 64): Uint8Array {
  const bytes = new Uint8Array(length)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, height)
  return bytes
}
const piece = (id: string | null, name: string, { bytes = png(600, 400), type = 'image/png', isInline = true, ...more }: Partial<Omit<Piece, 'bytes'>> & { bytes?: Uint8Array } = {}): Piece => ({ id, name, type, isInline, size: bytes.length, bytes: async () => bytes, ...more })
const shot = (id: string, more = 'width="562" height="330"') => `<img src="cid:${id}" ${more}>`
const readWith = (beside: readonly Piece[], page: string, plain = '') => {
  const pictures = new MailPictures(beside)
  const written: Written = { plain, pages: page === '' ? [] : [page], pictureOf: pictures.nameOf }
  return { pictures, written, text: wholeText(written).text }
}
const names = (pictures: MailPictures<Piece>) => pictures.all.map(({ name }) => name)

describe('the text says where a picture stands', () => {
  test('as Outlook writes it, with the words that a program has found for it', () => {
    const { text, pictures } = readWith([piece('<image001.png@01DB5D12.6C05F070>', 'image001.png')],
      '<p class=MsoNormal>This comes up:<o:p></o:p></p><p class=MsoNormal><img width=562 height=330 style="width:5.8541in;height:3.4375in" id="Picture_x0020_1" src="cid:image001.png@01DB5D12.6C05F070" alt="A window with a red bar"></p><p>What now?</p>')
    expect(text).toBe('This comes up:\n[image: image001.png, A window with a red bar]\nWhat now?')
    expect(names(pictures)).toEqual(['image001.png'])
  })
  test('as Gmail writes it: all have one name, and the text tells them apart', () => {
    const beside = [piece('<ii_m5a1>', 'image.png'), piece('<ii_m5a2>', 'image.png'), piece('<ii_m5a3>', 'image.png')]
    const { text, pictures } = readWith(beside, `<div>First<div>${shot('ii_m5a2', 'alt="image.png" width="562" height="330"')}</div>then<div>${shot('ii_m5a1', 'alt="image.png" width="400" height="330"')}</div></div>`, 'First\n[image: image.png]\nthen\n[image: image.png]')
    expect(text).toBe('First\n[image: image.png]\nthen\n[image: image (2).png]')
    expect(pictures.all.map(({ name, of }) => [name, beside.indexOf(of!)])).toEqual([['image.png', 1], ['image (2).png', 0]])
    expect(beside.map((one) => pictures.has(one))).toEqual([true, true, false])
  })
  test.each<[string, string]>([
    ['with signs in its number that an address may not have', 'cid:a%2Bb%20c%40x.test'], ['in large letters', 'CID:A+B C@X.TEST'], ['with a sign that is no code', 'cid:a+b c@x.test'],
  ])('%s', (_, src) => expect(readWith([piece('<A+b c@x.test>', 'one.png')], `<img src="${src}">`).text).toBe('[image: one.png]'))
  test('by its name, when nobody has told its number', () => {
    expect(readWith([piece(null, 'image001.png')], shot('image001.png@01DB5D12.6C05F070')).text).toBe('[image: image001.png]')
    // the number of one is known, and it is another one
    expect(readWith([piece('<other>', 'image001.png')], shot('image001.png@01DB5D12.6C05F070')).text).toBe('')
  })
  test('the same picture twice has one name', () => {
    const { text, pictures } = readWith([piece('a', 'plan.png')], `${shot('a')}<p>and again</p>${shot('a')}<p>and small</p>${shot('%61', 'width=20 height=20')}`)
    expect(text).toBe('[image: plan.png]\nand again\n[image: plan.png]\nand small\n[image: plan.png]')
    expect(pictures.all).toHaveLength(1)
  })
  test('nothing in a name ends the sign too soon, and nothing in it is a page', () => {
    expect(readWith([piece('a', 'a [1]\r\n] <b>&amp; "c".png')], `x ${shot('a')} y`).text).toBe('x [image: a 1 <b>&amp; "c".png] y')
    expect(readWith([piece('a', ' ][ ')], shot('a')).text).toBe('[image: picture]')
    expect(readWith([piece('a', `${'n'.repeat(5_000)}.png`)], shot('a')).text.length).toBeLessThan(250)
  })
  test('a file with its name is another one', () => {
    const { text } = readWith([piece('f', 'image.png', { isInline: false }), piece('a', 'image.png'), piece('b', 'Image.PNG')], shot('a') + shot('b'))
    expect(text).toBe('[image: image (2).png][image: Image (3).PNG]')
  })
  test('one that stands in the page itself has a name too', () => {
    const data = Buffer.from(png(600, 400)).toString('base64')
    const { text, pictures } = readWith([], `<p>Look</p><img src="data:image/png;base64,${data}"><img src="data:image/jpeg;name=x;base64,\n${data.slice(0, 40)}\n${data.slice(40)}" alt="a cat">`)
    expect(text).toBe('Look\n[image: picture.png][image: picture.jpg, a cat]')
    expect(pictures.all.map((one) => [one.type, one.of, bytesInPage(one)])).toEqual([['image/png', null, png(600, 400)], ['image/jpeg', null, png(600, 400)]])
    for (const src of ['data:text/html;base64,PGI+', 'data:image/png,abc', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,%00', 'https://x.test/a.png', 'cid:', 'cid:nobody', '']) expect([src, readWith([piece('a', 'a.png')], `<img src="${src}">`).text]).toEqual([src, ''])
  })
  test('what is no picture is none, whatever the page says', () => {
    const pdf = piece('a', 'order.pdf', { type: 'application/pdf' })
    const { text, pictures } = readWith([pdf], shot('a'))
    expect([text, pictures.has(pdf)]).toEqual(['', false])
    expect(readWith([piece('a', 'photo.HEIC', { type: 'application/octet-stream' })], shot('a')).text).toBe('[image: photo.HEIC]')
  })
  test('one that nobody sees has no place in the text', () => {
    const one = piece('a', 'a.png')
    for (const page of [`<div style="display:none">${shot('a')}</div>`, `<style>.x{display:none}</style><p class=x>${shot('a')}</p>`, `<!-- ${shot('a')} -->`]) {
      const { text, pictures } = readWith([one], page)
      expect([page, text, pictures.has(one)]).toEqual([page, '', false])
    }
  })
  test('no more than anybody sends', () => {
    const beside = Array.from({ length: 300 }, (_, at) => piece(`n${at}`, 'image.png'))
    const { pictures } = readWith(beside, beside.map(({ id }) => shot(id!)).join(''))
    expect(pictures.all).toHaveLength(200)
  })
})

describe('the signs of a company stay away', () => {
  test.each<[string, string, boolean]>([
    ['a logo', 'width=120 height=40', true], ['a sign of a network', 'width="24" height="24"', true], ['a line', 'width=600 height=2', true], ['a point', 'width=1 height=1', true],
    ['in points', 'style="width:90.0pt;height:30.0pt"', true], ['in inches', "style='width:.8in; height:0.5in'", false], ['in whole inches', 'style="width:1.25in;height:0.5in"', true], ['in centimetres', 'style="height: 1cm; width: 3cm"', true],
    ['a picture', 'width=300 height=200', false], ['one line of a screen', 'width=600 height=40', false], ['one that says nothing', '', false], ['one that is as wide as the page', 'width="100%"', false],
    ['only a height', 'height=20', true], ['a height that says nothing of it', 'height=100', false], ['another width', 'style="max-width:20px"', false],
  ])('%s', (_, size, isAway) => {
    const one = piece('a', 'a.png')
    const { text, pictures } = readWith([one], `x ${shot('a', size)}`)
    expect([text, pictures.has(one)]).toEqual([isAway ? 'x' : 'x [image: a.png]', true])
  })
  test('the bytes say it, where the page does not', () => {
    expect([isLogo({ isSizeKnown: false }, png(120, 40)), isLogo({ isSizeKnown: true }, png(120, 40)), isLogo({ isSizeKnown: false }, png(300, 200)), isLogo({ isSizeKnown: false }, new Uint8Array(3))]).toEqual([true, false, false, false])
    expect([isSmallPicture({ width: 150, height: 100 }), isSmallPicture({ width: 149, height: 100 }), isSmallPicture({ width: 32, height: 500 }), isSmallPicture({ width: 31, height: 500 }), isSmallPicture({ width: null, height: null })]).toEqual([false, true, false, true, false])
  })
  test('so nobody asks for a list of files because of a logo', () => {
    expect([namesPictures(`<p>${shot('a')}`), namesPictures(`<p>${shot('a', 'width=90 height=30')}`), namesPictures('<img src="https://x.test/cid:a">'), namesPictures('we paid with CID: 5'), namesPictures(`<div hidden>${shot('a')}</div>`), namesPictures('')]).toEqual([true, false, false, false, false, false])
  })
})

describe('with the text that stands beside the page', () => {
  test('a mail that is only a picture stays one', () => {
    expect(readWith([piece('a', 'image.png')], shot('a'), '[image: image.png]').text).toBe('[image: image.png]')
    expect(readWith([piece('a', 'image.png')], shot('a'), '[cid:a]').text).toBe('[image: image.png]')
  })
  test('a page that is only a picture, and the words that say what stands in it', () => {
    const { written, text } = readWith([piece('a', 'offer.png')], shot('a'), 'Paper for 3.00 EUR')
    expect(text).toBe('[image: offer.png]\n\nPaper for 3.00 EUR')
    expect(inParts(written, 'x', 100, () => undefined, 'This mail').text).toBe(text)
  })
  test('a text alone has its pictures where its program has written them', () => {
    expect(readWith([piece('<image001.png@01DB>', 'image001.png')], '', 'Hello\n[cid:image001.png@01DB]\nBye [cid:nobody]').text).toBe('Hello\n[image: image001.png]\nBye [cid:nobody]')
  })
  test('a logo of the page has no name in the text beside it either', () => {
    expect(readWith([piece('a', 'logo.png')], shot('a', 'width=90 height=30'), 'Hello\n[cid:a]').text).toBe('Hello\n[cid:a]')
  })
  const old = 'From: A <a@b.test>\nSent: Monday, 1 January 2027 10:00\nTo: C <c@d.test>\nSubject: Old\n\nOld text'
  test('a picture below the last word is from the sender, and one in the old mail from before', () => {
    const page = `<p>New text</p><p>${shot('a')}</p><p>${shot('b')}</p><div>${old.replaceAll('<', '&lt;').replaceAll('\n', '<br>')} ${shot('c')}</div>`
    const beside = ['a', 'b', 'c'].map((id) => piece(id, 'image.png'))
    for (const plain of ['', `New text\n\n[cid:a]\n\n[cid:b]\n\n${old} [cid:c]`, `New text\n\n${old}`]) {
      const { text, older } = inParts(readWith(beside, page, plain).written, 'Re: Old', 10_000, () => undefined, 'This mail')
      expect([plain, text]).toEqual([plain, 'New text\n[image: image.png]\n[image: image (2).png]'])
      expect(older.map((one) => one.text)).toEqual(['Old text [image: image (3).png]'])
    }
  })
  test('the signs count for nothing when two texts are compared', () => {
    for (const sign of ['[image: b.png]', '[cid:b@c]', '[CID: b]', '[Image: a, b & c]']) expect(withoutPictures(`a ${sign} c`)).toBe(`a ${' '.repeat(sign.length)} c`)
    for (const text of ['[imagine: x]', '[a]', '[cid', '[image: a\nb]']) expect(withoutPictures(text)).toBe(text)
  })
})

describe('between two texts of a mail', () => {
  const part = (head: string, body: string) => `${head}\r\n\r\n${body}\r\n`
  const photo = (id = '', place = 'inline') => part(`Content-Type: image/png; name="IMG_1.png"\r\nContent-Disposition: ${place}; filename="IMG_1.png"${id}\r\nContent-Transfer-Encoding: base64`, Buffer.from(png(600, 400)).toString('base64'))
  async function read(type: string, parts: readonly string[]) {
    const whole = partsOf(new TextEncoder().encode(`Content-Type: multipart/${type}; boundary="x"\r\n\r\n${parts.map((one) => `--x\r\n${one}`).join('')}--x--\r\n`))
    const pieces = new Map(everyPart(whole).filter((one) => !one.type.startsWith('text/')).map((one, at): [MimePart, Piece] => [one, piece(one.id ?? `part-${at}`, one.name ?? 'file', { bytes: one.bytes, type: one.type, isInline: one.isInline })]))
    const pictures = new MailPictures([...pieces.values()])
    const written = { ...(await writtenIn(whole, everyPart(whole), (one) => ({ type: one.type, parts: one.parts, isText: one.type.startsWith('text/'), picture: placeIn(pieces.get(one)) }), (one) => textFrom(one.bytes, one.line))), pictureOf: pictures.nameOf }
    return { text: wholeText(written).text, files: [...pieces.values()].filter((one) => !pictures.has(one)).map(({ name }) => name) }
  }
  test('a photo from a phone stands where its program shows it', async () => {
    expect(await read('mixed', [part('Content-Type: text/html', '<p>Broken here:</p>'), photo(), part('Content-Type: text/html', '<p>Sent from my phone</p>')])).toEqual({ text: 'Broken here:\n\n[image: IMG_1.png]\n\nSent from my phone', files: [] })
    expect(await read('mixed', [part('Content-Type: text/plain', 'Broken here:'), photo(), part('Content-Type: text/plain', 'Sent from my phone')])).toEqual({ text: 'Broken here:\n[image: IMG_1.png]\nSent from my phone', files: [] })
  })
  test('one that is attached is a file', async () => {
    expect(await read('mixed', [part('Content-Type: text/html', '<p>Here</p>'), photo('', 'attachment')])).toEqual({ text: 'Here', files: ['IMG_1.png'] })
  })
  test('one that a page names stands there once, wherever its program has put it', async () => {
    for (const type of ['related', 'mixed']) for (const [src, id] of [['ab', 'ab'], ['AB@x', 'Ab@X'], ['a%20b', 'a b']] as const) expect([type, await read(type, [part('Content-Type: text/html', `<p>Here ${shot(src)} there</p>`), photo(`\r\nContent-ID: <${id}>`)])]).toEqual([type, { text: 'Here [image: IMG_1.png] there', files: [] }])
  })
  test('one that belongs to a page, and that the page does not name, is a file', async () => {
    expect(await read('related', [part('Content-Type: text/html', '<p>Here</p>'), photo('\r\nContent-ID: <ab>')])).toEqual({ text: 'Here', files: ['IMG_1.png'] })
  })
})

describe('what comes along', () => {
  async function bring(beside: readonly Piece[], page: string, input: JsonObject = {}, { most = 1_000_000, isOld = false, plain = '', isNamed = true } = {}) {
    const [notes, kept]: [string[], string[]] = [[], []]
    const { pictures, written } = readWith(beside, page, plain)
    const keep = ({ name }: { name: string }) => { kept.push(name); return `kept ${name}` }
    const said = await withAll({ parts: { input, keep: keep as never, note: (text) => notes.push(text) }, all: isOld ? filesAt(beside) : beside, pictures: isOld ? null : pictures, most, isNamed }, (note) => ({ ...inParts(written, 'x', 10_000, note, 'This mail') }))
    return { ...said, notes, kept }
  }
  const nameOf = (all: unknown) => (all as Array<{ name: string; file?: string }>).map(({ name, file }) => (file === undefined ? `${name}, not here` : name))
  const big = png(600, 400)

  test('files and pictures, each in its list', async () => {
    const all = [piece('f', 'order.pdf', { type: 'application/pdf', isInline: false }), piece('a', 'image001.png'), piece('l', 'logo.png')]
    const got = await bring(all, `<p>See ${shot('a')}</p>${shot('l', 'width=90 height=30')}`)
    expect(got).toEqual({
      text: 'See [image: image001.png]', older: [], passesOn: false, notes: [], kept: ['order.pdf', 'image001.png'],
      files: [{ name: 'order.pdf', type: 'application/pdf', size: 64, file: 'kept order.pdf' }], pictures: [{ name: 'image001.png', type: 'image/png', size: 64, file: 'kept image001.png' }],
    })
    const before = await bring(all, `<p>See ${shot('a')}</p>${shot('l', 'width=90 height=30')}`, {}, { isOld: true })
    expect([before.text, nameOf(before.files), 'pictures' in before]).toEqual(['See [image: image001.png]', ['order.pdf'], false])
  })
  test('a logo whose size only its bytes say goes out of the text too', async () => {
    const got = await bring([piece('l', 'logo.png', { bytes: png(120, 40) }), piece('a', 'shot.png', { bytes: big })], `<p>See</p>${shot('a', '')}<p>${shot('l', '')}</p>`)
    expect([got.text, nameOf(got.pictures), got.kept]).toEqual(['See\n[image: shot.png]', ['shot.png'], ['shot.png']])
    // somebody has asked for it
    expect(nameOf((await bring([piece('l', 'logo.png', { bytes: png(120, 40) })], shot('l', ''), { onlyFiles: ['logo.png'] })).pictures)).toEqual(['logo.png'])
  })
  test('one of an older mail is only named, until somebody asks for it', async () => {
    const page = `<p>New ${shot('a')}</p><div>-----Original Message-----<br>From: A &lt;a@b.test&gt;<br>Sent: Monday, 1 January 2027 10:00<br>To: C<br>Subject: Old<br><br>Old ${shot('b')}</div>`
    const beside = [piece('a', 'new.png'), piece('b', 'old.png')]
    expect(nameOf((await bring(beside, page)).pictures)).toEqual(['new.png', 'old.png, not here'])
    expect(nameOf((await bring(beside, page, { onlyFiles: [' OLD.png '] })).pictures)).toEqual(['new.png, not here', 'old.png'])
    expect(nameOf((await bring(beside, page, { withFiles: false })).pictures)).toEqual(['new.png, not here', 'old.png, not here'])
  })
  test('what belongs to the text and stands nowhere in it is a file, such as a PDF from a phone', async () => {
    const beside = [piece('p', 'scan.pdf', { type: 'application/pdf' }), piece('q', 'lost.png')]
    expect(nameOf((await bring(beside, '<p>Here</p>')).files)).toEqual(['scan.pdf', 'lost.png'])
    expect(nameOf((await bring(beside, '<p>Here</p>', {}, { isOld: true })).files)).toEqual(['scan.pdf'])
  })
  test('so many at once, the files first', async () => {
    const files = Array.from({ length: 15 }, (_, at) => piece(`f${at}`, `f${at}.txt`, { type: 'text/plain', isInline: false }))
    const shots = Array.from({ length: 10 }, (_, at) => piece(`p${at}`, `p${at}.png`))
    const got = await bring([...shots, ...files], shots.map(({ id }) => shot(id!)).join(' '))
    expect([got.kept.length, got.kept.at(-1), nameOf(got.pictures).at(-1)]).toEqual([MOST_FILES, 'p4.png', 'p9.png, not here'])
    expect(got.notes).toEqual(['This mail has 25 files and pictures, and 20 of them came with it. Name the others in "onlyFiles" to get them.'])
    expect((await bring(files.slice(0, 3), '', {}, { most: 130 })).notes).toEqual(['This mail has 3 files, and 2 of them came with it. Name the others in "onlyFiles" to get them.'])
    expect((await bring(files.slice(0, 3), '', {}, { most: 130, isOld: true, isNamed: false })).notes).toEqual(['This mail has 3 files. Only the first ones came with it.'])
  })
  test('a name that is not there is told with those that are', async () => {
    const beside = [piece('f', 'a.pdf', { type: 'application/pdf', isInline: false }), piece('a', 'b.png')]
    await expect(bring(beside, shot('a'), { onlyFiles: ['c.png'] })).rejects.toThrow('This mail has no file "c.png". It has "a.pdf", "b.png".')
    await expect(bring([], 'x', { onlyFiles: ['c.png'] })).rejects.toThrow('This mail has no file "c.png". It has none at all.')
  })
  test('a picture in the page that is damaged goes, and the text with it', async () => {
    const got = await bring([], 'See <img src="data:image/png;base64,AAAAA">')
    expect([got.text, got.pictures, got.notes]).toEqual(['See', [], []])
  })
  test('what the page hides is told once, also when the text was made twice', async () => {
    const got = await bring([piece('l', 'logo.png', { bytes: png(120, 40) })], `See ${shot('l', '')}<div style="display:none">hidden words</div>`)
    expect(got.notes).toEqual(['This mail has words that nobody sees who opens it. They are not in this text.'])
  })
  test('a link to a file is no file', async () => {
    const got = await bring([piece('x', 'plan.docx', { type: null, isInline: false, isLink: true })], 'x')
    expect(got.files).toEqual([{ name: 'plan.docx', type: null, size: 64, isLink: true }])
  })
  test('a part without a name is called by its kind', () => {
    expect(['image/jpeg', 'image/svg+xml', 'image/x-png', 'message/rfc822', 'application/pdf', 'image/vnd.adobe.photoshop', ''].map(nameFor)).toEqual(['picture.jpg', 'picture.svg', 'picture.png', 'mail.eml', 'file', 'file', 'file'])
  })
})

describe('a page that names its pictures by an address, as a system for customers does', () => {
  const at = (name: string, { isInline = false, ...more }: Partial<Omit<Piece, 'bytes'>> = {}) => piece(null, name, { isInline, ...more })
  const readAt = (beside: readonly Piece[], page: string) => {
    const pictures = new MailPictures(beside, (src) => beside.find(({ name }) => src === `https://files.test/${name}`))
    return { pictures, text: wholeText({ plain: '', pages: [page], pictureOf: pictures.nameOf }).text }
  }
  test('says where each stands, and an address that leads to none of them is nothing', () => {
    const { text, pictures } = readAt([at('shot.png'), at('plan.pdf', { type: 'application/pdf' })], '<p>See</p><img src="https://files.test/shot.png"><img src="https://tracker.test/1.gif"><img src="https://files.test/plan.pdf">')
    expect([text, names(pictures)]).toEqual(['See\n[image: shot.png]', ['shot.png']])
  })
  test('the size that the system knows says that it is a logo, when the page does not', () => {
    const [logo, shot] = [at('logo.png', { width: 120, height: 40 }), at('shot.png', { width: 600, height: 400 })]
    const { text, pictures } = readAt([logo, shot], '<img src="https://files.test/logo.png"><p>See</p><img src="https://files.test/shot.png">')
    expect([text, pictures.has(logo), pictures.all.map(({ name, isSizeKnown }) => [name, isSizeKnown])]).toEqual(['See\n[image: shot.png]', true, [['shot.png', true]]])
  })
})

describe('a mail whose files nobody has asked for', () => {
  const textOf = (page: string, plain = '') => wholeText({ plain, pages: page === '' ? [] : [page], pictureOf: pictureByNumber() }).text
  test('says the name in the number of the picture, and "picture" where there is none', () => {
    expect(textOf(`<p>See</p>${shot('Image001.PNG@01DB5D12.6C05F070')}<p>and</p>${shot('ii_m5abc')}<p>and</p>${shot('5E1F-22@mac.test')}`)).toBe('See\n[image: Image001.PNG]\nand\n[image: picture]\nand\n[image: picture]')
    expect(textOf(`<p>See</p>${shot('M%C3%A4rz%20[1].png@x')}`)).toBe('See\n[image: März 1 .png]')
  })
  test('says nothing of a logo and of a picture on a foreign server, also not where the text beside the page does', () => {
    expect(textOf(`<p>See</p><p>this</p>${shot('logo.png@x', 'width="90" height="30"')}<img src="https://tracker.test/1.png" width="600" height="400">`, 'See\nthis\n[cid:logo.png@x]')).toBe('See\nthis')
  })
  test('without a page, the mark of its program becomes the same one', () => {
    expect(textOf('', 'See\n[cid:image001.png@01DB5D12.6C05F070]\nbelow')).toBe('See\n[image: image001.png]\nbelow')
  })
})

test('pages that somebody has made to take long are read in time', () => {
  const begin = performance.now()
  const beside = Array.from({ length: 300 }, (_, at) => piece(`n${at}`, 'image.png'))
  const pages = [
    shot('n1').repeat(50_000), Array.from({ length: 50_000 }, (_, at) => shot(`x${at}`)).join(''), `<img src="data:image/png;base64,${' '.repeat(2_000_000)}!">`, `<img src="data:image/png;base64,${'A'.repeat(8_000_000)}">`,
    `<img src="data:image/png${';a=b'.repeat(200_000)}">`, `<img src="cid:${'%41'.repeat(500_000)}">`, `<img src=cid:n1 style="${'width:'.repeat(300_000)}">`, `<img src=cid:n1 style="width${' '.repeat(1_000_000)}">`, `<img src=cid:n1 width="${'9'.repeat(1_000_000)}">`,
  ]
  for (const page of pages) readWith(beside, page)
  for (const plain of ['[cid:'.repeat(300_000), '[image: '.repeat(300_000), `${'\n'.repeat(300_000)}[image: x]`]) { readWith(beside, '<p>x</p>', plain); inParts(readWith(beside, '<p>x</p>', plain).written, 'x', 1_000, () => undefined, 'x') }
  expect(performance.now() - begin).toBeLessThan(20_000)
  noteOlder({ note: () => undefined }, [])
})
