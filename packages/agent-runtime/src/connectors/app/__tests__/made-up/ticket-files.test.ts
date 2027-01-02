/** The pictures that customers paste into their messages, and the files that they send, in every system for customers, against its made-up copy. */
import { describe, expect, test } from 'bun:test'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { cameOf, pasted, pngOf } from './pasted.ts'
import { MINUTE, madeUpWorld } from './world.ts'

interface System {
  app: 'zendesk' | 'freshdesk' | 'intercom' | 'hubspot'
  fields?: Record<string, string>
  /** The name of the place where the messages are, in our words. */
  place: 'ticket' | 'conversation'
  /** Where the files lie. It hears nothing of our sign-in. */
  stores: RegExp
  /** What stands in the message that began it, where the conversation has only what came after it. */
  first?: (place: string) => [action: string, input: JsonObject]
  /** The name of a pasted picture, where the system does not give it on. */
  nameless?: true
}
const SYSTEMS: readonly System[] = [
  { app: 'zendesk', fields: { site: 'acme' }, place: 'ticket', stores: /\.zdusercontent\.com$/ },
  { app: 'freshdesk', fields: { site: 'acme' }, place: 'ticket', stores: /^(?:attachment|acme\.attachments-euc9)\.freshdesk\.com$/, first: (ticket) => ['read-ticket', { ticket }], nameless: true },
  { app: 'intercom', fields: { region: 'api' }, place: 'conversation', stores: /^(?:downloads\.intercomcdn|acme\.intercom-attachments-7)\.com$/, first: (conversation) => ['read-conversation', { conversation }] },
  { app: 'hubspot', place: 'ticket', stores: /\.hubspotusercontent-eu1\.net$/ },
]

interface Came { message: string; name: string; type: string | null; size: number | null; isInText: boolean; at: string | null; file?: string }

