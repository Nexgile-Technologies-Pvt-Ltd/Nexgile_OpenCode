/** Which picture in a message of a system for customers is which of its files, and where the file lies. */
import { describe, expect, test } from 'bun:test'
import { asText } from '../../calls/html.ts'
import { filed as ofHubSpot, load as fromHubSpot } from '../hubspot/talk-files.ts'
import type { AskedAnswer } from '../index.ts'
import { filed as ofIntercom, load as fromIntercom, withPictures } from '../intercom-files.ts'
import { load as fromFreshdesk, withPictures as inFreshdesk } from '../freshdesk-files.ts'
import { ANY_PICTURE, type Filed, listedOf, type Load, picturesOf, type PicturesOf } from '../ticket-files.ts'

const shown = (page: string, pictures: PicturesOf) => ({ text: asText(page, { pictureOf: pictures.pictureOf }), files: listedOf(pictures).map(({ name, isInText }) => [name, isInText]) })
const file = (name: string, more: Partial<Filed> = {}): Filed => ({ name, type: 'image/png', size: 9_000, link: `https://files.test/${name}?right=1`, ...more })
/** What is asked when this file is loaded, and the answers, one after the other. */
async function loading(load: Load, link: string, answers: Array<Partial<AskedAnswer> & { location?: string }>) {
  const asked: Array<{ at: string; link?: string; path: string }> = []
  const ask = async ({ at = 'api', path }: { at?: string; path: string }, _: unknown, how: { link?: string } = {}) => {
    asked.push({ at, path, ...(how.link !== undefined && { link: how.link }) })
    const { location, ...answer } = answers[asked.length - 1]!
    return { status: 200, file: null, headerOf: (name: string) => (name === 'location' ? (location ?? null) : null), ...answer }
  }
  return { came: await load({ ask } as never, file('a.png', { link }), { name: 'a.png', type: null }), asked }
}
const BYTES = { name: 'a.png', type: 'image/png', bytes: new Uint8Array(3) }

describe('the names of the pictures', () => {
  test('two with one name that both stand in the text, and a third one beside it', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => file('image.png', { link: `https://files.test/${id}/image.png` }))
    const page = `<p>One</p><img src="${b!.link}"><p>two</p><img src="${a!.link}?x">`
    expect(shown(page, picturesOf({ page, files: [a!, b!, c!] }))).toEqual({ text: 'One\n[image: image (2).png]\ntwo\n[image: image (3).png]', files: [['image (3).png', true], ['image (2).png', true], ['image.png', false]] })
    expect(shown(page, picturesOf({ page, files: [a!, b!] }))).toEqual({ text: 'One\n[image: image.png]\ntwo\n[image: image (2).png]', files: [['image (2).png', true], ['image.png', true]] })
  })
  test('the list names a logo of the text as it is, and the text does not', () => {
    const page = '<p>One</p><img src="https://files.test/logo.png" width="90" height="30">'
    expect(shown(page, picturesOf({ page, files: [file('logo.png')] }))).toEqual({ text: 'One', files: [['logo.png', true]] })
  })
})

describe('Intercom', () => {
  const upload = (name: string, link: string, more: Record<string, unknown> = {}) => ({ type: 'upload', name, url: link, content_type: 'image/png', filesize: 9_000, width: null, height: null, ...more })
  const STORE = 'https://acme.intercom-attachments-7.com/i/o'
  const CDN = 'https://downloads.intercomcdn.com/i/o'
  test('the picture in the text has another host than the file, and the same signature', () => {
    const page = `<p>See</p><img src="${CDN}/1/shot.png?expires=1&amp;signature=aaa"><img src="${CDN}/2/shot.png?expires=1&amp;signature=bbb">`
    expect(shown(page, withPictures(page, [upload('shot.png', `${STORE}/9/shot.png?signature=bbb`), upload('shot.png', `${STORE}/8/shot.png?signature=aaa`)]))).toEqual({ text: 'See\n[image: shot.png][image: shot (2).png]', files: [['shot (2).png', true], ['shot.png', true]] })
  })
  test('without a signature its name says which one it is, when only one has it', () => {
    const page = `<p>See</p><img src="${CDN}/1/m%C3%A4rz.png">`
    expect(shown(page, withPictures(page, [upload('märz.png', `${STORE}/9/x`)])).files).toEqual([['märz.png', true]])
    // nobody can say which one, so it is a picture of its own
    expect(shown(page, withPictures(page, [upload('märz.png', `${STORE}/9/x`), upload('märz.png', `${STORE}/8/x`)])).files).toEqual([['märz.png', false], ['märz.png', false], ['märz (2).png', true]])
  })
  test('one that stands only in the text is a file too, and one on a foreign server is none', () => {
    const page = `<img src="${CDN}/1/shot.png?signature=a"><img src="https://notintercomcdn.com/1.png"><img src="http://downloads.intercomcdn.com/2.png"><img src="https://downloads.intercomcdn.com.evil.test/3.png"><img src="https://downloads.intercomcdn.com@evil.test/4.png">`
    expect(ofIntercom(page, null).files).toEqual([{ name: 'shot.png', type: ANY_PICTURE, size: null, link: `${CDN}/1/shot.png?signature=a`, isInline: true }])
  })
  test('a file without an address or without a name', () => {
    expect(ofIntercom(null, [upload('a.png', ''), { ...upload('', `${STORE}/9/b%20c.png?x=1`), name: null }, { ...upload('', `${STORE}/9/%zz.png`), name: null }]).files.map(({ name }) => name)).toEqual(['b c.png', '%zz.png'])
  })
  test.each([
    ['https://intercom-attachments-1.com/a/b.png', 'files-1'], ['https://acme.intercom-attachments-9.com/b.png', 'files-9'], ['https://x.intercom-attachments.eu/b.png', 'files-eu'], ['https://x.intercom-attachments.com/b.png', 'files'],
    ['https://downloads.intercomcdn.eu/b.png', 'cdn-eu'], ['https://downloads.intercomcdn.com/b.png', 'cdn'],
    // the description knows no such place, so the Runtime refuses it with a reason
    ['https://evil-intercom-attachments-1.com/b.png', 'cdn'], ['https://elsewhere.test/b.png', 'cdn'],
  ])('%s lies at "%s"', async (link, at) => {
    expect(await loading(fromIntercom, link, [{ file: BYTES }])).toEqual({ came: BYTES, asked: [{ at, path: '/', link }] })
  })
})

