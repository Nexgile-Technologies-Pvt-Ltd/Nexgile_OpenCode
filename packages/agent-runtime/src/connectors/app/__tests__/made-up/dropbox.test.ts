/** Files at the made-up Dropbox: found and read as far as the account sees them, put there once although answers get lost, and shared only as far as somebody allowed it. */
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { dropboxWorld, EDDIE, MIA, OLIVIA, OTTO, VICTOR } from './dropbox-world.ts'

// a line that breaks is tried again after a pause
setDefaultTimeout(30_000)
const w = dropboxWorld()
const [YEAR, FIRST, SECOND, MINE] = ['/Finance/Invoices/2026', '/Finance/Invoices/2026/4711.pdf', '/Finance/Invoices/2026/4712.pdf', '/Mia Member/Notes.txt']
const bytesOf = (outcome: any): string => new TextDecoder().decode(outcome.files[0].bytes)
const lying = (folder: string) => w.state().items.map(({ path }) => path).filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1)).sort()
const refused = (message: string) => ({ kind: 'refused', message: expect.stringContaining(message) })
const notSent = (message: string) => ({ kind: 'not_sent', message: expect.stringContaining(message) })
const [A, B] = ['%PDF-1.7 one', '%PDF-1.7 two']
/** What each request had in its body, by its route. */
function heard(): Array<[string, any]> {
  const all: Array<[string, any]> = []
  w.onTheWay(([, url, init], send) => {
    all.push([url.pathname.split('/2/')[1]!, typeof init.body === 'string' ? JSON.parse(init.body) : null])
    return send()
  })
  return all
}

describe('finding', () => {
  test('without a folder it is what the account sees: its own folder and those of the team', async () => {
    expect((await w.out('find-files')).map((one: any) => [one.path, one.kind]).sort()).toEqual([['/Finance', 'folder'], ['/Mia Member', 'folder']])
    w.as(OTTO)
    // whoever is in no team begins in the own folder
    await w.tell('put', { person: 'otto', path: '/Otto Northwind/Offer.txt', text: 'x' })
    expect((await w.out('find-files')).map((one: any) => one.path)).toEqual(['/Offer.txt'])
  })
  test('a folder is named by its number, its path or the address in the browser', async () => {
    const names = async (folder: string) => (await w.out('find-files', { folder })).map((one: any) => one.name).sort()
    const both = ['4711.pdf', '4712.pdf']
    expect([await names(YEAR), await names(`${YEAR}/`), await names(w.idOf(YEAR)), await names('https://www.dropbox.com/home/Finance/Invoices/2026')]).toEqual([both, both, both, both])
    await w.tell('folder', { path: '/Mia Member/Größe & "ß" 50%' })
    await w.tell('put', { person: 'mia', path: '/Mia Member/Größe & "ß" 50%/你好 #1?.txt', text: 'x' })
    const [folder] = (await w.out('find-files', { folder: '/Mia Member', kind: 'folder' })).filter((one: any) => one.name.startsWith('Größe'))
    const [file] = await w.out('find-files', { folder: folder.link })
    expect(file).toMatchObject({ name: '你好 #1?.txt', path: '/Mia Member/Größe & "ß" 50%/你好 #1?.txt' })
    // the address of a file leads back to it
    expect(bytesOf(await w.done('read-file', { file: file.link }))).toBe('x')
    for (const folder of ['Invoices', '/a//b', '/a/../b', '/a/ /b', '/a /b', 'id:../x', 'https://www.dropbox.com/home/%zz']) expect([folder, await w.ask('find-files', { folder })]).toMatchObject([folder, { kind: 'refused' }])
    for (const folder of ['https://www.dropbox.com/scl/fo/abc/h?rlkey=1', 'https://www.dropbox.com.evil.test/home/x', 'https://www.dropbox.com/homework']) expect(await w.ask('find-files', { folder })).toMatchObject(refused('take the address that the browser shows then'))
    expect(await w.ask('find-files', { folder: '/Nowhere' })).toMatchObject(refused('no folder at "/Nowhere"'))
    expect(await w.ask('find-files', { folder: FIRST })).toMatchObject(refused('no folder at'))
  })
  test('with words it is what stands in the files too, below a folder and since a time', async () => {
    const names = async (words: string, more: JsonObject = {}) => (await w.out('find-files', { words, ...more })).map((one: any) => one.name).sort()
    expect([await names('invoice kunde'), await names('Kunde -Northwind'), await names('"Kunde GmbH"')]).toEqual([['4711.pdf'], [], ['4711.pdf', 'Kunde GmbH.txt']])
    expect([await names('4711', { folder: '/Finance' }), await names('4711', { folder: '/Mia Member' })]).toEqual([['4711.pdf'], []])
    w.later(3_600_000)
    await w.tell('put', { person: 'mia', path: SECOND, text: 'Invoice 4712 of Northwind, paid' })
    expect([await names('invoice', { since: '2027-03-22T09:30:00Z' }), await names('invoice', { since: '2027-03-22T11:30:00Z' }), await names('invoice', { kind: 'folder' })]).toEqual([['4712.pdf'], [], ['Invoices']])
    expect((await w.out('find-files', { folder: YEAR, since: '2027-03-22T09:30:00Z' })).map((one: any) => one.name)).toEqual(['4712.pdf'])
    for (const words of [' " ', '-', '" -"']) expect(await w.ask('find-files', { words })).toMatchObject(refused('nothing in it'))
    expect(await w.ask('find-files', { words: 'x', since: 'yesterday' })).toMatchObject({ kind: 'refused' })
    expect(await w.ask('find-files', { words: 'x', folder: '/Nowhere' })).toMatchObject(refused('no folder at'))
  })
  test('the search is behind, and the folder is not', async () => {
    await w.tell('behind', { on: true })
    await w.out('put-file', { content: w.file('4713.pdf', A), folder: YEAR })
    expect([await w.out('find-files', { words: '4713' }), (await w.out('find-files', { folder: YEAR })).length]).toEqual([[], 3])
  })
  test('goes through all pages, and each one comes once', async () => {
    await w.tell('folder', { path: '/Finance/Many' })
    for (let at = 0; at < 1_050; at++) await w.tell('put', { person: 'olivia', path: `/Finance/Many/${at}.txt`, text: 'x' })
    await w.tell('folder', { path: '/Finance/Many/The last one' })
    const { operation } = w.callOf('find-files', {}).call
    const found = await w.done('find-files', { folder: '/Finance/Many' }, { operation: { ...operation, limit: 1_000 } as never })
    expect([new Set((found.output as any[]).map((one) => one.file)).size, found.more]).toEqual([1_000, true])
    expect((await w.out('find-files', { folder: '/Finance/Many', kind: 'folder' })).map((one: any) => one.name)).toEqual(['The last one'])
    const searched = await w.done('find-files', { words: 'txt', folder: '/Finance/Many' }, { operation: { ...operation, limit: 450 } as never })
    expect(new Set((searched.output as any[]).map((one) => one.file)).size).toBe(450)
  }, 60_000)
})