describe.each(SYSTEMS.map((one): [string, System] => [one.app, one]))('%s', (_, { app, fields, place, stores, first, nameless }) => {
  const world = madeUpWorld({ app, service: app, secretOf: (person) => deskToken(app, person), person: 'mia', ...(fields && { fields }) })
  /** Every address that was asked for, and whether our sign-in went there. */
  const watched = (): Array<{ host: string; isSignedIn: boolean }> => {
    const asked: Array<{ host: string; isSignedIn: boolean }> = []
    // the made-up copy has the host of the vendor as the first part of its path
    world.onTheWay(([, { pathname }, { headers }], send) => {
      asked.push({ host: pathname.split('/')[1]!, isSignedIn: new Headers(headers).has('authorization') })
      return send()
    })
    return asked
  }
  const write = async (mail: JsonObject): Promise<string> => String(Object.values((await world.apps.do(app, 'write', { customer: 'kim', subject: 'I cannot pay', ...mail })) as JsonObject)[0])
  const again = (at: string, mail: JsonObject) => world.apps.do(app, 'write', { customer: 'kim', [place]: at, ...mail })
  const readFiles = async (at: string, more: JsonObject = {}) => {
    const { output, notes, files } = (await world.answered('read-files', { [place]: at, ...more })) as unknown as { output: { files: Came[] }; notes: string[]; files?: Array<{ name: string; mediaType: string; bytes: Uint8Array }> }
    return { files: output.files, notes, came: cameOf(output.files), kept: (files ?? []).map(({ name, mediaType, bytes }) => `${name} ${mediaType} ${bytes.length}`) }
  }
  const textsOf = async (at: string): Promise<string[]> => {
    const all: any = await world.read('read-conversation', { [place]: at })
    return [...(first ? [((await world.read(...first(at))) as any).text] : []), ...(Array.isArray(all) ? all : all.messages).map(({ text }: any) => text)]
  }
  /** What the text calls a picture with this name. */
  const called = (name: string, which = 1): string => `${nameless ? 'picture' : name.replace(/\.\w+$/, '')}${which === 1 ? '' : ` (${which})`}${nameless ? '' : /\.\w+$/.exec(name)![0]}`
  const IMG = (cid: string, more = '') => `<img src="cid:${cid}" alt=""${more}>`
  const page = (...pictures: string[]) => `<p>This comes up when I pay:</p><p>${pictures.join('</p><p>')}</p><p>What now?</p>`
  const order = { name: 'order.pdf', base64: Buffer.from('%PDF-1.7 order').toString('base64') }

  test('the text says where a pasted picture stands, and it comes along with the files', async () => {
    const at = await write({ html: page(IMG('shot', ' width="600" height="400"')), files: [pasted('shot'), order] })
    expect(await textsOf(at)).toEqual([`This comes up when I pay:\n[image: ${called('image.png')}]\nWhat now?`])
    const asked = watched()
    const { files, notes, kept } = await readFiles(at)
    expect(files.map(({ name, type, size, isInText }) => [name, type, size, isInText])).toEqual([['order.pdf', 'application/pdf', 14, false], [called('image.png'), 'image/png', 64, true]])
    expect(files.every(({ at: when, file }) => Date.parse(when!) === world.time.getTime() && file !== undefined)).toBe(true)
    expect([kept, notes]).toEqual([['order.pdf application/pdf 14', `${nameless ? 'picture.png' : 'image.png'} image/png 64`], []])
    // whoever keeps the files is told nothing of our sign-in
    const places = asked.filter(({ host }) => stores.test(host))
    expect(places.length).toBeGreaterThanOrEqual(2)
    expect(places.filter(({ isSignedIn }) => isSignedIn)).toEqual([])
  })

  test('two pictures with one name have two names, in the text and among the files', async () => {
    const at = await write({ html: page(IMG('b'), IMG('a')), files: [pasted('a', 'image.png', pngOf(500, 300, 70)), pasted('b', 'image.png', pngOf(600, 400, 80))] })
    expect(await textsOf(at)).toEqual([`This comes up when I pay:\n[image: ${called('image.png')}]\n[image: ${called('image.png', 2)}]\nWhat now?`])
    // the first one in the text is the one with 80 bytes
    expect((await readFiles(at)).files.map(({ name, size }) => [name, size])).toEqual([[called('image.png'), 80], [called('image.png', 2), 70]])
  })

  test('a file beside the mail keeps its name before a pasted picture that has the same', async () => {
    const at = await write({ html: page(IMG('shot')), files: [pasted('shot'), { name: 'image.png', base64: pngOf(600, 400, 90) }] })
    const inText = nameless ? 'picture' : 'image (2).png'
    expect(await textsOf(at)).toEqual([`This comes up when I pay:\n[image: ${inText}]\nWhat now?`])
    expect((await readFiles(at)).files.map(({ name, size, isInText }) => [name, size, isInText])).toEqual([['image.png', 90, false], [inText, 64, true]])
  })

  test('a photo keeps its type, also where the system says none', async () => {
    const photo = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108019002580301220002110103110', 'hex'), Buffer.alloc(40)])
    const at = await write({ html: page(IMG('shot', ' width="600" height="400"')), files: [{ name: 'photo.jpg', base64: photo.toString('base64'), cid: 'shot' }] })
    const { files, kept } = await readFiles(at)
    expect(files.map(({ type }) => type)).toEqual(['image/jpeg'])
    expect(kept).toEqual([`${nameless ? 'picture' : 'photo'}.jpg image/jpeg ${photo.length}`])
  })

  test('the logo below a mail stays away, and comes when somebody names it', async () => {
    const at = await write({ html: page(IMG('shot', ' width="600" height="400"'), IMG('logo')), files: [pasted('shot'), pasted('logo', 'logo.png', pngOf(120, 40))] })
    const { came, notes } = await readFiles(at)
    const [text] = await textsOf(at)
    // some systems say how large a picture is, and then the text does not name the logo either
    if (text!.includes(called(nameless ? 'image.png' : 'logo.png', nameless ? 2 : 1))) {
      const name = called(nameless ? 'image.png' : 'logo.png', nameless ? 2 : 1)
      expect([came, notes]).toEqual([[called('image.png'), `${name}, only named`], ['One picture is as small as a logo and did not come along. Name it in "onlyFiles" to get it.']])
      expect((await readFiles(at, { onlyFiles: [name] })).came).toEqual([`${called('image.png')}, only named`, name])
    } else expect([came, notes]).toEqual([[called('image.png')], []])
  })

  test('a page that says how small a picture is names it nowhere, and nobody asks for it', async () => {
    const at = await write({ html: page(IMG('logo', ' width="100" height="30"')), files: [pasted('logo', 'logo.png')] })
    const asked = watched()
    expect([await textsOf(at), (await readFiles(at)).came]).toEqual([['This comes up when I pay:\nWhat now?'], []])
    expect(asked.filter(({ host }) => stores.test(host))).toEqual([])
  })

  test('a picture on a foreign server is not asked for, because that tells its owner who reads', async () => {
    const at = await write({ html: page('<img src="https://open.tracker.test/seen.png?who=42" width="600" height="400">') })
    const asked = watched()
    expect([await textsOf(at), (await readFiles(at)).came]).toEqual([['This comes up when I pay:\nWhat now?'], []])
    expect(asked.map(({ host }) => host).filter((host) => host.includes('tracker'))).toEqual([])
  })

  test('the newest message comes first, and one message alone when somebody names it', async () => {
    const at = await write({ text: 'Here is my order.', files: [order] })
    world.later(MINUTE)
    await again(at, { html: page(IMG('shot')), files: [pasted('shot')] })
    world.later(MINUTE)
    await again(at, { text: 'And the bill.', files: [{ name: 'bill.txt', text: '49.90' }] })
    const { files } = await readFiles(at)
    expect(files.map(({ name }) => name)).toEqual(['bill.txt', called('image.png'), 'order.pdf'])
    expect(files.map(({ at: when }) => (world.time.getTime() - Date.parse(when!)) / MINUTE)).toEqual([0, 1, 2])
    expect((await readFiles(at, { message: files[1]!.message })).came).toEqual([called('image.png')])
    expect((await readFiles(at, { message: 'first' })).came).toEqual(['order.pdf'])
    await world.notRead('read-files', { [place]: at, message: '99999999' }, 'There is no message "99999999" here.')
  })

  test('only their names, or only some of them', async () => {
    const at = await write({ html: page(IMG('shot')), files: [pasted('shot'), order, { name: 'bill.txt', text: '49.90' }] })
    const asked = watched()
    const { files, came } = await readFiles(at, { withFiles: false })
    expect(came).toEqual(['order.pdf, only named', 'bill.txt, only named', `${called('image.png')}, only named`])
    expect(files.every(({ type }) => type !== 'image/*')).toBe(true)
    expect(asked.filter(({ host }) => stores.test(host))).toEqual([])
    expect((await readFiles(at, { onlyFiles: [' BILL.txt '] })).came).toEqual(['order.pdf, only named', 'bill.txt', `${called('image.png')}, only named`])
    await world.notRead('read-files', { [place]: at, onlyFiles: ['bill.pdf'] }, `There is no file "bill.pdf" here. There are "order.pdf", "bill.txt", "${called('image.png')}".`)
  })

  test('without a file nothing comes, and a name is refused', async () => {
    const at = await write({ text: 'Nothing at it.' })
    expect(await readFiles(at)).toMatchObject({ files: [], notes: [] })
    await world.notRead('read-files', { [place]: at, onlyFiles: ['a.png'] }, 'There is no file "a.png" here. There is none at all.')
  })

  test('one that somebody has deleted over there is named, with the reason', async () => {
    const at = await write({ text: 'Here they are.', files: [order, { name: 'bill.txt', text: '49.90' }] })
    await world.apps.do(app, 'delete_file', { name: 'order.pdf' })
    const { came, notes } = await readFiles(at)
    expect(came).toEqual(['order.pdf, only named', 'bill.txt'])
    expect(notes).toEqual([expect.stringMatching(/^"order\.pdf" was not loaded: (?:it is not there any more|somebody has deleted it in Zendesk|HubSpot says that it is not there\. Somebody has deleted it, or .*)\.$/)])
  })

  test('of many, the newest twenty come', async () => {
    const at = await write({ text: 'The first ones.', files: Array.from({ length: 15 }, (_, index) => ({ name: `old-${index}.txt`, text: 'x' })) })
    world.later(MINUTE)
    await again(at, { text: 'And more.', files: Array.from({ length: 10 }, (_, index) => ({ name: `new-${index}.txt`, text: 'x' })) })
    const { came, notes } = await readFiles(at)
    expect([came.length, came.slice(0, 10).every((name) => /^new-\d\.txt$/.test(name)), came.filter((name) => name.endsWith(', only named')).length]).toEqual([25, true, 5])
    expect(notes).toEqual(['20 files came, and 5 more are there. Name them in "onlyFiles", or say in "message" whose files you mean.'])
  })

  test('a large file goes into the case part by part, and comes whole', async () => {
    const at = await write({ text: 'The film.', files: [{ name: 'film.mp4', base64: Buffer.alloc(3_000_000, 7).toString('base64'), type: 'video/mp4' }] })
    const taken: number[] = []
    const takeFile = async (about: JsonObject, parts: AsyncIterable<Uint8Array>) => {
      let size = 0
      for await (const part of parts) size += part.length
      taken.push(size)
      return { ...about, taken: 'f-1' }
    }
    const { files } = (await world.read('read-files', { [place]: at }, { takeFile: takeFile as never })) as { files: Came[] }
    expect([files.map(({ name, size }) => [name, size]), taken]).toEqual([[['film.mp4', 3_000_000]], [3_000_000]])
  })

  test('more than an area takes does not stop the others', async () => {
    const at = await write({ text: 'Two.', files: [{ name: 'film.mp4', base64: Buffer.alloc(2_000_000, 7).toString('base64'), type: 'video/mp4' }, { name: 'bill.txt', text: '49.90' }] })
    const { output, notes } = (await world.answered('read-files', { [place]: at }, { mostOfAFile: 1_000_000 })) as unknown as { output: { files: Came[] }; notes: string[] }
    expect(cameOf(output.files)).toEqual(['film.mp4, only named', 'bill.txt'])
    expect(notes).toEqual([expect.stringMatching(/^"film\.mp4" was not loaded\. The file of the system "mine" has more than /)])
  })

  test('a store that has trouble for a moment is asked again, and one that stays away ends the reading', async () => {
    const at = await write({ text: 'Two.', files: [order, { name: 'bill.txt', text: '49.90' }] })
    let [times, most] = [0, 1]
    world.onTheWay(async ([, { pathname }], send) => (stores.test(pathname.split('/')[1]!) && ++times <= most ? new Response('<Error><Code>SlowDown</Code></Error>', { status: 503, headers: { 'content-type': 'application/xml' } }) : send()))
    expect((await readFiles(at)).came).toEqual(['order.pdf', 'bill.txt'])
    ;[times, most] = [0, 1000]
    expect(await world.connector.read(world.call('read-files', { [place]: at }))).toMatchObject({ kind: 'not_known', code: 'system_away' })
    expect(times).toBe(3)
  })

  test('the logo of every mail is looked at only so often', async () => {
    const at = await write({ html: page(IMG('logo')), files: [pasted('logo', 'logo.png', pngOf(120, 40))] })
    for (let times = 0; times < 24; times++) await again(at, { html: page(IMG('logo')), files: [pasted('logo', 'logo.png', pngOf(120, 40))] })
    const asked = watched()
    const { came, notes } = await readFiles(at)
    expect(came.every((name) => name.endsWith(', only named'))).toBe(true)
    expect(asked.filter(({ host }) => stores.test(host)).length).toBeLessThanOrEqual(40)
    if (came.length > 0) expect([came.length, notes]).toEqual([25, ['20 pictures are as small as a logo and did not come along. Name them in "onlyFiles" to get them.', '0 files came, and 5 more are there. Name them in "onlyFiles", or say in "message" whose files you mean.']])
  })
})