describe('a place that only says where the file lies', () => {
  const [first, second] = ['https://attachment.freshdesk.com/inline/attachment?token=t', 'https://s3.eu-central-1.amazonaws.com/acme/a.png?X-Amz-Signature=s']
  test('is followed once', async () => {
    expect(await loading(fromFreshdesk, first, [{ status: 302, location: second }, { file: BYTES }])).toEqual({ came: BYTES, asked: [{ at: 'files', path: '/', link: first }, { at: 'cloud', path: '/', link: second }] })
  })
  test('and not again and again', async () => {
    const { came, asked } = await loading(fromFreshdesk, first, [{ status: 302, location: first }, { status: 302, location: first }])
    expect([came, asked.length]).toEqual([null, 2])
  })
  test('a file that is gone is none', async () => {
    for (const status of [403, 404, 410]) expect((await loading(fromFreshdesk, first, [{ status }])).came).toBeNull()
    expect((await loading(fromFreshdesk, first, [{ status: 302, location: second }, { status: 404 }])).came).toBeNull()
  })
})

test('Freshdesk: each pasted picture is one of its own, and the same one twice is one', () => {
  const at = (token: string) => `<img src="https://attachment.freshdesk.com/inline/attachment?token=${token}">`
  const page = `<p>A</p>${at('1')}<p>B</p>${at('2')}<p>C</p>${at('1')}<img src="https://attachment.freshdesk.com.evil.test/inline/attachment?token=3">`
  expect(shown(page, inFreshdesk(page, [{ id: 1, name: 'picture', content_type: 'text/plain', size: 1, attachment_url: 'https://cdn.freshdesk.com/picture' }]))).toEqual({
    text: 'A\n[image: picture (2)]\nB\n[image: picture (3)]\nC\n[image: picture (2)]', files: [['picture', false], ['picture (2)', true], ['picture (3)', true]],
  })
})

describe('HubSpot', () => {
  const [URL_1, page] = ['https://148662.fs1.hubspotusercontent-eu1.net/hubfs/148662/a.png', '<p>See</p><img src="https://148662.fs1.hubspotusercontent-eu1.net/hubfs/148662/a.png?width=600">']
  test('a contact card is no file, and a file without a name has the one of its address, or its number', () => {
    const given = ofHubSpot(page, [{ type: 'MESSAGE_HEADER' }, { type: 'FILE', fileId: '7', name: null, url: URL_1 }, { type: 'FILE', fileId: '8', name: '' }, { type: 'FILE', fileId: '../9', name: 'x' }, { type: 'FILE', fileId: null, name: 'y' }])
    expect(shown(page, picturesOf(given))).toEqual({ text: 'See\n[image: a.png]', files: [['a.png', true], ['file 8', false]] })
  })
  test('the address with the right to the file comes first, from the place of its region', async () => {
    const link = URL_1.replace('eu1', 'na3')
    expect((await loading(fromHubSpot, '7', [{ value: { url: link } as never }, { file: BYTES }])).asked).toEqual([{ at: 'api', path: '/files/2026-09/files/{file}/signed-url' }, { at: 'files-na3', path: '/', link }])
    expect((await loading(fromHubSpot, '7', [{ status: 404 }])).came).toEqual({ why: expect.stringContaining('files.ui_hidden.read') })
    await expect(loading(fromHubSpot, '7', [{ value: {} as never }])).rejects.toThrow(TypeError)
  })
})

test('addresses that somebody has made to take long are read in time', () => {
  const begin = performance.now()
  const long = 'a'.repeat(200_000)
  for (const src of [`https://${long}.intercomcdn.com/x`, `https://x.intercomcdn.com/${'%41/'.repeat(50_000)}`, `https://x.intercomcdn.com/?${'&signature='.repeat(50_000)}`, `https://${'a-'.repeat(50_000)}.freshdesk.com/inline/attachment?token=1`]) {
    const page = `<img src="${src}">`
    shown(page, withPictures(page, []))
    shown(page, inFreshdesk(page, []))
  }
  expect(performance.now() - begin).toBeLessThan(5_000)
})