describe('reading', () => {
  test('gives the bytes, with the kind that the name says, and with the right of a reader too', async () => {
    const got = await w.done('read-file', { file: FIRST })
    expect([bytesOf(got).slice(0, 4), (got as any).files[0].mediaType, (got as any).files[0].name, (got as any).version]).toEqual(['%PDF', 'application/pdf', '4711.pdf', w.at(FIRST)!.rev])
    w.as(EDDIE)
    // somebody has shared the folder with them, so it lies in their own
    expect(await w.out('read-file', { file: w.idOf('/Mia Member/Contracts/Kunde GmbH.txt') })).toMatchObject({ path: '/Eddie Editor/Contracts/Kunde GmbH.txt' })
    w.as(VICTOR)
    expect(await w.ask('read-file', { file: w.idOf(MINE) })).toMatchObject(refused('that this account may see'))
  })
  test('of a document that lives only in Dropbox gives the form in which it leaves', async () => {
    const got = await w.done('read-file', { file: '/Mia Member/Meeting.paper' })
    expect([(got as any).files[0].name, (got as any).files[0].mediaType, bytesOf(got)]).toEqual(['Meeting.md', 'text/markdown', expect.stringContaining('Kim wants the contract')])
    expect(await w.ask('replace-file', { file: '/Mia Member/Meeting.paper', content: w.file('x.md', 'x') })).toMatchObject(notSent('lives only in Dropbox'))
  })
  test('that cannot be done says why', async () => {
    expect(await w.ask('read-file', { file: YEAR })).toMatchObject(refused('"2026" is a folder and not a file'))
    expect(await w.ask('read-file', { file: '/' })).toMatchObject(refused('everything that the account sees'))
    await w.tell('delete', { item: FIRST })
    expect(await w.ask('read-file', { file: FIRST })).toMatchObject(refused('It can have been moved or deleted'))
    w.onTheWay(async ([, url], send) => {
      const answer = await send()
      return url.pathname.endsWith('/get_metadata') ? Response.json({ ...((await answer.json()) as object), size: 60 * 1024 * 1024 }) : answer
    })
    expect(await w.ask('read-file', { file: SECOND })).toMatchObject(refused('60 MB'))
  })
  test('gives what is there now, when somebody was faster than the second question', async () => {
    w.onTheWay(async ([, url], send) => {
      if (url.pathname.endsWith('/download')) await w.tell('put', { person: 'olivia', path: FIRST, text: 'Newer' })
      return send()
    })
    const got = await w.done('read-file', { file: FIRST })
    expect([bytesOf(got), (got as any).version, (got.output as any).size]).toEqual(['Newer', w.at(FIRST)!.rev, 5])
  })
  test('says who can open it: some people, the company, or everybody', async () => {
    const facts = async (file: string) => (await w.done('read-file-facts', { file })).output as any
    const about = ({ reach, people }: any) => [reach, people.map((one: any) => [one.who, one.may, one.isFromAbove]).sort()]
    expect(about(await facts(MINE))).toEqual(['people', [[MIA, 'own', false]]])
    expect(about(await facts(FIRST))).toEqual(['people', [['Everyone at Acme', 'change', true]]])
    expect(about(await facts('/Finance'))).toEqual(['people', [['Everyone at Acme', 'change', false]]])
    expect(about(await facts(YEAR))).toEqual(['people', [['Everyone at Acme', 'change', true]]])
    const shared = ['a_company', [['everybody in the company with the link', 'read', false], [EDDIE, 'read', true], [MIA, 'own', false]].sort()]
    expect(about(await facts('/Mia Member/Contracts/Kunde GmbH.txt'))).toEqual(shared)
    await w.tell('link', { item: '/Mia Member/Contracts', person: 'mia', audience: 'public', password: true })
    const open = await facts('/Mia Member/Contracts/Kunde GmbH.txt')
    expect([open.reach, open.people.map((one: any) => [one.who, one.isFromAbove])]).toEqual(['everybody_with_the_link', expect.arrayContaining([['everybody with the link and its password', true]])])
    // the links of others stay hidden, and one for nobody opens nothing
    w.as(EDDIE)
    expect((await facts(w.idOf('/Mia Member/Contracts/Kunde GmbH.txt'))).reach).toBe('people')
    w.as(MIA)
    await w.tell('link', { item: MINE, person: 'mia', audience: 'no_one' })
    expect((await facts(MINE)).reach).toBe('people')
  })
})