describe('a start, and the ticket itself', () => {
  const starts = [['zendesk', { site: 'acme' }, 'ticket', 'ticket-made'], ['freshdesk', { site: 'acme' }, 'ticket', 'ticket-made'], ['intercom', { region: 'api' }, 'conversation', 'conversation-made']] as const
  describe.each(starts)('%s', (app, fields, place, start) => {
    const world = madeUpWorld({ app, service: app, secretOf: (person) => deskToken(app, person), person: app === 'zendesk' ? 'olivia' : 'mia', fields })
    test('say where the picture stands', async () => {
      const at = String(Object.values((await world.apps.do(app, 'write', { customer: 'kim', subject: 'I cannot pay', html: '<p>This comes up when I pay:</p><p><img src="cid:shot" width="600" height="400"></p>', files: [pasted('shot')] })) as JsonObject)[0])
      const text = `This comes up when I pay:\n[image: ${app === 'freshdesk' ? 'picture' : 'image.png'}]`
      expect(await world.read(`read-${place}`, { [place]: at })).toMatchObject({ text })
      world.later(2 * MINUTE)
      const came = (await world.happened(start, {}, 5)) as unknown as { entries: Array<{ output: JsonObject }> }
      expect(came.entries.map(({ output }) => [output[place], output.text])).toEqual([[at, text]])
    })
  })
})

