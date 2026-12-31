/** OneDrive and SharePoint at the made-up Microsoft 365: files found by number and path, put there once, shared inside the company, and only in sites that have said yes. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const MB = 1024 * 1024
/** A person puts a file there. */
const lies = async (path: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', path, text: 'Some words', ...more })).id
/** What lies in a drive over there. */
const there = (whose: string): any[] => w.state().drives[whose]?.items ?? []
const paths = (whose: string): string[] => there(whose).map((one) => one.path).sort()
const names = (found: any[]): string[] => found.map((one) => one.name)
const bytesOf = (outcome: any): Uint8Array => outcome.files[0].bytes
const mailsOf = (whose: string): any[] => w.state().mailboxes[whose]?.inbox ?? []
/** The site has said yes, and here is the number of its first library. */
async function finance(app: 'read' | 'write' = 'write'): Promise<string> {
  await w.tell('site', { site: 'Finance', app })
  return (await w.out('find-libraries', { site: FINANCE }))[0].library
}
const lost = new TypeError('The line broke.')

describe('libraries', () => {
  test('are found by the address of a site, also by the one of a file in it', async () => {
    await w.tell('site', { site: 'Finance', app: 'read' })
    for (const site of [FINANCE, `${FINANCE}/`, `${FINANCE}/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2Fx`, 'fabrikam.sharepoint.com/sites/Finance', ` ${FINANCE}#top `]) {
      expect((await w.out('find-libraries', { site })).map((one: any) => [one.site, one.name])).toEqual([['Finance', 'Documents'], ['Finance', 'Contracts']])
    }
  })
  test('only of a site that has said yes, and in which the person is', async () => {
    await w.signInForSites('mia')
    expect(await w.ask('find-libraries', { site: FINANCE })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    const library = await finance('read')
    await w.signInForSites('nora')
    expect(await w.ask('find-libraries', { site: FINANCE })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.ask('find-files', { library })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test.each(['https://example.test/sites/finance', 'finance', '', 'https://fabrikam.sharepoint.com.evil.test/sites/finance', 'http://fabrikam.sharepoint.com/sites/finance', 'javascript:alert(1)', 'https://fabrikam.sharepoint.com/sites/../me'])('no address of a site: "%s"', async (site) => {
    const outcome = await w.ask('find-libraries', { site })
    expect(outcome.kind).toBe('refused')
    expect(w.asked.filter((one) => !one.startsWith('GET /graph.microsoft.com/v1.0/sites/fabrikam.sharepoint.com'))).toEqual([])
  })
  test('a site that is not there', async () => {
    expect(await w.ask('find-libraries', { site: 'https://fabrikam.sharepoint.com/sites/nothing' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('finding', () => {
  test('lists a folder by its path and by its number, folders first by their names', async () => {
    const inside = await lies('Invoices/2026/4711.pdf')
    await lies('Notes.txt')
    expect((await w.out('find-files')).map((one: any) => [one.name, one.kind, one.path])).toEqual([['Invoices', 'folder', 'Invoices'], ['Notes.txt', 'file', 'Notes.txt']])
    const [folder] = await w.out('find-files', { folder: 'Invoices' })
    expect(folder).toMatchObject({ name: '2026', kind: 'folder', path: 'Invoices/2026', size: null })
    for (const where of ['Invoices/2026', '/invoices/2026/', ' Invoices / 2026 ', folder.file]) {
      expect(await w.out('find-files', { folder: where })).toEqual([{
        file: inside, name: '4711.pdf', kind: 'file', type: 'application/pdf', size: 10, path: 'Invoices/2026/4711.pdf', folder: folder.file, changedAt: '2027-03-22T09:00:00Z', changedBy: MIA,
        link: 'https://fabrikam-my.sharepoint.com/personal/member_acme_test/Documents/Invoices/2026/4711.pdf',
      }])
    }
    // the folder of what lies at the top is the drive itself
    const [top] = await w.out('find-files')
    expect(names(await w.out('find-files', { folder: top.folder }))).toEqual(['Invoices', 'Notes.txt'])
  })
  test('finds words in the text and in names with every sign, and nothing that is thrown away', async () => {
    const odd = `Mia's plan & 100 % + #1 Größe 😀.txt`
    await lies(`Plans/${odd}`, { text: 'About the heat pump' })
    await lies('other.txt')
    for (const words of ["Mia's", 'heat   pump', 'Größe', '100 %']) expect(names(await w.out('find-files', { words }))).toEqual([odd])
    expect(names(await w.out('find-files', { words: 'heat', folder: 'Plans' }))).toEqual([odd])
    expect(await w.out('find-files', { words: "x') or contains('" })).toEqual([])
    expect((await w.out('read-file', { file: `Plans/${odd}` })).name).toBe(odd)
    await w.done('delete-file', { file: `Plans/${odd}` })
    expect(await w.out('find-files', { words: 'heat' })).toEqual([])
  })
  test('by kind and since when, and with more than one page', async () => {
    for (let n = 0; n < 7; n++) await lies(`Many/${n}.txt`)
    await lies('Many/Box/x.txt')
    w.later(40 * 60_000)
    await lies('Many/new.txt')
    expect(names(await w.out('find-files', { folder: 'Many', kind: 'folder' }))).toEqual(['Box'])
    expect(names(await w.out('find-files', { folder: 'Many', since: '2027-03-22T09:30:00Z' }))).toEqual(['new.txt'])
    await w.apps.fault({ fault: 'small_pages', service: 'microsoft', times: 100 } as never)
    expect((await w.out('find-files', { folder: 'Many' })).length).toBe(9)
    expect((await w.out('find-files', { folder: 'Many', kind: 'file' })).length).toBe(8)
  })
  test('in a library looks at the names, whole folders deep, and asks for no search', async () => {
    const library = await finance()
    await lies('Invoices/2026/Offer Müller.pdf', { in: 'Finance', by: 'adam' })
    await lies('Old/Offer.pdf', { in: 'Finance' })
    await lies('Old/Gone offer.pdf', { in: 'Finance' })
    await w.done('delete-file', { file: 'Old/Gone offer.pdf', library })
    await lies('Offer.pdf', { in: 'Finance/Contracts' })
    w.asked.length = 0
    const found = await w.out('find-files', { words: 'offer', library })
    expect(found.map((one: any) => [one.path, one.changedBy, one.library]).sort()).toEqual([['Invoices/2026/Offer Müller.pdf', ADAM, library], ['Old/Offer.pdf', 'owner@acme.test', library]])
    expect(w.asked.some((one) => one.includes('search'))).toBeFalse()
    expect(names(await w.out('find-files', { words: 'müller OFFER', library }))).toEqual(['Offer Müller.pdf'])
    expect(names(await w.out('find-files', { words: 'offer', library, folder: 'Invoices' }))).toEqual(['Offer Müller.pdf'])
    expect(names(await w.out('find-files', { words: '2026', library, kind: 'folder' }))).toEqual(['2026'])
    expect(names(await w.out('find-files', { words: 'offer', library, folder: 'Old', since: '2027-03-23T00:00:00Z' }))).toEqual([])
    await w.apps.fault({ fault: 'small_pages', service: 'microsoft', times: 100 } as never)
    expect((await w.out('find-files', { words: 'offer', library })).length).toBe(2)
  })
  test('in a very large library says that it has not seen all of it', async () => {
    const library = await finance()
    let pages = 0
    w.onTheWay(async ([, url]) => {
      pages++
      return Response.json({ value: Array.from({ length: 200 }, (_, n) => ({ id: `${pages}-${n}`, name: `Offer ${pages}-${n}.txt`, file: {}, parentReference: { id: 'root' }, lastModifiedDateTime: '2027-03-22T09:00:00Z' })), '@odata.nextLink': `https://graph.microsoft.com/v1.0${url.pathname.split('/v1.0')[1]}?token=${pages}` })
    })
    const { output, notes } = await w.done('find-files', { words: 'offer 25-', library })
    expect([pages, (output as unknown[]).length, notes]).toEqual([25, 200, [expect.stringContaining('more than 5000 things')]])
  })
  test('a place that is not there, one that is an address, and one that climbs', async () => {
    await lies('Notes.txt')
    expect(await w.ask('find-files', { folder: 'Nothing' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await w.ask('find-files', { folder: `${FINANCE}/Shared Documents` })).toMatchObject({ kind: 'refused', message: expect.stringContaining('This is an address and no path') })
    w.asked.length = 0
    for (const input of [{ folder: '../../users' }, { folder: 'x/../..' }, { library: '../me' }, { library: '..', words: 'x' }] as JsonObject[]) expect((await w.ask('find-files', input)).kind).toBe('refused')
    expect(w.asked).toEqual([])
    expect((await w.ask('find-files', { library: 'x/../../me/drive' })).kind).toBe('refused')
  })
})

describe('reading', () => {
  test('brings the bytes as they are, from an address that is no secret of the connection', async () => {
    const data = new Uint8Array(5 * MB + 3).map((_, at) => at % 251)
    const { file } = await w.out('put-file', { content: w.file('large.bin', data, 'application/octet-stream') })
    let secrets = 0
    w.onTheWay(async ([, url, init], send) => {
      if (url.pathname.includes('sharepoint.com/') && new Headers(init.headers).has('authorization')) secrets++
      return send()
    })
    const got = await w.done('read-file', { file })
    expect([Buffer.compare(bytesOf(got), data), secrets, (got.output as any).content]).toEqual([0, 0, 'came-along:0'])
    expect(JSON.stringify(got.output)).not.toContain('tempauth')
  })
  test('what is no file, too large or infected says why', async () => {
    await lies('Box/x.txt')
    await lies('bad.exe', { virus: true })
    const says = async (file: string) => ((await w.ask('read-file', { file })) as any).message
    expect(await says('Box')).toContain('"Box" is a folder')
    expect(await says('bad.exe')).toContain('found a virus in "bad.exe"')
    expect(await says('nothing.txt')).toContain('has nothing at "nothing.txt"')
    for (const [facet, words] of [[{ package: { type: 'oneNote' } }, 'is a notebook'], [{ remoteItem: { id: 'x' } }, 'leads to a place in another drive'], [{ file: {}, size: 101 * MB }, 'has 101 MB, and a case takes at most 100 MB'], [{ file: {}, malware: {} }, 'found a virus']] as const) {
      w.onTheWay(async () => Response.json({ id: 'x', name: 'It', ...facet }))
      expect(await says('It')).toContain(words)
    }
    // without the address of the bytes this is no answer
    w.onTheWay(async () => Response.json({ id: 'x', name: 'It', file: {} }))
    expect(await w.ask('read-file', { file: 'It' })).toMatchObject({ kind: 'refused', code: 'bad_answer' })
  })
  test('goes to no other host, whatever address the answer has', async () => {
    let elsewhere = 0
    for (const link of ['https://evil.test/x', 'https://sharepoint.com.evil.test/x', 'http://fabrikam.sharepoint.com/x', 'https://graph.microsoft.com/v1.0/me', 'https://user@evil.test/x.sharepoint.com']) {
      w.onTheWay(async ([, url]) => {
        if (!url.pathname.includes('/me/drive')) elsewhere++
        return Response.json({ id: 'x', name: 'It', file: {}, '@microsoft.graph.downloadUrl': link })
      })
      expect((await w.ask('read-file', { file: 'It' })).kind).not.toBe('done')
    }
    expect(elsewhere).toBe(0)
  })
  test('only the own files, and those of a site: nobody reads the OneDrive of somebody else', async () => {
    const { id, drive } = await w.tell('file', { in: 'eddie', path: 'secret.txt', text: 'x' })
    expect((await w.ask('read-file', { file: id })).kind).toBe('refused')
    expect(await w.ask('read-file', { file: id, library: drive })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('who has it: some people, the company, everybody, and from a folder above', async () => {
    const file = await lies('Plan/Price list.txt')
    expect(await w.out('read-file-facts', { file })).toMatchObject({ reach: 'people', people: [], path: 'Plan/Price list.txt' })
    const answer = async (value: unknown[]) => {
      w.onTheWay(async ([, url], send) => (url.pathname.endsWith('/permissions') ? Response.json({ value }) : send()))
      const { reach, people } = await w.out('read-file-facts', { file })
      return [reach, people.map((one: any) => `${one.who}: ${one.may}${one.isFromAbove ? ', from above' : ''}`)]
    }
    const user = (email: string | undefined, displayName: string) => ({ user: { ...(email && { email }), displayName, id: 'n' } })
    expect(await answer([{ id: '1', roles: ['owner'], grantedToV2: user(MIA, 'Mia') }, { id: '2', roles: ['read'], grantedToV2: user(undefined, 'Eddie Editor'), inheritedFrom: { id: 'x' } }, { id: '3', roles: ['write'], grantedToV2: { siteGroup: { displayName: 'Finance Members' } } }]))
      .toEqual(['people', [`${MIA}: own`, 'Eddie Editor: read, from above', 'Finance Members: change']])
    expect(await answer([{ id: '1', roles: ['read'], link: { scope: 'users', type: 'view' }, grantedToIdentitiesV2: [user(EDDIE, 'Eddie'), user(ADAM, 'Adam')] }])).toEqual(['people', [`${EDDIE}, ${ADAM}: read`]])
    expect(await answer([{ id: '1', roles: ['write'], link: { scope: 'organization', type: 'edit' } }])).toEqual(['a_company', ['everybody in the company with the link: change']])
    expect(await answer([{ id: '1', roles: ['read'], link: { scope: 'organization' } }, { id: '2', roles: ['read'], link: { scope: 'anonymous' } }])).toEqual(['everybody_with_the_link', ['everybody in the company with the link: read', 'everybody with the link: read']])
    expect(await answer([{ id: '1', invitation: { email: OTTO } }, { id: '2' }])).toEqual(['people', [`${OTTO}: read`, 'somebody: read']])
  })
})

describe('making', () => {
  test('a folder and a file in it, and the same name only when somebody says so', async () => {
    const library = await finance()
    const folder = await w.out('make-folder', { name: ' New\nfolder ', library })
    expect(folder).toMatchObject({ name: 'New folder', kind: 'folder', path: 'New folder', library })
    const content = w.file('4711.pdf', '%PDF-1.7 x')
    const made = await w.out('put-file', { content, folder: folder.file, library })
    expect(made).toMatchObject({ name: '4711.pdf', type: 'application/pdf', size: 10, path: 'New folder/4711.pdf', library, link: `${FINANCE}/Shared%20Documents/New%20folder/4711.pdf` })
    expect(await w.ask('put-file', { content, folder: 'New folder', library })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('has something with the name "4711.pdf" already') })
    // letters large or small are the same name there
    expect(await w.ask('make-folder', { name: 'NEW FOLDER', library })).toMatchObject({ kind: 'not_sent' })
    for (const name of ['4711 1.pdf', '4711 2.pdf']) expect((await w.out('put-file', { content, folder: 'New folder', library, sameName: 'keep_both' })).name).toBe(name)
    expect((await w.out('make-folder', { name: 'New folder', library, sameName: 'keep_both' })).name).toBe('New folder 1')
    expect(paths('Finance')).toEqual(['New folder', 'New folder 1', 'New folder/4711 1.pdf', 'New folder/4711 2.pdf', 'New folder/4711.pdf'])
    expect(there('mia')).toEqual([])
  })
  test('nothing in a folder that is not there, in a file, or with a name that Microsoft does not take', async () => {
    await lies('Notes.txt')
    const content = w.file('a.txt', 'x', 'text/plain')
    const says = async (action: string, input: JsonObject) => {
      const outcome = await w.ask(action, input) as any
      expect([outcome.kind, outcome.code]).toEqual(['not_sent', 'bad_input'])
      return outcome.message
    }
    expect(await says('put-file', { content, folder: 'Nothing/here' })).toContain('has nothing at "Nothing/here"')
    expect(await says('put-file', { content, folder: 'Notes.txt' })).toContain('"Notes.txt" is no folder')
    for (const name of ['a:b.txt', 'a/b.txt', 'what?.txt', 'x.', '<b>x</b>', 'a|b', 'a"b', '..']) expect(await says('put-file', { content, name })).toContain('is no name for OneDrive and SharePoint')
    for (const name of ['CON', '~$x.docx', 'a_vti_b', 'desktop.ini']) expect(await says('make-folder', { name })).toContain('keep for themselves')
    expect(await says('make-folder', { name: 'x'.repeat(256) })).toContain('at most 255')
    expect(await says('make-folder', { name: ' \n ' })).toContain('needs a name')
    expect(await says('put-file', { content: w.file('huge.bin', new Uint8Array(100 * MB + 1)) })).toContain('has 101 MB, and at most 100 MB go there')
    expect(w.asked.filter((one) => !one.startsWith('GET'))).toEqual([])
    expect((await w.out('put-file', { content, name: `${'ä'.repeat(120)}😀 (1) 100% #2 & 'x'.txt` })).name).toBe(`${'ä'.repeat(120)}😀 (1) 100% #2 & 'x'.txt`)
  })
  test('a file of no bytes, one of a request, and one of many parts', async () => {
    expect(await w.out('put-file', { content: w.file('empty.txt', '', 'text/plain') })).toMatchObject({ size: 0, type: 'text/plain' })
    for (const [size, parts] of [[4 * MB, 0], [4 * MB + 1, 2], [9 * MB + 7, 3]] as const) {
      const data = new Uint8Array(size).map((_, at) => at % 253)
      w.asked.length = 0
      const { file } = await w.out('put-file', { content: w.file(`${size}.bin`, data, 'application/octet-stream') })
      expect(w.asked.filter((one) => one.includes('uploadSession')).length).toBe(parts)
      expect(Buffer.compare(bytesOf(await w.done('read-file', { file })), data)).toBe(0)
    }
  }, 30_000)
  test('somebody puts the same name there while ours is on its way', async () => {
    for (const size of [10, 5 * MB]) {
      const name = `late ${size}.bin`
      w.onTheWay(async ([method, url], send) => {
        if (method === 'PUT' && !url.search.includes('x-late') && !paths('mia').includes(name)) await lies(name, { text: 'of a colleague' })
        return send()
      })
      expect(await w.ask('put-file', { content: w.file(name, new Uint8Array(size)) })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('already') })
      expect(there('mia').find((one) => one.path === name)).toMatchObject({ size: 14, version: 1 })
    }
  })
  test.each(['make-folder', 'put-file'])('%s: one is there after a broken line, wherever it broke', async (action) => {
    const large = new Uint8Array(9 * MB)
    const runs = await w.broken(action, async (): Promise<JsonObject> => (action === 'put-file' ? { content: w.file('large.bin', large) } : { name: 'large.bin' }), (output, where) => {
      expect([where, there('mia').map((one) => [one.id, one.path])]).toEqual([where, [[output.file, 'large.bin']]])
      if (action === 'put-file') expect(there('mia')[0].size).toBe(large.length)
    })
    expect(runs).toBeGreaterThanOrEqual(action === 'put-file' ? 12 : 6)
  }, 120_000)
  test('after a lost answer, what a colleague has put there is not taken for ours', async () => {
    const library = await finance()
    const { call, written } = w.callOf('put-file', { content: w.file('a.txt', 'ours', 'text/plain'), library })
    w.onTheWay(([method], send) => { if (method === 'PUT') throw lost; return send() })
    expect((await w.connector.write(call)).kind).not.toBe('done')
    w.onTheWay((_, send) => send())
    await lies('a.txt', { in: 'Finance', by: 'adam', text: 'theirs' })
    const again = () => w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    expect(await again()).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('"a.txt" already') })
    expect(there('Finance').map((one) => [one.path, one.size, one.version])).toEqual([['a.txt', 6, 1]])
  })
  test('on a full drive nothing is there afterwards', async () => {
    await w.tell('sharepoint', { full: 'mia' })
    for (const size of [10, 5 * MB]) expect(await w.ask('put-file', { content: w.file('a.bin', new Uint8Array(size)) })).toMatchObject({ kind: 'refused', message: expect.stringContaining('quota') })
    expect(await w.ask('make-folder', { name: 'x' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('quota') })
    expect(there('mia')).toEqual([])
  })
})

describe('a new version', () => {
  test('takes the place of the old one, also in parts', async () => {
    const file = await lies('Report.docx')
    const { version, output } = await w.done('read-file', { file })
    expect(output).toMatchObject({ name: 'Report.docx' })
    expect(await w.out('replace-file', { file: 'Report.docx', content: w.file('x.docx', 'new') }, { expectVersion: version })).toMatchObject({ file, name: 'Report.docx', size: 3 })
    await w.out('replace-file', { file, content: w.file('x.docx', new Uint8Array(5 * MB)) })
    expect(there('mia').map((one) => [one.path, one.size, one.version])).toEqual([['Report.docx', 5 * MB, 3]])
  })
  test('never over what somebody else has written since it was read, nor while it is open', async () => {
    const file = await lies('Report.docx')
    const { version } = await w.done('read-file-facts', { file })
    await lies('Report.docx', { text: 'of a colleague', by: 'adam' })
    for (const size of [3, 5 * MB]) {
      expect(await w.ask('replace-file', { file, content: w.file('x', new Uint8Array(size)) }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
      // and in the moment between our look and our request
      let done = false
      w.onTheWay(async ([method], send) => {
        if (method !== 'GET' && !done) { done = true; await lies('Report.docx', { text: 'once more', by: 'adam' }) }
        return send()
      })
      expect(await w.ask('replace-file', { file, content: w.file('x', new Uint8Array(size)) })).toMatchObject({ code: 'version_changed' })
      w.onTheWay((_, send) => send())
    }
    await w.tell('open', { in: 'mia', path: 'Report.docx' })
    for (const size of [3, 5 * MB]) expect(await w.ask('replace-file', { file, content: w.file('x', new Uint8Array(size)) })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Somebody has "Report.docx" open') })
    expect(there('mia')[0]).toMatchObject({ by: 'adam', size: 9 })
    await lies('Box/x.txt')
    expect(await w.ask('replace-file', { file: 'Box', content: w.file('x', 'y') })).toMatchObject({ kind: 'not_sent', message: '"Box" is no file.' })
  })
  test('is one version after a broken line, wherever it broke', async () => {
    const runs = await w.broken('replace-file', async () => ({ file: await lies('Report.docx'), content: w.file('x', new Uint8Array(5 * MB)) }), (output, where) => {
      expect([where, there('mia').map((one) => [one.id, one.size, one.version])]).toEqual([where, [[output.file, 5 * MB, 2]]])
    })
    expect(runs).toBeGreaterThanOrEqual(8)
  }, 60_000)
  test('after a lost answer, a colleague was there: nothing is written over theirs', async () => {
    const file = await lies('Report.docx')
    const { call, written } = w.callOf('replace-file', { file, content: w.file('x', 'ours') })
    w.onTheWay(([method], send) => { if (method === 'PUT') throw lost; return send() })
    await w.connector.write(call)
    w.onTheWay((_, send) => send())
    await lies('Report.docx', { text: 'theirs', by: 'adam' })
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ code: 'version_changed' })
    expect(there('mia')[0]).toMatchObject({ size: 6, by: 'adam' })
  })
})

describe('deleting', () => {
  test('takes a file and an empty folder, and no other folder', async () => {
    await lies('Box/Inner/x.txt')
    expect(await w.ask('delete-file', { file: 'Box' })).toMatchObject({ kind: 'not_sent', message: 'The folder "Box" has 1 things in it. Delete those first.' })
    expect(await w.out('delete-file', { file: 'Box/Inner/x.txt' })).toEqual({ name: 'x.txt' })
    await w.done('delete-file', { file: 'Box/Inner' })
    await w.done('delete-file', { file: 'Box' })
    expect(there('mia')).toEqual([])
    expect(await w.ask('delete-file', { file: 'Box' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('has nothing at "Box"') })
    for (const file of ['/', (await lies('y.txt'), (await w.out('find-files'))[0].folder)]) expect(await w.ask('delete-file', { file })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('the whole drive') })
  })
  test('not while somebody has it open, and not when it has changed since', async () => {
    const file = await lies('Report.docx')
    const { version } = await w.done('read-file-facts', { file })
    await w.tell('open', { in: 'mia', path: 'Report.docx' })
    expect(await w.ask('delete-file', { file })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('open') })
    await w.tell('open', { in: 'mia', path: 'Report.docx', on: false })
    await lies('Report.docx', { text: 'changed' })
    expect(await w.ask('delete-file', { file }, { expectVersion: version })).toMatchObject({ code: 'version_changed' })
    expect(paths('mia')).toEqual(['Report.docx'])
  })
  test('ends in the same way after a broken line, wherever it broke', async () => {
    const runs = await w.broken('delete-file', async () => { await lies('Keep.txt'); return { file: await lies('Report.docx') } }, (output, where) => {
      expect([where, paths('mia'), output]).toEqual([where, ['Keep.txt'], { name: 'Report.docx' }])
    })
    expect(runs).toBeGreaterThanOrEqual(4)
  }, 30_000)
})

describe('sharing', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test', 'northwind.test'] } } })
  test('with a person: once, they are told, and it can be taken back', async () => {
    const file = await lies('Plan.txt')
    const { output } = await w.done('share-file', { file, mail: EDDIE, may: 'read', message: 'Please read' })
    expect(output).toEqual({ file, permission: expect.any(String) })
    expect(mailsOf('eddie').length).toBe(1)
    const again = await w.done('share-file', { file, mail: 'Editor@Acme.test', may: 'read' })
    expect([again.output, again.notes]).toEqual([{ file }, ['They had this right before, so nothing was changed.']])
    expect(await w.ask('share-file', { file, mail: EDDIE, may: 'change' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('They may only read it so far.') })
    expect((await w.out('read-file-facts', { file })).people).toMatchObject([{ who: EDDIE, may: 'read' }])
    await w.done('unshare-file', output as JsonObject)
    expect((await w.out('read-file-facts', { file })).people).toEqual([])
    expect((await w.done('unshare-file', output as JsonObject)).notes).toEqual(['This right was not there any more.'])
    expect(await w.ask('unshare-file', { file, mail: EDDIE })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('no right of their own') })
    expect(await w.ask('unshare-file', { file })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Say from whom') })
    expect(mailsOf('eddie').length).toBe(1)
  })
  test('by the mail address, and never what comes from above or belongs to an owner', async () => {
    const file = await lies('Plan.txt')
    await w.done('share-file', { file, mail: EDDIE, may: 'change' })
    await w.done('share-file', { file, mail: ADAM, may: 'read' })
    await w.done('unshare-file', { file, mail: 'EDITOR@acme.test' })
    expect((await w.out('read-file-facts', { file })).people.map((one: any) => one.who)).toEqual([ADAM])
    w.asked.length = 0
    for (const [more, words] of [[{ inheritedFrom: { id: 'x' } }, 'through a folder above'], [{ roles: ['owner'] }, 'the right of an owner']] as const) {
      w.onTheWay(async ([, url], send) => (url.pathname.endsWith('/permissions') ? Response.json({ value: [{ id: 'p', roles: ['read'], grantedToV2: { user: { email: EDDIE } }, ...more }] }) : send()))
      expect(await w.ask('unshare-file', { file, mail: EDDIE })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(words) })
      expect(await w.ask('unshare-file', { file, permission: 'p' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(words) })
    }
    expect(w.asked.filter((one) => one.startsWith('DELETE'))).toEqual([])
  })
  test('with the company is a link that nobody outside can open, and the one that is there already stays', async () => {
    const file = await lies('Plan.txt')
    const { output } = await w.done('share-file-with-company', { file, may: 'read' }) as any
    expect(output).toEqual({ file, permission: expect.any(String), link: expect.stringContaining('https://fabrikam-my.sharepoint.com/') })
    expect(await w.out('read-file-facts', { file })).toMatchObject({ reach: 'a_company', people: [{ may: 'read' }] })
    const again = await w.done('share-file-with-company', { file, may: 'read' })
    // without the number of a right nobody can take back by mistake what was there before
    expect([again.output, again.notes]).toEqual([{ file, link: output.link }, ['They had this right before, so nothing was changed.']])
    expect((await w.out('share-file-with-company', { file, may: 'change' })).link).not.toBe(output.link)
    await w.done('unshare-file', { file, permission: output.permission })
    expect((await w.out('read-file-facts', { file })).people.map((one: any) => one.may)).toEqual(['change'])
  })
  test('outside of the domains that the area allows is not even asked, and what the company forbids is a refusal', async () => {
    const file = await lies('Plan.txt')
    w.asked.length = 0
    expect(await w.ask('share-file', { file, mail: 'gina@example.test', may: 'read' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(w.asked).toEqual([])
    expect(await w.ask('share-file', { file, mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.ask('share-file', { file, mail: 'nobody@acme.test', may: 'read' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('recipient was not found') })
    expect((await w.out('read-file-facts', { file })).people).toEqual([])
    w.settings.only = {}
    expect(await w.ask('share-file', { file, mail: EDDIE, may: 'read' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
  })
  test('that worked although the mail about it did not go out, and an answer that says nothing', async () => {
    const file = await lies('Plan.txt')
    const answered = (value: unknown[]) => w.onTheWay(async ([, url], send) => (url.pathname.endsWith('/invite') ? Response.json({ value }, { status: 207 }) : send()))
    answered([{ id: 'p', roles: ['read'], error: { code: 'notAllowed', localizedMessage: 'x', message: 'Account verification needed to unblock sending emails.' } }])
    expect(await w.done('share-file', { file, mail: EDDIE, may: 'read' })).toMatchObject({ output: { permission: 'p' }, notes: ['The right is given, but Microsoft could not send its mail about it.'] })
    for (const value of [[], [{ error: { code: 'accessDenied', message: 'Not for this person.' } }]]) {
      answered(value)
      expect((await w.ask('share-file', { file, mail: EDDIE, may: 'read' })).kind).toBe('not_known')
    }
    // a company can make every link one for some people only
    w.onTheWay(async ([, url], send) => (url.pathname.endsWith('/createLink') ? Response.json({ id: 'l', link: { scope: 'users', type: 'view', webUrl: 'https://fabrikam.sharepoint.com/x' } }) : send()))
    expect((await w.done('share-file-with-company', { file, may: 'read' })).notes).toEqual(['The settings of the company made this a link for some people only.'])
  })
  test.each(['share-file', 'share-file-with-company', 'unshare-file'])('%s: once after a broken line, wherever it broke', async (action) => {
    let file = ''
    const runs = await w.broken(action, async () => {
      file = await lies('Plan.txt')
      if (action === 'unshare-file') await w.done('share-file', { file, mail: EDDIE, may: 'read' })
      w.asked.length = 0
      return { file, ...(action === 'share-file-with-company' ? { may: 'read' } : { mail: EDDIE }), ...(action === 'share-file' && { may: 'read' }) }
    }, async (output, where) => {
      const { people } = await w.out('read-file-facts', { file })
      expect([where, people.length, mailsOf('eddie').length]).toEqual([where, action === 'unshare-file' ? 0 : 1, action === 'share-file-with-company' ? 0 : 1])
      if (action !== 'unshare-file') expect(output.permission).toBe(people[0].permission)
    })
    expect(runs).toBeGreaterThanOrEqual(6)
  }, 60_000)
})

describe('rights', () => {
  test('to read the own files are enough to read them, and those of a site need the yes of the site', async () => {
    const library = await finance()
    await lies('Notes.txt')
    await w.signIn('mia', [], 'Files.Read')
    expect(names(await w.out('find-files'))).toEqual(['Notes.txt'])
    expect(names(await w.out('find-files', { words: 'words' }))).toEqual(['Notes.txt'])
    expect((await w.done('read-file', { file: 'Notes.txt' }) as any).files.length).toBe(1)
    expect(await w.out('read-file-facts', { file: 'Notes.txt' })).toMatchObject({ reach: 'people' })
    w.asked.length = 0
    for (const [action, input] of [['find-files', { library }], ['read-file', { file: 'x', library }], ['find-libraries', { site: FINANCE }], ['make-folder', { name: 'x' }], ['read-rows', { file: 'x.xlsx' }]] as const) {
      expect([action, await w.ask(action, input)]).toMatchObject([action, { code: 'right_missing' }])
    }
    expect(w.asked).toEqual([])
    await w.signIn('mia', [], 'Sites.Selected')
    expect(await w.out('find-files', { library })).toEqual([])
    expect((await w.out('put-file', { content: w.file('a.txt', 'x', 'text/plain'), library })).name).toBe('a.txt')
    await w.done('share-file-with-company', { file: 'a.txt', library, may: 'read' })
    expect(await w.ask('find-files')).toMatchObject({ code: 'right_missing' })
  })
  test('of a site that lets it only read, and of a person who only reads there', async () => {
    await w.signInForSites('mia')
    const library = await finance('read')
    await lies('a.txt', { in: 'Finance' })
    expect((await w.done('read-file', { file: 'a.txt', library }) as any).files.length).toBe(1)
    const content = w.file('b.txt', 'x', 'text/plain')
    expect(await w.ask('put-file', { content, library })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.tell('site', { site: 'Finance', app: 'write' })
    await w.signInForSites('victor')
    expect((await w.done('read-file', { file: 'a.txt', library }) as any).files.length).toBe(1)
    expect(await w.ask('put-file', { content, library })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(paths('Finance')).toEqual(['a.txt'])
  })
  test('of a program hold in the sites that have said yes, and it has no files of its own', async () => {
    const library = await finance()
    w.settings.only = { 'share-file': { mail: ['acme.test'] } }
    await w.asProgram([], 'Sites.Selected')
    expect((await w.out('find-libraries', { site: FINANCE })).length).toBe(2)
    const { file } = await w.out('make-folder', { name: 'Box', library })
    const made = await w.out('put-file', { content: w.file('large.bin', new Uint8Array(5 * MB)), folder: file, library })
    expect(made).toMatchObject({ path: 'Box/large.bin', library })
    expect(names(await w.out('find-files', { words: 'large', library }))).toEqual(['large.bin'])
    expect((await w.done('read-file', { file: made.file, library }) as any).files[0].bytes.length).toBe(5 * MB)
    await w.done('replace-file', { file: made.file, content: w.file('x', 'small'), library })
    await w.done('share-file', { file: made.file, mail: EDDIE, may: 'read', library })
    await w.done('delete-file', { file: made.file, library })
    w.asked.length = 0
    expect(await w.ask('find-files')).toMatchObject({ kind: 'not_sent', code: 'person_needed', message: expect.stringContaining('It works with a value for "Number of the library of a site,') })
    expect(await w.ask('put-file', { content: w.file('a.txt', 'x') })).toMatchObject({ kind: 'not_sent', code: 'person_needed' })
    // Excel takes no program, not in a library either
    expect(await w.ask('read-rows', { file: 'x.xlsx', library })).toMatchObject({ code: 'person_needed', message: expect.not.stringContaining('It works with a value') })
    expect(w.asked).toEqual([])
    expect(await w.ask('find-files', { library: w.state().drives.mia?.id ?? (await w.tell('file', { in: 'mia', path: 'x.txt', text: 'x' })).drive })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('of a program after a broken line: what it has made is known as its own', async () => {
    const library = await finance()
    await w.asProgram([], 'Sites.Selected')
    for (const action of ['put-file', 'replace-file']) {
      const { call, written } = w.callOf(action, { content: w.file('a.txt', 'ours', 'text/plain'), library, ...(action === 'replace-file' && { file: 'a.txt' }) })
      w.onTheWay(async ([method], send) => { const answer = await send(); if (method === 'PUT') throw lost; return answer })
      expect((await w.connector.write(call)).kind).not.toBe('done')
      w.onTheWay((_, send) => send())
      expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done' })
    }
    expect(there('Finance').map((one) => [one.path, one.version])).toEqual([['a.txt', 2]])
  })
  test('hold for the library that the area allows, and for no other', async () => {
    const library = await finance()
    const [, contracts] = (await w.out('find-libraries', { site: FINANCE })).map((one: any) => one.library)
    w.settings.only = { 'put-file': { library: [library] } }
    const content = w.file('a.txt', 'x', 'text/plain')
    await w.done('put-file', { content, library })
    expect(await w.ask('put-file', { content, library: contracts })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(there('Finance/Contracts')).toEqual([])
  })
})