describe('putting a file there', () => {
  const put = (text = A, more: JsonObject = {}): JsonObject => ({ content: w.file('4713.pdf', text), folder: YEAR, ...more })
  test('is done once, wherever the line breaks', async () => {
    await w.broken('put-file', async () => put(), (output, where) => {
      expect([where, lying(YEAR), w.at(`${YEAR}/4713.pdf`)?.versions]).toEqual([where, ['4711.pdf', '4712.pdf', '4713.pdf'], 1])
      expect(output).toMatchObject({ file: w.idOf(`${YEAR}/4713.pdf`), name: '4713.pdf', path: `${YEAR}/4713.pdf`, link: 'https://www.dropbox.com/home/Finance/Invoices/2026?preview=4713.pdf' })
    })
  })
  test('also beside one with the same name', async () => {
    await w.broken('put-file', async () => {
      await w.tell('put', { person: 'mia', path: `${YEAR}/4713.pdf`, text: B })
      return put(A, { sameName: 'keep_both' })
    }, (output, where) => expect([where, lying(YEAR), output.name]).toEqual([where, ['4711.pdf', '4712.pdf', '4713 (1).pdf', '4713.pdf'], '4713 (1).pdf']))
  })
  test('a file of somebody else with this name is never taken for ours, not even with the same content', async () => {
    await w.tell('put', { person: 'olivia', path: `${YEAR}/4713.pdf`, text: A })
    expect(await w.ask('put-file', put())).toMatchObject(notSent('something with the name "4713.pdf" already'))
    await w.tell('delete', { item: `${YEAR}/4713.pdf` })
    // it came there while nobody knew whether ours had arrived
    expect(await w.lost('put-file', put(), () => w.tell('put', { person: 'olivia', path: `${YEAR}/4713.pdf`, text: A }), 'never arrives')).toMatchObject({ kind: 'not_sent' })
    expect(await w.lost('put-file', put(A, { name: '4714.pdf' }), () => w.tell('put', { person: 'olivia', path: `${YEAR}/4714.pdf`, text: B }), 'never arrives')).toMatchObject({ kind: 'not_sent' })
    expect([w.at(`${YEAR}/4713.pdf`), w.at(`${YEAR}/4714.pdf`)]).toMatchObject([{ by: OLIVIA, versions: 1 }, { by: OLIVIA, versions: 1 }])
  })
  test('one that comes between looking and putting is not written over', async () => {
    w.onTheWay(async ([, url], send) => {
      if (url.pathname.endsWith('/upload')) await w.tell('put', { person: 'olivia', path: `${YEAR}/4713.pdf`, text: A })
      return send()
    })
    expect(await w.ask('put-file', put())).toMatchObject({ kind: 'not_sent' })
    w.onTheWay((_, send) => send())
    expect(w.at(`${YEAR}/4713.pdf`)).toMatchObject({ by: OLIVIA, versions: 1 })
  })
  test('one that this account put there earlier is not the one of this run', async () => {
    await w.done('put-file', put())
    w.later(60_000)
    expect(await w.ask('put-file', put())).toMatchObject({ kind: 'not_sent' })
    expect(await w.lost('put-file', put(A, { sameName: 'keep_both' }), async () => {})).toMatchObject({ kind: 'done', output: { name: '4713 (1).pdf' } })
    expect(lying(YEAR)).toEqual(['4711.pdf', '4712.pdf', '4713 (1).pdf', '4713.pdf'])
  })
  test('without a folder it lies in the own one, and a folder that is gone is not made anew', async () => {
    expect(await w.out('put-file', { content: w.file('4713.pdf', A) })).toMatchObject({ path: '/Mia Member/4713.pdf' })
    expect(await w.ask('put-file', { content: w.file('4713.pdf', A), folder: '/Finance/Invoices/2027' })).toMatchObject(notSent('nothing at "/Finance/Invoices/2027"'))
    expect(await w.lost('put-file', put(), () => w.tell('delete', { item: YEAR }), 'never arrives')).toMatchObject({ kind: 'not_sent' })
    expect([w.at(YEAR), w.at('/Finance/Invoices/2027')]).toEqual([undefined, undefined])
    // where it lies by now
    await w.tell('folder', { path: '/Finance/Bills' })
    const folder = w.idOf('/Finance/Bills')
    expect(await w.lost('put-file', put(A, { folder }), () => w.tell('move', { item: '/Finance/Bills', to: '/Finance/Invoices/Bills' }))).toMatchObject({ kind: 'done', output: { path: '/Finance/Invoices/Bills/4713.pdf' } })
    expect(lying('/Finance/Invoices/Bills')).toEqual(['4713.pdf'])
  })
  test('what Dropbox would refuse, and what it refuses', async () => {
    for (const name of ['a/b.pdf', 'a\\b.pdf', '..', '.', 'x'.repeat(256)]) expect(await w.ask('put-file', put(A, { name }))).toMatchObject({ kind: 'not_sent' })
    expect((await w.out('put-file', put(A, { name: ' Größe "ß" & 你好 😀.pdf ' }))).name).toBe('Größe "ß" & 你好 😀.pdf')
    await w.tell('team', { full: true })
    expect(await w.ask('put-file', put(B))).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('insufficient_space') })
    await w.tell('team', { full: false })
    await w.tell('busy', { times: 9 })
    expect(await w.ask('put-file', put(B))).toMatchObject({ code: 'too_many_calls' })
    w.later(400_000)
    w.as(EDDIE)
    expect(await w.ask('put-file', put(B, { folder: '/Eddie Editor/Contracts' }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(lying(YEAR)).toEqual(['4711.pdf', '4712.pdf', 'Größe "ß" & 你好 😀.pdf'])
  })
  test('an empty file, and one of more than 4 MB, arrive as they are', async () => {
    await w.out('put-file', put('', { name: 'empty.txt' }))
    const large = new Uint8Array(9 * 1024 * 1024).map((_, at) => at % 251)
    const { size } = await w.out('put-file', { content: w.file('large.bin', large), folder: YEAR })
    expect([w.at(`${YEAR}/empty.txt`)?.size, size, Bun.hash((await w.done('read-file', { file: `${YEAR}/large.bin` }) as any).files[0].bytes)]).toEqual([0, large.length, Bun.hash(large)])
  })
})

describe('making a folder', () => {
  test('is done once, wherever the line breaks', async () => {
    await w.broken('make-folder', async () => ({ name: 'May', folder: '/Finance/Invoices' }), (output, where) => {
      expect([where, lying('/Finance/Invoices').filter((path) => path.startsWith('May'))]).toEqual([where, ['May']])
      expect(output).toMatchObject({ file: w.idOf('/Finance/Invoices/May'), kind: 'folder', link: 'https://www.dropbox.com/home/Finance/Invoices/May' })
    })
    await w.broken('make-folder', async () => ({ name: '2026', folder: '/Finance/Invoices', sameName: 'keep_both' }), (output, where) => expect([where, output.name, lying('/Finance/Invoices').filter((path) => path.startsWith('2026 ('))]).toEqual([where, '2026 (1)', ['2026 (1)']]))
  })
  test('that is there already, or where the account only reads, is refused', async () => {
    expect(await w.ask('make-folder', { name: '2026', folder: '/Finance/Invoices' })).toMatchObject(notSent('something with the name "2026" already'))
    w.as(EDDIE)
    expect(await w.ask('make-folder', { name: 'May', folder: '/Eddie Editor/Contracts' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.out('make-folder', { name: 'May' })).toMatchObject({ path: '/Eddie Editor/May' })
  })
})

describe('a new version', () => {
  test('is made once, wherever the line breaks, and the one before stays there', async () => {
    await w.broken('replace-file', async () => ({ file: FIRST, content: w.file('new.pdf', B) }), (output, where) => expect([where, w.at(FIRST)?.versions, output.file]).toEqual([where, 2, w.idOf(FIRST)]))
    expect(bytesOf(await w.done('read-file', { file: FIRST }))).toBe(B)
    expect(await w.done('replace-file', { file: FIRST, content: w.file('new.pdf', B) })).toMatchObject({ notes: ['It has this content already, so nothing was changed.'] })
    expect(w.at(FIRST)?.versions).toBe(2)
  })
  test('is not made over the one of somebody else', async () => {
    const { version } = (await w.done('read-file-facts', { file: FIRST })) as any
    await w.tell('put', { person: 'olivia', path: FIRST, text: 'Changed by Olivia' })
    const input = { file: FIRST, content: w.file('new.pdf', B) }
    expect(await w.ask('replace-file', input, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    // and not when somebody was faster while nobody knew whether ours had arrived, also with the same content
    expect(await w.lost('replace-file', input, () => w.tell('put', { person: 'olivia', path: FIRST, text: B }), 'never arrives')).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(w.at(FIRST)?.versions).toBe(3)
    // ours arrived, and somebody changed it after that
    expect(await w.lost('replace-file', { file: SECOND, content: w.file('new.pdf', B) }, () => w.tell('put', { person: 'olivia', path: SECOND, text: 'After ours' }))).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(w.at(SECOND)?.versions).toBe(3)
  })
  test('is not made, and nothing is deleted, when a colleague changes the file in the moment between looking and doing', async () => {
    for (const [action, input] of [['replace-file', { file: FIRST, content: w.file('new.pdf', B) }], ['trash-file', { file: FIRST }]] as const) {
      w.onTheWay(async ([, url], send) => {
        if (/upload|delete/.test(url.pathname)) await w.tell('put', { person: 'olivia', path: FIRST, text: `Changed by Olivia before ${action}` })
        return send()
      })
      expect([action, await w.ask(action, input)]).toMatchObject([action, { kind: 'refused', code: 'version_changed' }])
    }
    w.onTheWay((_, send) => send())
    expect(bytesOf(await w.done('read-file', { file: FIRST }))).toBe('Changed by Olivia before trash-file')
  })
  test('of a file that somebody has locked, or that the account may only read, is refused', async () => {
    await w.tell('lock', { item: FIRST, person: 'olivia' })
    expect(await w.ask('replace-file', { file: FIRST, content: w.file('new.pdf', B) })).toMatchObject({ kind: 'refused' })
    w.as(EDDIE)
    expect(await w.ask('replace-file', { file: w.idOf('/Mia Member/Contracts/Kunde GmbH.txt'), content: w.file('new.txt', B) })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect([w.at(FIRST)?.versions, w.at('/Mia Member/Contracts/Kunde GmbH.txt')?.versions]).toEqual([1, 1])
  })
})

describe('what was deleted', () => {
  test('goes once, and comes back once, wherever the line breaks', async () => {
    await w.broken('trash-file', async () => ({ file: FIRST }), (output, where) => expect([where, w.at(FIRST), output]).toMatchObject([where, undefined, { kind: 'file', name: '4711.pdf', path: FIRST }]))
    await w.broken('restore-file', async () => {
      const { file, path, kind } = await w.out('trash-file', { file: FIRST })
      return { file, path, kind }
    }, async (output, where) => expect([where, output.path, bytesOf(await w.done('read-file', { file: FIRST })).slice(0, 21)]).toEqual([where, FIRST, '%PDF-1.7 Invoice 4711']))
    await w.broken('restore-file', async () => {
      await w.tell('folder', { path: '/Finance/Empty' })
      const { path, kind } = await w.out('trash-file', { file: '/Finance/Empty' })
      return { path, kind }
    }, (output, where) => expect([where, output.kind, lying('/Finance').filter((path) => path.startsWith('Empty'))]).toEqual([where, 'folder', ['Empty']]))
  })
  test('is no folder with something in it, none that others have too, not everything at once, and no newer version', async () => {
    expect(await w.ask('trash-file', { file: '/Finance/Invoices' })).toMatchObject(notSent('has something in it'))
    expect(await w.ask('trash-file', { file: '/' })).toMatchObject(notSent('everything that the account sees'))
    await w.tell('folder', { path: '/Mia Member/Empty' })
    await w.tell('share', { item: '/Mia Member/Empty', person: 'olivia', may: 'viewer' })
    expect(await w.ask('trash-file', { file: '/Mia Member/Empty' })).toMatchObject(notSent('Others have the folder "Empty" too'))
    const version = w.at(FIRST)!.rev!
    await w.tell('put', { person: 'olivia', path: FIRST, text: 'Changed by Olivia' })
    expect(await w.ask('trash-file', { file: FIRST }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect([w.at(FIRST)?.versions, w.at('/Mia Member/Empty')?.type]).toEqual([2, 'folder'])
    // somebody has put something into it while nobody knew whether it was deleted
    await w.tell('folder', { path: '/Finance/Empty' })
    expect(await w.lost('trash-file', { file: '/Finance/Empty' }, () => w.tell('put', { person: 'olivia', path: '/Finance/Empty/New.txt', text: 'x' }), 'never arrives')).toMatchObject(notSent('has something in it'))
  })
  test('comes back only as itself', async () => {
    expect(await w.done('restore-file', { path: FIRST })).toMatchObject({ notes: ['It was not deleted, or it is there again.'] })
    const { file, path } = await w.out('trash-file', { file: FIRST })
    // another one was there after it, and was deleted too
    await w.tell('put', { person: 'olivia', path: FIRST, text: 'Another one' })
    expect(await w.ask('restore-file', { file, path })).toMatchObject(notSent('Something else has this name'))
    await w.tell('delete', { item: FIRST })
    await w.out('restore-file', { file, path })
    expect(bytesOf(await w.done('read-file', { file: FIRST })).slice(0, 21)).toBe('%PDF-1.7 Invoice 4711')
    expect(await w.ask('restore-file', { path: `${YEAR}/4999.pdf` })).toMatchObject(notSent('no deleted file at'))
    expect(await w.ask('restore-file', { path: w.idOf(SECOND) })).toMatchObject(notSent('Say with "path" where it was'))
    await w.done('trash-file', { file: SECOND })
    w.later(200 * 86_400_000)
    w.as(MIA)
    expect(await w.ask('restore-file', { path: SECOND })).toMatchObject({ kind: 'not_sent' })
  })
})

describe('sharing', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test', 'northwind.test'] } } })
  const rights = (path = MINE) => w.at(path)!.members.map(({ who, may }) => [who, may])
  const mailsTo = (who: string) => w.state().mails.filter(({ to }) => to === who).length
  test('gives a right to a file once and one mail, wherever the line breaks, and taking it back takes only that one', async () => {
    let last: JsonObject = {}
    await w.broken('share-file', async () => ({ file: MINE, mail: VICTOR, may: 'read' }), (output, where) => {
      expect([where, rights(), mailsTo(VICTOR), output.permission]).toEqual([where, [[VICTOR, 'viewer']], 1, VICTOR])
      last = output
    })
    await w.done('unshare-file', { file: last.file!, permission: last.permission! })
    expect(rights()).toEqual([])
    expect((await w.done('unshare-file', { file: last.file!, permission: last.permission! })).notes).toEqual(['This right was not there any more.'])
    expect(await w.ask('unshare-file', { file: MINE, mail: OTTO })).toMatchObject(notSent('no right of their own'))
    expect(await w.ask('unshare-file', { file: MINE })).toMatchObject(notSent('Say from whom'))
    for (const input of [{ permission: 'owner' }, { mail: MIA }]) expect(await w.ask('unshare-file', { file: MINE, ...input })).toMatchObject(notSent('the owner'))
    expect(await w.ask('unshare-file', { file: '/Mia Member/Contracts/Kunde GmbH.txt', mail: EDDIE })).toMatchObject(notSent('through a folder above'))
    const [{ permission }] = (await w.out('read-file-facts', { file: '/Finance' })).people
    expect(await w.ask('unshare-file', { file: '/Finance', permission })).toMatchObject(notSent('a group of the team'))
  })
  test('gives a right to a folder once, wherever the line breaks, also when Dropbox takes its time', async () => {
    for (const slow of [false, true]) {
      await w.broken('share-file', async () => {
        await w.tell('team', { slow })
        await w.tell('folder', { path: '/Mia Member/Offers' })
        return { file: '/Mia Member/Offers', mail: OTTO, may: 'change' }
      }, (output, where) => expect([where, rights('/Mia Member/Offers'), mailsTo(OTTO), output]).toEqual([where, [[MIA, 'owner'], [OTTO, 'editor']], 1, { file: w.idOf('/Mia Member/Offers'), kind: 'folder', permission: OTTO }]))
      await w.broken('unshare-file', async () => {
        await w.tell('team', { slow })
        await w.tell('folder', { path: '/Mia Member/Offers' })
        const { file, permission } = await w.out('share-file', { file: '/Mia Member/Offers', mail: OTTO, may: 'change' })
        return { file, permission }
      }, (_, where) => expect([where, rights('/Mia Member/Offers')]).toEqual([where, [[MIA, 'owner']]]))
    }
  }, 120_000)
  test('is taken back once, wherever the line breaks', async () => {
    await w.broken('unshare-file', async () => {
      await w.done('share-file', { file: MINE, mail: VICTOR, may: 'read' })
      return { file: MINE, mail: VICTOR }
    }, (_, where) => expect([where, rights()]).toEqual([where, []]))
  })
  test('with somebody who had the right before changes nothing, and nobody can take that away with it', async () => {
    const contract = '/Mia Member/Contracts/Kunde GmbH.txt'
    const { output, notes } = await w.done('share-file', { file: contract, mail: EDDIE.toUpperCase(), may: 'read' })
    expect([output, notes]).toEqual([{ file: w.idOf(contract), kind: 'file' }, ['They had this right before, so nothing was changed.']])
    expect(await w.done('share-file', { file: contract, mail: MIA, may: 'change' })).toMatchObject({ notes: ['They had this right before, so nothing was changed.'] })
    await w.done('share-file', { file: contract, mail: VICTOR, may: 'read' })
    expect(await w.ask('share-file', { file: contract, mail: VICTOR, may: 'change' })).toMatchObject(notSent('They may only read it so far.'))
    // more than they have through the folder above
    await w.done('share-file', { file: contract, mail: EDDIE, may: 'change' })
    expect(rights(contract).sort()).toEqual([[EDDIE, 'editor'], [VICTOR, 'viewer']].sort())
    // somebody else gave them the right while nobody knew whether ours had arrived
    expect(await w.lost('share-file', { file: MINE, mail: VICTOR, may: 'read' }, () => w.tell('share', { item: MINE, person: 'victor', may: 'viewer' }), 'never arrives')).toMatchObject({ kind: 'done' })
    expect(rights()).toEqual([[VICTOR, 'viewer']])
  })
  test('goes only to the domains of the settings, and outside only when the team allows it', async () => {
    expect((await w.ask('share-file', { file: MINE, mail: 'x@evil.test', may: 'read' })).kind).toBe('not_sent')
    expect((await w.done('share-file', { file: MINE, mail: 'new@northwind.test', may: 'read' })).output).toMatchObject({ permission: 'new@northwind.test' })
    await w.tell('team', { outside: false })
    await w.tell('folder', { path: '/Mia Member/Offers' })
    expect(await w.ask('share-file', { file: MINE, mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect(await w.ask('share-file', { file: '/Mia Member/Offers', mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('cant_share_outside_team') })
    delete w.settings.only
    expect((await w.ask('share-file', { file: MINE, mail: VICTOR, may: 'read' })).kind).toBe('not_sent')
    expect([rights(), rights('/Mia Member/Offers')]).toEqual([[['new@northwind.test', 'viewer']], [[MIA, 'owner']]])
  })
  test('of a folder of the team, or of one that the account may only read, is refused', async () => {
    expect(await w.ask('share-file', { file: '/Finance', mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused' })
    w.as(EDDIE)
    expect(await w.ask('share-file', { file: w.idOf('/Mia Member/Contracts/Kunde GmbH.txt'), mail: VICTOR, may: 'read' })).toMatchObject({ kind: 'refused' })
    expect([mailsTo(OTTO), mailsTo(VICTOR)]).toEqual([0, 0])
  })
  const linksOf = (item: string) => w.state().links.filter((one) => one.item === item).map(({ audience }) => audience)
  test('with the company is a link that nobody outside can use, and that can be taken back', async () => {
    let last: JsonObject = {}
    await w.broken('share-file-with-company', async () => ({ file: MINE }), (output, where) => {
      expect([where, linksOf(MINE), output.permission]).toEqual([where, ['team'], output.link])
      last = output
    })
    expect(await w.done('share-file-with-company', { file: MINE })).toMatchObject({ notes: ['It has such a link already, so nothing was changed.'] })
    await w.done('unshare-file', { file: last.file!, permission: last.permission! })
    expect(linksOf(MINE)).toEqual([])
    await w.broken('unshare-file', async () => {
      const { file, permission } = await w.out('share-file-with-company', { file: MINE })
      return { file, permission }
    }, (_, where) => expect([where, linksOf(MINE)]).toEqual([where, []]))
    // the link of another file is not taken away with this one
    const { permission } = await w.out('share-file-with-company', { file: SECOND })
    expect(await w.done('unshare-file', { file: MINE, permission })).toMatchObject({ notes: ['This right was not there any more.'] })
    expect(linksOf(SECOND)).toEqual(['team'])
  })
  test('with the company opens a link that was for fewer people, and taking it back closes it again', async () => {
    for (const before of ['no_one', 'members']) {
      await w.broken('share-file-with-company', async () => {
        await w.tell('link', { item: SECOND, person: 'mia', audience: before })
        return { file: SECOND }
      }, async (output, where) => {
        expect([where, linksOf(SECOND)]).toEqual([where, ['team']])
        await w.done('unshare-file', { file: output.file, permission: output.permission })
        expect([where, linksOf(SECOND)]).toEqual([where, [before]])
      })
    }
  })
  test('with the company says when the settings of the team hold it to fewer, when more have it, and what only a person changes', async () => {
    await w.tell('team', { team_links: false })
    const held = await w.ask('share-file-with-company', { file: MINE })
    expect(held.kind === 'done' ? held.notes : [held.kind]).not.toEqual([])
    await w.tell('team', { team_links: true })
    await w.tell('link', { item: SECOND, person: 'mia', audience: 'public' })
    expect(await w.done('share-file-with-company', { file: SECOND })).toMatchObject({ notes: [expect.stringContaining('also outside the company')] })
    await w.tell('link', { item: FIRST, person: 'mia', audience: 'no_one', password: true })
    expect(await w.ask('share-file-with-company', { file: FIRST })).toMatchObject(notSent('a link with a password'))
    w.as(OTTO)
    await w.tell('put', { person: 'otto', path: '/Otto Northwind/Offer.txt', text: 'x' })
    expect(await w.ask('share-file-with-company', { file: '/Offer.txt' })).toMatchObject(notSent('belongs to no team'))
    expect([linksOf(SECOND), linksOf('/Otto Northwind/Offer.txt')]).toEqual([['public'], []])
  })
})

describe('signing in', () => {
  test('an account outside a team asks without the root of a team, and one in a team always names it', async () => {
    const roots: Array<string | null> = []
    w.onTheWay(([, , init], send) => { roots.push(new Headers(init.headers).get('dropbox-api-path-root')); return send() })
    await w.out('find-files', { folder: YEAR })
    w.as(OTTO)
    await w.out('find-files')
    expect(roots).toEqual([null, expect.stringMatching(/^\{"\.tag":"root","root":"\d+"\}$/), null, null])
  })
  test('a person who agreed only to reading changes nothing, and hears which right is missing', async () => {
    w.as(MIA, 'account_info.read files.metadata.read')
    expect(await w.ask('make-folder', { name: 'May' })).toMatchObject({ kind: 'not_sent', code: 'right_missing', message: expect.stringContaining('Edit the content of files') })
    expect(lying('/Mia Member')).not.toContain('May')
  })
  test('an account that is taken away is asked for a new sign-in', async () => {
    await w.tell('expire_tokens', {}).catch(() => undefined)
    await w.tell('revoke', { person: 'mia' }).catch(() => undefined)
    const heardOf = heard()
    expect(await w.ask('find-files')).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    expect(heardOf.length).toBeLessThanOrEqual(1)
  })
})