const worldOf = (app: System['app'], fields?: Record<string, string>) => madeUpWorld({ app, service: app, secretOf: (person) => deskToken(app, person), person: 'mia', ...(fields && { fields }) })

describe('zendesk', () => {
  const world = worldOf('zendesk', { site: 'acme' })

  test('a file with a virus is named, and is never loaded', async () => {
    const { ticket } = (await world.apps.do('zendesk', 'write', { customer: 'kim', text: 'Look at this.', files: [{ name: 'eicar.zip', text: 'x' }, { name: 'bill.txt', text: '49.90' }] })) as { ticket: number }
    const { output, notes } = (await world.answered('read-files', { ticket: String(ticket), onlyFiles: ['eicar.zip'] })) as unknown as { output: { files: Came[] }; notes: string[] }
    expect([cameOf(output.files), notes]).toEqual([['eicar.zip, only named', 'bill.txt, only named'], [expect.stringMatching(/^"eicar\.zip" was not loaded: /)]])
  })
})

describe('intercom', () => {
  const world = worldOf('intercom', { region: 'api' })

  test('a message that is only a file is a message too', async () => {
    const { conversation } = (await world.apps.do('intercom', 'write', { customer: 'kim', text: 'It does not work.' })) as { conversation: string }
    await world.apps.do('intercom', 'write', { customer: 'kim', conversation, html: '', files: [{ name: 'shot.png', base64: pngOf(600, 400) }] })
    const { messages } = (await world.read('read-conversation', { conversation })) as { messages: Array<{ text: string; files?: Array<{ name: string }> }> }
    expect(messages.map(({ text, files }) => [text, (files ?? []).map(({ name }) => name)])).toEqual([['', ['shot.png']]])
    expect(cameOf(((await world.read('read-files', { conversation })) as { files: Came[] }).files)).toEqual(['shot.png'])
  })

  test('the photos in the form of a ticket, and the files of its messages', async () => {
    const photo = { name: 'machine.png', base64: pngOf(600, 400) }
    const { ticket } = (await world.apps.do('intercom', 'fill_in', { customer: 'kim', title: 'It smokes', files: [photo, { name: 'bill.txt', text: '49.90' }] })) as { ticket: string }
    world.later(MINUTE)
    await world.apps.do('intercom', 'write', { customer: 'kim', ticket, html: '<p>Here:</p><img src="cid:shot" width="600" height="400">', files: [pasted('shot')] })
    const read = async (more: JsonObject = {}) => ((await world.read('read-ticket-files', { ticket, ...more })) as { files: Came[] }).files
    expect((await read()).map(({ message, name, isInText }) => [message === 'first', name, isInText])).toEqual([[false, 'image.png', true], [true, 'machine.png', false], [true, 'bill.txt', false]])
    expect(cameOf(await read({ message: 'first' }))).toEqual(['machine.png', 'bill.txt'])
    const { messages } = (await world.read('read-ticket', { ticket, type: '41' })) as { messages: Array<{ text: string }> }
    expect(messages.map(({ text }) => text)).toEqual(['Here:\n[image: image.png]'])
  })

  test('a store that is named without anything before it', async () => {
    const { conversation } = (await world.apps.do('intercom', 'write', { customer: 'kim', text: 'Here.', files: [{ name: 'bill.txt', text: '49.90' }] })) as { conversation: string }
    world.onTheWay(async ([, { pathname }], send) => {
      if (pathname.startsWith('/intercom-attachments-1.com/')) return new Response('49.90', { headers: { 'content-type': 'text/plain' } })
      const answer = await send()
      return pathname.includes('/conversations/') ? new Response((await answer.text()).replaceAll('acme.intercom-attachments-7.com', 'intercom-attachments-1.com'), { headers: { 'content-type': 'application/json' } }) : answer
    })
    expect(cameOf(((await world.read('read-files', { conversation })) as { files: Came[] }).files)).toEqual(['bill.txt'])
  })
})

