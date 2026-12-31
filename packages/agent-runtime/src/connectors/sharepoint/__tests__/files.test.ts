/** Files in a folder of SharePoint (FIL-5, #2026), against the made-up Microsoft 365: digests on both sides, names, rights, and what is lost on the way. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolCall, ToolConnector } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { BYTES, bytesOf, done, given, ID, memory, named, sent, sha256 } from '../../file-places/__tests__/things.ts'
import { sharePointSettingsProblem } from '../settings.ts'
import { CONTRACTS, FilesWorld } from './files-world.ts'

const MB = 1024 * 1024
let world: FilesWorld
let library: ToolConnector
beforeAll(async () => void (world = await FilesWorld.open()))
beforeEach(async () => {
  await world.fresh()
  library = world.connector()
})
afterAll(() => world.apps.stop())

const text = { type: 'string' }
const file = (more: JsonObject = {}): JsonObject => ({ type: 'string', format: 'file', ...more })
const list = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'array', items: { type: 'object', properties, required } })
const callOf = (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'finance', connection: 'contracts', operation, input, outputSchema: null, forPerson: 'mia', attemptId: null, key: null, expectVersion: null, timeoutMs: 30_000, ...more,
})
const put = (more: JsonObject = {}, call: Partial<ToolCall> = {}, input: JsonObject = {}) =>
  callOf({ put: '${input.letter}', into: 'Claims/2026', key_sent_as: 'none', ...more }, { letter: ID, ...input }, { ...given(), memory: memory(), attemptId: 'a-1', ...call })
const paths = () => world.kept().map(({ path }) => path)
const files = () => world.kept().filter(({ sha256: digest }) => digest !== undefined).map(({ path, size, version }) => [path, size, version])

describe('a file in a folder of a library', () => {
  test('goes there with its own bytes, is listed, and comes back with the same digest', async () => {
    expect(library.opens!(put(), 'write')).toEqual([ID])
    const { output, placed, notes } = done(await library.write(put()))
    const kept = world.kept().find(({ path }) => path === 'Claims/2026/Bild 1 – ü.png')!
    expect([kept.sha256, kept.by, notes]).toEqual([sha256(BYTES), 'mia', []])
    const address = `${CONTRACTS}/Claims/2026/Bild%201%20%E2%80%93%20%C3%BC.png`
    expect(output).toEqual({ id: kept.id, name: 'Bild 1 – ü.png', type: 'image/png', version: '1.0', size: BYTES.length, folder: 'Claims/2026', address, changed_at: expect.stringMatching(/Z$/), sha256: sha256(BYTES), is_new: true })
    expect(placed).toEqual({ file: ID, folder: 'Claims/2026', name: 'Bild 1 – ü.png', there: kept.id, address, isNew: true })

    const known = done(await library.read(callOf({ files_in: 'claims/2026', limit: 10 }, {}, { outputSchema: list({ id: text, name: text, folder: text }) })))
    expect([known.output, known.files] as unknown).toEqual([[{ id: kept.id, name: 'Bild 1 – ü.png', folder: 'claims/2026' }], undefined])
    const whole = done(await library.read(callOf({ files_in: 'Claims/2026', named: '*.PNG', limit: 10 }, {}, { outputSchema: list({ file: file(), sha256: text }, ['file']) })))
    expect(whole.output as unknown).toEqual([{ file: 'came-along:0', sha256: sha256(BYTES) }])
    for (const asked of [kept.id, 'Claims/2026/bild 1 – Ü.png', '/Claims/2026/Bild 1 – ü.png']) {
      const back = done(await library.read(callOf({ fetch: '${input.id}' }, { id: asked }, { outputSchema: file() })))
      expect([back.output as unknown, back.files![0]!.name, sha256(await bytesOfCame(back.files![0]!))]).toEqual(['came-along:0', 'Bild 1 – ü.png', sha256(BYTES)])
    }
    expect(done(await library.read(callOf({ fetch: '${input.id}' }, { id: kept.id }, { outputSchema: { type: 'object', properties: { file: file(), folder: text, sha256: text }, required: ['file'] } }))).output).toEqual({ file: 'came-along:0', folder: 'Claims/2026', sha256: sha256(BYTES) })
  })

  test.each([1, 327_680, 5 * MB - 1, 5 * MB, 5 * MB + 1, 12 * MB])('of %d bytes arrives whole, in parts that Microsoft takes', async (size) => {
    const bytes = bytesOf(size, 3)
    done(await library.write(put({ name: 'large.bin' }, given(sent(bytes, {}, 700_001)))))
    expect(world.kept().at(-1)).toMatchObject({ path: 'Claims/2026/large.bin', size, sha256: sha256(bytes) })
    expect(world.asked.filter((asked) => asked.startsWith('PUT'))).toHaveLength(Math.ceil(size / (5 * MB)))
  }, 20_000)

  test('is found only below the folder of the settings, and with the rights of the person', async () => {
    const outside = await world.put('Salaries/secret.txt', 'x')
    const inside = await world.put('Claims/2026/a.txt', 'a')
    world.settle({ folder: `${CONTRACTS}/Claims` })
    const fetched = async (id: string, person = 'mia') => library.read(callOf({ fetch: '${input.id}' }, { id }, { forPerson: person, outputSchema: file() }))
    expect(await fetched(outside.id)).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await library.write(callOf({ remove_file: '${input.id}', key_sent_as: 'none' }, { id: outside.id }))).toMatchObject({ kind: 'done', notes: ['The file was not there any more.'] })
    for (const id of ['../Salaries/secret.txt', '2026/../../Salaries/secret.txt', '..']) expect(await fetched(id)).toMatchObject({ kind: 'refused' })
    expect((await fetched(inside.id)).kind).toBe('done')
    expect((await fetched('2026/a.txt', 'victor')).kind).toBe('done')
    expect(await fetched('2026/a.txt', 'nora')).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await library.write({ ...put({ into: '2026' }), forPerson: 'victor' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(paths()).toEqual(['Claims', 'Claims/2026', 'Claims/2026/a.txt', 'Salaries', 'Salaries/secret.txt'])
    // the name of a folder is there, and it is no file
    expect(await fetched('2026')).toMatchObject({ kind: 'refused', code: 'not_found' })
  })

  test('a folder that nobody has made is empty, and one that the settings name wrongly is said', async () => {
    const look = () => library.read(callOf({ files_in: 'Claims', limit: 5 }))
    expect(done(await look()).output as unknown).toEqual([])
    world.settle({ folder: `${CONTRACTS}/Gone` })
    expect(await look()).toMatchObject({ kind: 'refused', code: 'not_found', message: expect.stringContaining('The folder that the settings of the connection name') })
    world.settle({ folder: 'https://fabrikam.sharepoint.com/sites/finance/Nothing' })
    expect(await look()).toMatchObject({ kind: 'refused', code: 'no_folder' })
    // the library of a site in which this person is not
    world.settle({ folder: 'https://fabrikam.sharepoint.com/sites/hr/Shared%20Documents' })
    expect(await look()).toMatchObject({ kind: 'refused', code: 'no_folder' })
    expect(await library.read(callOf({ files_in: '/', limit: 5 }, {}, { forPerson: 'nora' }))).toMatchObject({ kind: 'done', output: [] })
  })

  test('a list of many pages is read to its end, the newest first', async () => {
    let time = Date.now()
    const slow = await FilesWorld.open(() => new Date(time))
    try {
      for (let n = 1; n <= 7; n++) {
        await slow.put(`Many/${n}.txt`, String(n))
        time += 1000
      }
      await slow.apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Many/Below/8.txt', text: '8' })
      await slow.apps.fault({ service: 'microsoft', fault: 'small_pages', size: 2, times: 50 })
      const { output, more } = done(await slow.connector().read(callOf({ files_in: 'Many', limit: 3 }, {}, { outputSchema: list({ name: text }) })))
      expect([output as unknown, more]).toEqual([[{ name: '7.txt' }, { name: '6.txt' }, { name: '5.txt' }], true])
    } finally {
      await slow.apps.stop()
    }
  })
})

describe('a name that is there already', () => {
  const with_ = (length: number) => given(sent(BYTES.slice(0, length)))

  test('refuse stops, rename gives a number, replace makes a new version, and the same file is not sent twice', async () => {
    done(await library.write(put({ name: 'Letter.txt' }, with_(100))))
    expect(await named(library.write(put({ name: 'LETTER.txt' }, with_(100))))).toEqual(['Letter.txt', false, ['This file was there already, with the same name and the same bytes. It was not sent again.']])
    expect(await library.write(put({ name: 'letter.txt' }, with_(200)))).toEqual({ kind: 'refused', code: 'exists', message: 'Another file with the name "letter.txt" is in the folder "Claims/2026" of the system "contracts" already. Nothing was put there.' })
    expect(files()).toEqual([['Claims/2026/Letter.txt', 100, 1]])
    expect(await named(library.write(put({ name: 'Letter.txt', when_there: 'rename' }, with_(200))))).toEqual(['Letter (2).txt', true, ['A file with the name "Letter.txt" was there, so this one is called "Letter (2).txt".']])
    expect(await named(library.write(put({ name: 'Letter.txt', when_there: 'rename' }, with_(200))))).toEqual(['Letter (2).txt', false, expect.anything()])
    const replaced = done(await library.write(put({ name: 'Letter.txt', when_there: 'replace' }, with_(300))))
    expect([(replaced.output as JsonObject)['name'], replaced.notes, replaced.placed?.isNew]).toEqual(['Letter.txt', [], false])
    expect(files()).toEqual([['Claims/2026/Letter (2).txt', 200, 1], ['Claims/2026/Letter.txt', 300, 2]])
    expect(await library.write(put({ when_there: 'both' }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
  })

  test('somebody is faster between the look and the last part: refuse still stops, rename takes the next name', async () => {
    let times = 0
    const faster = (name: string): void => {
      world.onTheWay = async ({ method, url }, send) => {
        if (method === 'PUT' && url.pathname.includes('uploadSession') && times++ === 0) await world.put(`Claims/2026/${name}`, 'of somebody else')
        return send()
      }
    }
    faster('Letter.txt')
    expect(await library.write(put({ name: 'Letter.txt' }))).toMatchObject({ kind: 'refused', code: 'exists' })
    times = 0
    faster('Letter (2).txt')
    expect((await named(library.write(put({ name: 'Letter.txt', when_there: 'rename' }))))[0]).toBe('Letter (3).txt')
    expect(files().map(([path, size]) => [path, size])).toEqual([['Claims/2026/Letter (2).txt', 16], ['Claims/2026/Letter (3).txt', BYTES.length], ['Claims/2026/Letter.txt', 16]])
  })

  test('a file that somebody changes after the look is looked at again before it is replaced', async () => {
    await world.put('Claims/2026/Letter.txt', 'old')
    let times = 0
    world.onTheWay = async ({ url }, send) => {
      if (url.pathname.endsWith('/createUploadSession') && times++ === 0) await world.put('Claims/2026/Letter.txt', 'changed by hand')
      return send()
    }
    expect((await named(library.write(put({ name: 'Letter.txt', when_there: 'replace' }))))[1]).toBe(true)
    expect([times, files()]).toEqual([2, [['Claims/2026/Letter.txt', BYTES.length, 3]]])
  })

  test('signs that SharePoint refuses become others, in names and in folders, and it is said', async () => {
    const [name, , notes] = await named(library.write(put({ name: '${input.title}', into: 'Claims/${input.supplier}' }, {}, { title: 'Offer: "A*B" <1|2>?.pdf', supplier: 'Miller: Sons?' })))
    expect([name, notes]).toEqual(['Offer_ _A_B_ _1_2__.pdf', ['The file has another name there: "Offer_ _A_B_ _1_2__.pdf". The system does not take the name as it is here.']])
    expect(done(await library.read(callOf({ files_in: 'Claims/${input.supplier}', limit: 5 }, { supplier: 'Miller: Sons?' }, { outputSchema: list({ name: text }) }))).output as unknown).toEqual([{ name }])
    for (const [title, there] of [['CON', '_CON'], ['~$open.docx', '_~$open.docx'], ['a_vti_b.txt', 'a_b.txt'], [' Report. ', 'Report'], ['100% #1 & more\'s.txt', '100% #1 & more\'s.txt'], [`${'ü'.repeat(300)}.pdf`, `${'ü'.repeat(251)}.pdf`]]) {
      expect((await named(library.write(put({ name: '${input.title}' }, {}, { title: title! }))))[0]).toBe(there)
    }
    expect(await library.write(put({ into: 'Claims/${input.supplier}' }, {}, { supplier: 'A/../../B' }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
})

describe('when it goes wrong', () => {
  const lostAnswer = (isIt: (method: string, path: string) => boolean, times = 1) => {
    let left = times
    world.onTheWay = async ({ method, url }, send) => {
      const answer = await send()
      if (!isIt(method, url.pathname) || left-- <= 0) return answer
      await answer.body?.cancel()
      throw Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' })
    }
  }

  test('the answer to the last part is lost: the look finds the file, and the next try does not send it again', async () => {
    lostAnswer((method) => method === 'PUT')
    const kept = memory()
    expect(await library.write(put({ when_there: 'replace' }, { memory: kept }))).toMatchObject({ kind: 'not_known', code: 'connection_lost' })
    expect(kept.written).toEqual([{ name: 'Bild 1 – ü.png', before: null }])
    const again = put({ when_there: 'replace' }, { memory: memory(kept.written[0]!) })
    expect(await library.findWrite!(again)).toMatchObject({ kind: 'found', times: 1, output: { name: 'Bild 1 – ü.png', is_new: true }, placed: { file: ID, folder: 'Claims/2026', isNew: true } })
    const before = world.asked.length
    expect(await named(library.write(again))).toEqual(['Bild 1 – ü.png', true, []])
    expect(world.asked.slice(before).filter((asked) => asked.startsWith('PUT') || asked.startsWith('POST'))).toEqual([])
    expect(files()).toEqual([['Claims/2026/Bild 1 – ü.png', BYTES.length, 1]])
  })

  test('the answer to a part in the middle, to the session and to a folder is lost: it goes on, and the file is there once', async () => {
    const bytes = bytesOf(12 * MB, 9)
    for (const isIt of [(method: string, path: string) => method === 'PUT' && path.includes('uploadSession'), (_: string, path: string) => path.endsWith('/createUploadSession'), (_: string, path: string) => path.endsWith('/children')]) {
      await world.fresh()
      lostAnswer(isIt)
      done(await library.write(put({ name: 'large.bin' }, given(sent(bytes, {}, MB)))))
      expect(world.kept().at(-1)).toMatchObject({ path: 'Claims/2026/large.bin', sha256: sha256(bytes), version: 1 })
      expect(paths()).toEqual(['Claims', 'Claims/2026', 'Claims/2026/large.bin'])
    }
  }, 20_000)

  test('an Office file that SharePoint has written into is known again after a lost answer, and only then', async () => {
    const offer = given(sent(BYTES, { name: 'Offer.docx' }))
    const writesInto = async () => void (await world.apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Claims/2026/Offer.docx', base64: Buffer.concat([BYTES, bytesOf(900)]).toString('base64'), by: 'mia' }))
    world.onTheWay = async ({ method }, send) => {
      const answer = await send()
      if (method !== 'PUT') return answer
      await answer.body?.cancel()
      await writesInto()
      throw Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' })
    }
    const kept = memory()
    expect(await library.write(put({}, { ...offer, memory: kept }))).toMatchObject({ kind: 'not_known' })
    world.onTheWay = (_, send) => send()
    expect(await library.findWrite!(put({}, { ...offer, memory: memory(kept.written[0]!) }))).toMatchObject({ kind: 'found' })
    // another run knows nothing of that try: for it, this is another file with the same name
    expect(await library.write(put({}, offer))).toMatchObject({ kind: 'refused', code: 'exists' })
    // one that has stood there before the try was not made by it
    expect(await library.findWrite!(put({}, { ...offer, memory: memory({ name: 'Offer.docx', before: null }) }))).toMatchObject({ kind: 'found' })
  })

  test('what fails before the last part has changed nothing: the call was not sent, and no session stays open', async () => {
    const bytes = bytesOf(6 * MB, 9)
    world.onTheWay = async ({ method, url }, send) => (method === 'PUT' && url.pathname.includes('uploadSession') ? new Response('{}', { status: 500 }) : send())
    const outcome = await library.write(put({ name: 'large.bin' }, given(sent(bytes, {}, MB))))
    expect(outcome.kind).toBe('not_known')
    expect(files()).toEqual([])
    world.onTheWay = (_, send) => send()
    const lost = given(sent(bytes, { size: bytes.length, async *read() { yield bytes.subarray(0, 5.5 * MB) } }))
    expect(await library.write(put({ name: 'large.bin' }, lost))).toMatchObject({ kind: 'not_sent', code: 'file_lost' })
    expect(world.asked.at(-1)).toStartWith('DELETE ')
    expect(files()).toEqual([])
  })

  test('what SharePoint refuses is a no with its words: a locked file, a full library, a file with a virus', async () => {
    await world.put('Claims/2026/Letter.txt', 'old')
    await world.apps.do('microsoft', 'open', { in: 'Finance/Contracts', path: 'Claims/2026/Letter.txt' })
    expect(await library.write(put({ name: 'Letter.txt', when_there: 'replace' }))).toMatchObject({ kind: 'refused', message: expect.stringContaining('locked') })
    await world.apps.do('microsoft', 'sharepoint', { full: 'Finance/Contracts' })
    expect((await library.write(put()) as { message: string }).message).toContain('quota')
    await world.apps.do('microsoft', 'file', { in: 'Finance', path: 'bad.txt', text: 'x', virus: true })
    world.settle({ folder: 'https://fabrikam.sharepoint.com/sites/finance/Shared%20Documents' })
    expect(await library.read(callOf({ fetch: 'bad.txt' }, {}, { outputSchema: file() }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })

  test('without the setting nothing is written, and the settings say what they need', async () => {
    world.settle({ may_write: false })
    expect(sharePointSettingsProblem(world.settings)).toContain('This connection only reads, so it must not ask for more.')
    const scope = (settings: JsonObject, wanted: string) => ({ ...settings, sign_in: { person: { ...((settings.sign_in as JsonObject).person as JsonObject), scope: wanted } } })
    world.settings = scope(world.settings, 'Sites.Read.All')
    expect(sharePointSettingsProblem(world.settings)).toBeNull()
    for (const call of [put(), callOf({ make_folder: 'Claims' }), callOf({ remove_file: 'a.txt' })]) expect(await library.write(call)).toMatchObject({ kind: 'refused', code: 'read_only' })
    expect(done(await library.read(callOf({ files_in: '/', limit: 5 }))).output as unknown).toEqual([])
    world.settle({})
    expect(sharePointSettingsProblem(world.settings)).toBeNull()
    expect(sharePointSettingsProblem(scope(world.settings, 'Sites.Read.All'))).toContain('Without a permission to write')
    expect(sharePointSettingsProblem(scope(world.settings, 'Sites.ReadWrite.All Sites.FullControl.All'))).toContain('no more than')
    for (const [folder, why] of [['https://fabrikam.sharepoint.com/sites/finance', 'in none of the sites'], ['https://fabrikam.sharepoint.com/sites/salaries/Docs', 'in none of the sites'], [`${CONTRACTS}/Forms/AllItems.aspx`, 'leave out "/Forms/"'], [`${CONTRACTS}?id=1`, 'Leave out "?"']]) {
      world.settle({ folder: folder! })
      expect(sharePointSettingsProblem(world.settings)).toContain(why!)
    }
    const { files: _, ...without } = world.settings
    world.settings = scope(without, 'Sites.Read.All')
    expect(await library.read(callOf({ files_in: '/', limit: 5 }))).toMatchObject({ kind: 'refused', code: 'no_folder' })
  })
})

describe('folders, and a file that goes', () => {
  test('a folder is made with those above it, and is known again', async () => {
    const make = (folder: string) => library.write(callOf({ make_folder: folder, key_sent_as: 'none' }))
    expect(await library.findWrite!(callOf({ make_folder: 'Claims/2027' }))).toEqual({ kind: 'not_found' })
    expect(done(await make('Claims/2027')).output).toMatchObject({ name: '2027', folder: 'Claims', is_new: true, address: `${CONTRACTS}/Claims/2027` })
    expect(done(await make('claims/2027')).output).toMatchObject({ name: '2027', is_new: false })
    expect(await library.findWrite!(callOf({ make_folder: 'Claims/2027' }))).toMatchObject({ kind: 'found', times: 1 })
    expect(paths()).toEqual(['Claims', 'Claims/2027'])
    await world.put('Claims/letter', 'x')
    expect(await make('Claims/letter/2027')).toMatchObject({ kind: 'refused', code: 'exists' })
    expect(await library.write(put({ name: '2027', into: 'Claims' }))).toMatchObject({ kind: 'refused', code: 'exists' })
  })

  test('one file is taken away, by its number or its path, and twice is the same as once', async () => {
    const { id } = await world.put('Claims/a.txt', 'a')
    await world.put('Claims/b.txt', 'b')
    const away = (of: string) => callOf({ remove_file: '${input.id}', key_sent_as: 'none' }, { id: of })
    expect(await library.findWrite!(away(id))).toEqual({ kind: 'not_found' })
    expect(done(await library.write(away(id)))).toMatchObject({ output: { id, name: 'a.txt' }, notes: [] })
    expect(done(await library.write(away(id)))).toMatchObject({ output: { id }, notes: ['The file was not there any more.'] })
    expect(await library.findWrite!(away(id))).toMatchObject({ kind: 'found' })
    done(await library.write(away('Claims/b.txt')))
    expect(paths()).toEqual(['Claims'])
    // a folder is never taken away with everything in it
    expect(done(await library.write(away('Claims'))).notes).toEqual(['The file was not there any more.'])
    expect(paths()).toEqual(['Claims'])
  })

  test('no address that opens a file or takes one stands in what is said', async () => {
    const seen: string[] = []
    world.onTheWay = async ({ url }, send) => {
      if (url.searchParams.has('guid') || url.searchParams.has('UniqueId')) seen.push(url.searchParams.get('guid') ?? url.searchParams.get('UniqueId')!)
      return url.searchParams.has('guid') ? new Response(JSON.stringify({ error: { code: 'x', message: `No: ${url.href}` } }), { status: 400, headers: { 'content-type': 'application/json' } }) : send()
    }
    const outcome = await library.write(put())
    expect([outcome.kind, seen.length > 0, seen.some((secret) => JSON.stringify(outcome).includes(secret))]).toEqual(['refused', true, false])
  })

  test('the test of the connection opens the folder too, with the account of whoever tests it', async () => {
    const tried = async (person: string) => (await library.test!({ areaId: 'finance', connection: 'contracts', forPerson: person })).steps.find(({ question }) => question === 'can_read')
    world.settings = { ...world.settings, sites: ['https://fabrikam.sharepoint.com/sites/finance'] }
    expect(await tried('mia')).toMatchObject({ state: 'yes', message: 'Your account can open the site and the folder for files.' })
    world.settle({ folder: `${CONTRACTS}/Gone` }, { sites: ['https://fabrikam.sharepoint.com/sites/finance'] })
    expect(await tried('mia')).toMatchObject({ state: 'no', message: expect.stringContaining('The folder that the settings of the connection name') })
  })
})