describe('hubspot', () => {
  const world = worldOf('hubspot')

  test('without the right to the files the texts come, and the files say which right is missing', async () => {
    const { ticket } = (await world.apps.do('hubspot', 'write', { customer: 'kim', text: 'Here.', files: [{ name: 'bill.txt', text: '49.90' }] })) as { ticket: string }
    world.onTheWay(async ([, { pathname }], send) => (pathname.includes('/signed-url') ? Response.json({ status: 'error', category: 'MISSING_SCOPES', message: 'This app hasn\'t been granted all required scopes to make this call.' }, { status: 403 }) : send()))
    expect(((await world.read('read-conversation', { ticket })) as Array<{ files: unknown }>).map(({ files }) => files)).toEqual([[{ name: 'bill.txt' }]])
    expect(await world.connector.read(world.call('read-files', { ticket }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })

  test.each([400, 403])('a sensitive file is named with the reason, and the others come (HTTP %i)', async (status) => {
    const { ticket } = (await world.apps.do('hubspot', 'write', { customer: 'kim', text: 'Here.', files: [{ name: 'pass.txt', text: 'x' }, { name: 'bill.txt', text: '49.90' }] })) as { ticket: string }
    let times = 0
    world.onTheWay(async ([, { pathname }], send) => (pathname.includes('/signed-url') && ++times === 1 ? Response.json({ status: 'error', category: 'VALIDATION_ERROR', message: 'Cannot access sensitive file.' }, { status }) : send()))
    const { output, notes } = (await world.answered('read-files', { ticket })) as unknown as { output: { files: Came[] }; notes: string[] }
    expect([cameOf(output.files), notes]).toEqual([['pass.txt, only named', 'bill.txt'], ['"pass.txt" was not loaded: HubSpot keeps it as a sensitive file, and gives none of those to a program.']])
  })
})
