/** Files at the made-up Box: found and read as far as the account sees them, put there once although answers get lost, and shared only as far as somebody allowed it. */
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { boxWorld, EDDIE, MIA, OLIVIA, OTTO, VICTOR } from './box-world.ts'

// a line that breaks is tried again after a pause
setDefaultTimeout(30_000)
const w = boxWorld()
const PROGRAM = 'AutomationUser_2001_aBcDeF@boxdevedition.test'
const bytesOf = (outcome: any): string => new TextDecoder().decode(outcome.files[0].bytes)
const lying = () => w.state().items.filter(({ trashed }) => !trashed).map(({ path }) => path).sort()
const inYear = () => lying().filter((path) => path.startsWith('Invoices/2026/')).map((path) => path.slice('Invoices/2026/'.length))
const refused = (message: string) => ({ kind: 'refused', message: expect.stringContaining(message) })
const notSent = (message: string) => ({ kind: 'not_sent', message: expect.stringContaining(message) })
const [A, B] = ['%PDF-1.7 one', '%PDF-1.7 two']

describe('finding', () => {
  test('without words it is one folder, with files of more than one kind in it, and what lies there now', async () => {
    const folder = w.idOf('Invoices')
    expect((await w.out('find-files', { folder })).map((one: any) => [one.name, one.kind, one.size === null]).sort()).toEqual([['2026', 'folder', true], ['How we file invoices.txt', 'file', false]])
    expect((await w.out('find-files', { folder, kind: 'folder' })).map((one: any) => one.name)).toEqual(['2026'])
    // the program sees no more than what somebody has shared with it
    expect((await w.out('find-files')).map((one: any) => one.name)).toEqual(['Invoices'])
    await w.tell('bin', { item: 'Invoices/2026/4712.pdf' })
    expect((await w.out('find-files', { folder: `https://acme.app.box.com/folder/${w.idOf('Invoices/2026')}?s=1` })).map((one: any) => one.path)).toEqual(['Invoices/2026/4711.pdf'])
  })
  test('gives a link to somewhere else as what it is, and opens nothing with it', async () => {
    w.as(MIA)
    const [link] = (await w.out('find-files', { folder: w.idOf('Contracts') })).filter((one: any) => one.kind === 'link')
    expect(link).toMatchObject({ name: 'Price list', size: null, link: expect.stringContaining('/web_link/') })
    expect(await w.ask('read-file', { file: link.file })).toMatchObject(refused('no file with the number'))
  })
  test('with words it is what stands in the files too, below a folder and since a time', async () => {
    const names = async (words: string) => (await w.out('find-files', { words })).map((one: any) => one.name).sort()
    // each word has to be there, and none of them is a sign of the search, also not one that has its quote only on one side
    expect([await names('invoice kunde'), await names('Invoice Kunde Northwind'), await names('Invoice NOT Kunde'), await names('Kunde OR Northwind')]).toEqual([['4711.pdf'], [], [], []])
    expect([await names('"Kunde GmbH"'), await names('"GmbH Kunde"'), await names('GmbH "Kunde'), await names('"" kunde')]).toEqual([['4711.pdf'], [], ['4711.pdf'], ['4711.pdf']])
    const found = await w.out('find-files', { words: '4711', folder: w.idOf('Invoices') })
    expect(found.map((one: any) => one.name)).toEqual(['4711.pdf'])
    w.later(3_600_000)
    expect(await w.out('find-files', { words: '4711', since: '2027-03-22T09:30:00Z' })).toEqual([])
    expect(await w.out('find-files', { folder: w.idOf('Invoices/2026'), since: '2027-03-22T09:30:00Z' })).toEqual([])
    expect(await w.ask('find-files', { words: ' " ' })).toMatchObject(refused('nothing in it'))
    expect(await w.ask('find-files', { words: 'x', since: 'yesterday' })).toMatchObject({ kind: 'refused' })
  })
  test('goes through all pages of a large folder', async () => {
    const { id: folder } = await w.tell('folder', { person: 'olivia', name: 'Many', folder: 'Invoices' })
    for (let at = 0; at < 1_050; at++) await w.tell('put', { person: 'olivia', folder: 'Invoices/Many', name: `${at}.txt`, text: 'x' })
    await w.tell('folder', { person: 'olivia', name: 'The last one', folder: 'Invoices/Many' })
    const { operation } = w.callOf('find-files', {}).call
    const found = await w.done('find-files', { folder }, { operation: { ...operation, limit: 1_000 } as never })
    expect([new Set((found.output as any[]).map((one) => one.file)).size, found.more]).toEqual([1_000, true])
    // it stands on the second page
    expect((await w.out('find-files', { folder, kind: 'folder' })).map((one: any) => one.name)).toEqual(['The last one'])
    // the search gives 200 at once
    expect((await w.out('find-files', { words: 'x', folder }, { operation: { ...operation, limit: 450 } as never })).length).toBe(450)
  }, 60_000)
  test('says of a folder that nobody shared with it, and of a number that is none, what to do', async () => {
    await w.tell('folder', { person: 'mia', name: 'Private' })
    expect(await w.ask('find-files', { folder: w.idOf('Private') })).toMatchObject(refused('nobody has shared it with this account'))
    expect(await w.ask('find-files', { folder: '12/../34' })).toMatchObject(refused('no number of a folder'))
    expect(await w.ask('find-files', { folder: 'https://app.box.com/file/1' })).toMatchObject(refused('address of a file and not of a folder'))
    expect(await w.ask('find-files', { folder: 'https://app.box.com.evil.test/folder/1' })).toMatchObject(refused('no number of a folder'))
  })
})

describe('reading', () => {
  test('gives the bytes, with the kind that the name says, and with a right of a reader too', async () => {
    const file = w.idOf('Invoices/2026/4711.pdf')
    w.as(VICTOR)
    expect(await w.ask('read-file', { file })).toMatchObject(refused('nobody has shared it with this account'))
    w.as(EDDIE)
    const got = await w.done('read-file', { file })
    expect([bytesOf(got).slice(0, 4), (got as any).files[0].mediaType, (got as any).version]).toEqual(['%PDF', 'application/pdf', '0'])
  })
  test('that cannot be done says why', async () => {
    const file = w.idOf('Invoices/2026/4711.pdf')
    await w.tell('not_ready', { item: 'Invoices/2026/4711.pdf', times: 1 })
    expect(await w.ask('read-file', { file })).toMatchObject({ kind: 'refused', code: 'still_at_work', message: expect.stringContaining('still working on it') })
    expect((await w.done('read-file', { file })).kind).toBe('done')
    await w.tell('bin', { item: 'Invoices/2026/4711.pdf' })
    expect(await w.ask('read-file', { file })).toMatchObject(refused('It can lie in the bin'))
    // the number of a folder is no number of a file
    expect(await w.ask('read-file', { file: w.idOf('Invoices/2026') })).toMatchObject({ kind: 'refused' })
    w.onTheWay(async ([, url], send) => {
      const answer = await send()
      return url.pathname.includes('/files/') ? Response.json({ ...((await answer.json()) as object), size: 120 * 1024 * 1024 }) : answer
    })
    expect(await w.ask('read-file', { file: w.idOf('Invoices/2026/4712.pdf') })).toMatchObject(refused('has 120 MB, and a case takes at most 100 MB'))
  })
  test('says who can open it: some people, the company, or everybody', async () => {
    const file = w.idOf('Invoices/2026/4711.pdf')
    const facts = await w.out('read-file-facts', { file })
    expect([facts.reach, facts.people.map((one: any) => [one.who, one.may, one.isFromAbove]).sort()]).toEqual(['people', [[OLIVIA, 'own', false], [PROGRAM, 'change', true], [EDDIE, 'read', true], [MIA, 'change', true]].sort()])
    await w.tell('link', { item: 'Invoices/2026/4711.pdf', access: 'company' })
    expect((await w.out('read-file-facts', { file })).reach).toBe('a_company')
    await w.tell('link', { item: 'Invoices/2026/4711.pdf', access: 'open' })
    const open = await w.out('read-file-facts', { file })
    expect([open.reach, open.people.map((one: any) => one.who)]).toEqual(['everybody_with_the_link', expect.arrayContaining(['everybody with the link'])])
    // whoever only reads does not see who else can
    w.as(EDDIE)
    await w.tell('link', { item: 'Invoices/2026/4711.pdf', access: 'collaborators' })
    const seen = await w.done('read-file-facts', { file })
    expect([(seen.output as any).reach, seen.notes]).toEqual(['unknown', ['This account may not see who else can open it.']])
  })
  test('of a file that somebody shared alone, says that others can have it through a folder', async () => {
    await w.tell('share', { item: 'Kunde GmbH.txt', person: 'program', role: 'co-owner' })
    const alone = await w.done('read-file-facts', { file: w.idOf('Contracts/Kunde GmbH.txt') })
    expect([(alone.output as any).path, (alone.output as any).folder, alone.notes]).toEqual(['Kunde GmbH.txt', '0', [expect.stringContaining('a folder that this account does not see')]])
    // its own ones lie where they lie
    w.as(MIA)
    expect((await w.done('read-file-facts', { file: w.idOf('Notes.txt') })).notes).toEqual([])
  })
})

describe('putting a file there', () => {
  const put = (text = A, more: JsonObject = {}): JsonObject => ({ content: w.file('4713.pdf', text), folder: w.idOf('Invoices/2026'), ...more })
  test('is done once, wherever the line breaks', async () => {
    expect(await w.broken('put-file', async () => put(), (output, where) => {
      expect([where, inYear(), w.at('Invoices/2026/4713.pdf')?.versions]).toEqual([where, ['4711.pdf', '4712.pdf', '4713.pdf'], 1])
      expect(output).toMatchObject({ file: w.idOf('Invoices/2026/4713.pdf'), name: '4713.pdf', path: 'Invoices/2026/4713.pdf', changedBy: PROGRAM })
    })).toBe(4)
  })
  test('also beside one with the same name', async () => {
    await w.broken('put-file', async () => {
      await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4713.pdf', text: B })
      return put(A, { sameName: 'keep_both' })
    }, (output, where) => expect([where, inYear(), output.name]).toEqual([where, ['4711.pdf', '4712.pdf', '4713 1.pdf', '4713.pdf'], '4713 1.pdf']))
  })
  test('a file of somebody else with this name is never taken for ours, not even with the same content', async () => {
    await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4713.pdf', text: A })
    expect(await w.ask('put-file', put())).toMatchObject(notSent('something with the name "4713.pdf" already'))
    await w.tell('bin', { item: 'Invoices/2026/4713.pdf' })
    // it came there while nobody knew whether ours had arrived
    expect(await w.lost('put-file', put(), () => w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4713.pdf', text: A }), 'never arrives')).toMatchObject({ kind: 'not_sent' })
    expect(w.at('Invoices/2026/4713.pdf')).toMatchObject({ by: MIA, versions: 1 })
  })
  test('one that this account put there earlier is not the one of this run', async () => {
    await w.done('put-file', put())
    w.later(60_000)
    expect(await w.ask('put-file', put())).toMatchObject({ kind: 'not_sent' })
    expect(await w.lost('put-file', put(A, { sameName: 'keep_both' }), async () => {})).toMatchObject({ kind: 'done', output: { name: '4713 1.pdf' } })
    expect(inYear()).toEqual(['4711.pdf', '4712.pdf', '4713 1.pdf', '4713.pdf'])
  })
  test('a folder with this name is in the way too', async () => {
    await w.tell('folder', { person: 'mia', folder: 'Invoices/2026', name: '4713.pdf' })
    expect(await w.ask('put-file', put())).toMatchObject({ kind: 'not_sent' })
    expect(await w.out('put-file', put(A, { sameName: 'keep_both' }))).toMatchObject({ name: '4713 1.pdf', kind: 'file' })
  })
  test('a name that is just being taken, and a folder on its way, are asked again and are no refusal', async () => {
    await w.tell('busy', { name: '4713.pdf' })
    expect((await w.ask('put-file', put())).kind).toBe('not_known')
    await w.tell('busy', { folder: 'Invoices/2026' })
    w.later(120_000)
    expect(await w.ask('put-file', put())).toMatchObject({ code: 'in_use' })
    expect(inYear()).toEqual(['4711.pdf', '4712.pdf'])
  })
  test('what Box would refuse, and what it refuses', async () => {
    for (const name of ['a/b.pdf', 'a\\b.pdf', '..', '.', 'x'.repeat(256)]) expect(await w.ask('put-file', put(A, { name }))).toMatchObject({ kind: 'not_sent' })
    expect((await w.out('put-file', put(A, { name: ' Größe "ß" & 你好.pdf ' }))).name).toBe('Größe "ß" & 你好.pdf')
    expect(await w.ask('put-file', { ...put(), folder: '99' })).toMatchObject(notSent('no folder with the number 99'))
    await w.tell('company', { full: true })
    expect(await w.ask('put-file', put(B))).toMatchObject({ kind: 'refused', code: 'server_refused' })
  })
  test('another run of ours with the same name and other content was faster, and its file is not taken for this one', async () => {
    const other = w.callOf('put-file', put(B)).call
    expect(await w.lost('put-file', put(A), () => w.connector.write(other), 'never arrives')).toMatchObject({ kind: 'not_sent' })
    expect(bytesOf(await w.done('read-file', { file: w.idOf('Invoices/2026/4713.pdf') }))).toBe(B)
  })
  test('an empty file, and one whose text looks like the end of an upload, arrive as they are', async () => {
    await w.out('put-file', put('', { name: 'empty.txt' }))
    const odd = '\r\n--nexgile-0\r\nContent-Disposition: form-data; name="attributes"\r\n\r\n{"name":"evil"}\r\n--nexgile-0--\r\n'
    const { file } = await w.out('put-file', put(odd, { name: 'odd.txt' }))
    expect([bytesOf(await w.done('read-file', { file })), w.at('Invoices/2026/evil')]).toEqual([odd, undefined])
  })
})

describe('making a folder', () => {
  test('is done once, wherever the line breaks', async () => {
    await w.broken('make-folder', async () => ({ name: 'May', folder: w.idOf('Invoices') }), (output, where) => {
      expect([where, lying().filter((path) => path.startsWith('Invoices/May'))]).toEqual([where, ['Invoices/May']])
      expect(output).toMatchObject({ file: w.idOf('Invoices/May'), kind: 'folder' })
    })
  })
  test('in a folder where the account only reads is not allowed', async () => {
    w.as(EDDIE)
    expect(await w.ask('make-folder', { name: 'May', folder: w.idOf('Invoices') })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    // without a folder it lies in what the account has for itself
    w.as(MIA)
    expect(await w.out('make-folder', { name: 'May' })).toMatchObject({ path: 'May', folder: '0' })
  })
})

describe('a new version', () => {
  const path = 'Invoices/2026/4711.pdf'
  test('is made once, wherever the line breaks, and the one before stays there', async () => {
    await w.broken('replace-file', async () => ({ file: w.idOf(path), content: w.file('new.pdf', B) }), (output, where) => {
      expect([where, w.at(path)?.versions, output.file]).toEqual([where, 2, w.idOf(path)])
    })
    expect(bytesOf(await w.done('read-file', { file: w.idOf(path) }))).toBe(B)
  })
  test('is not made over the one of somebody else', async () => {
    const file = w.idOf(path)
    const { version } = (await w.done('read-file-facts', { file })) as any
    await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4711.pdf', text: 'Changed by Mia' })
    expect(await w.ask('replace-file', { file, content: w.file('new.pdf', B) }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    // and not when somebody was faster while nobody knew whether ours had arrived, also with the same content
    const input = { file, content: w.file('new.pdf', B) }
    expect(await w.lost('replace-file', input, () => w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4711.pdf', text: B }), 'never arrives')).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(w.at(path)?.versions).toBe(3)
  })
  test('is not made, and nothing goes into the bin, when a colleague changes the file in the moment between looking and doing', async () => {
    const file = w.idOf(path)
    for (const [action, input] of [['replace-file', { file, content: w.file('new.pdf', B) }], ['trash-file', { file }]] as const) {
      w.onTheWay(async ([method], send) => {
        if (method !== 'GET') await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4711.pdf', text: `Changed by Mia before ${action}` })
        return send()
      })
      expect(await w.ask(action, input)).toMatchObject({ kind: 'refused', code: 'version_changed' })
    }
    w.onTheWay((_, send) => send())
    expect(bytesOf(await w.done('read-file', { file }))).toBe('Changed by Mia before trash-file')
  })
  test('of a file that somebody has locked waits for them, and nothing is changed', async () => {
    await w.tell('lock', { item: path, person: 'mia' })
    expect(await w.ask('replace-file', { file: w.idOf(path), content: w.file('new.pdf', B) })).toMatchObject({ kind: 'refused', code: 'in_use', message: expect.stringContaining('item locked') })
    expect(w.at(path)?.versions).toBe(1)
  })
})

describe('the bin', () => {
  test('takes a file once, and gives it back once, wherever the line breaks', async () => {
    const path = 'Invoices/2026/4711.pdf'
    let file = ''
    await w.broken('trash-file', async () => ({ file: (file = w.idOf(path)) }), (output, where) => expect([where, w.at(path), output]).toEqual([where, undefined, { file, kind: 'file', name: '4711.pdf' }]))
    await w.broken('restore-file', async () => {
      const input = { file: w.idOf(path) }
      await w.done('trash-file', input)
      return input
    }, (output, where) => expect([where, output.path]).toEqual([where, path]))
  })
  test('does not take a folder with something in it, everything at once, or a newer version', async () => {
    expect(await w.ask('trash-file', { file: w.idOf('Invoices'), kind: 'folder' })).toMatchObject({ kind: 'refused' })
    expect(await w.ask('trash-file', { file: '0', kind: 'folder' })).toMatchObject(notSent('everything that the account has'))
    const file = w.idOf('Invoices/2026/4711.pdf')
    await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4711.pdf', text: 'Changed by Mia' })
    expect(await w.ask('trash-file', { file }, { expectVersion: '0' })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(w.at('Invoices/2026/4711.pdf')?.versions).toBe(2)
  })
  test('gives nothing back that is gone, that was never in it, or whose name is taken', async () => {
    const [first, second] = [w.idOf('Invoices/2026/4711.pdf'), w.idOf('Invoices/2026/4712.pdf')]
    expect(await w.done('restore-file', { file: first })).toMatchObject({ notes: ['It was not in the bin.'] })
    await w.done('trash-file', { file: first })
    await w.tell('put', { person: 'mia', folder: 'Invoices/2026', name: '4711.pdf', text: 'Another one' })
    expect(await w.ask('restore-file', { file: first })).toMatchObject(notSent('something else has this name by now'))
    await w.tell('bin', { keeps: false })
    await w.done('trash-file', { file: second })
    expect(await w.ask('restore-file', { file: second })).toMatchObject(notSent('no file with the number'))
  })
})

describe('sharing', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test', 'northwind.test'] } } })
  const path = 'Invoices/2026/4711.pdf'
  const rights = () => w.state().shares.filter(({ item }) => item === '4711.pdf').map(({ who, role }) => [who, role])
  test('gives a right once and one mail, wherever the line breaks, and taking it back takes only that one', async () => {
    let last: JsonObject = {}
    await w.broken('share-file', async () => ({ file: w.idOf(path), mail: VICTOR, may: 'read' }), (output, where) => {
      expect([where, rights(), w.state().mails.filter(({ to }) => to === VICTOR).length, typeof output.permission]).toEqual([where, [[VICTOR, 'viewer']], 1, 'string'])
      last = output
    })
    await w.done('unshare-file', last)
    expect(rights()).toEqual([])
    expect((await w.done('unshare-file', last)).notes).toEqual(['This right was not there any more.'])
    // what somebody has through the folder above stays
    expect((await w.out('read-file-facts', { file: w.idOf(path) })).people.map((one: any) => one.who)).toContain(MIA)
    expect(await w.ask('unshare-file', { file: w.idOf(path), mail: MIA })).toMatchObject(notSent('through a folder above'))
    expect(await w.ask('unshare-file', { file: w.idOf(path), mail: OTTO })).toMatchObject(notSent('no right of their own'))
    expect(await w.ask('unshare-file', { file: w.idOf(path) })).toMatchObject(notSent('Say from whom'))
    expect(await w.ask('unshare-file', { file: w.idOf(path), permission: 'owner' })).toMatchObject(notSent('the right of the owner'))
  })
  test('is taken back once, wherever the line breaks', async () => {
    await w.broken('unshare-file', async () => {
      await w.done('share-file', { file: w.idOf(path), mail: VICTOR, may: 'read' })
      return { file: w.idOf(path), mail: VICTOR }
    }, (_, where) => expect([where, rights()]).toEqual([where, []]))
    // of a folder that got its right from the one above, nothing is taken away there
    expect(await w.ask('unshare-file', { file: w.idOf('Invoices/2026'), kind: 'folder', mail: MIA })).toMatchObject(notSent('through a folder above'))
    expect(w.state().shares.map(({ who }) => who)).toContain(MIA)
    await w.broken('unshare-file', async () => ({ file: w.idOf(path), permission: (await w.out('share-file', { file: w.idOf(path), mail: VICTOR, may: 'read' })).permission }), (_, where) => expect([where, rights()]).toEqual([where, []]))
  })
  test('with somebody who had the right before changes nothing, and nobody can take that away with it', async () => {
    const { output, notes } = await w.done('share-file', { file: w.idOf(path), mail: MIA.toUpperCase(), may: 'read' })
    expect([output, notes]).toEqual([{ file: w.idOf(path), kind: 'file' }, ['They had this right before, so nothing was changed.']])
    expect(await w.done('share-file', { file: w.idOf(path), mail: OLIVIA, may: 'change' })).toMatchObject({ notes: ['They had this right before, so nothing was changed.'] })
    await w.done('share-file', { file: w.idOf(path), mail: VICTOR, may: 'read' })
    expect(await w.ask('share-file', { file: w.idOf(path), mail: VICTOR, may: 'change' })).toMatchObject(notSent('They may only read it so far.'))
    // more than they have through the folder above
    await w.done('share-file', { file: w.idOf(path), mail: EDDIE, may: 'change' })
    expect(rights().sort()).toEqual([[EDDIE, 'editor'], [VICTOR, 'viewer']].sort())
  })
  test('goes only to the domains of the settings, and outside only when the company allows it', async () => {
    expect((await w.ask('share-file', { file: w.idOf(path), mail: 'x@evil.test', may: 'read' })).kind).toBe('not_sent')
    expect(await w.done('share-file', { file: w.idOf(path), mail: 'new@northwind.test', may: 'read' })).toMatchObject({ notes: [expect.stringContaining('The right waits for them.')] })
    await w.tell('company', { outside: false })
    expect(await w.ask('share-file', { file: w.idOf(path), mail: 'eva@northwind.test', may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
    delete w.settings.only
    expect((await w.ask('share-file', { file: w.idOf(path), mail: VICTOR, may: 'read' })).kind).toBe('not_sent')
    expect(rights()).toEqual([['new@northwind.test', 'viewer']])
  })
  test('with the company is a link that nobody outside can use, and that can be taken back', async () => {
    let last: JsonObject = {}
    await w.broken('share-file-with-company', async () => ({ file: w.idOf(path) }), (output, where) => {
      expect([where, w.at(path)?.link?.access, output.permission]).toEqual([where, 'company', 'link'])
      last = output
    })
    expect(await w.done('share-file-with-company', { file: w.idOf(path) })).toMatchObject({ notes: ['It has such a link already, so nothing was changed.'] })
    await w.done('unshare-file', { file: last.file!, permission: last.permission! })
    expect(w.at(path)?.link).toBeNull()
    // one for those who are invited was there before, and is there again afterwards
    await w.tell('link', { item: path, access: 'collaborators' })
    const { file, permission } = await w.out('share-file-with-company', { file: w.idOf(path) })
    await w.done('unshare-file', { file, permission })
    expect(w.at(path)?.link?.access).toBe('collaborators')
  })
  test('with the company says when the settings of Box hold it to fewer, or when more have it', async () => {
    await w.tell('company', { company_links: false })
    const held = await w.ask('share-file-with-company', { file: w.idOf(path) })
    expect(held.kind === 'done' ? held.notes : [held.kind]).not.toEqual([])
    await w.tell('link', { item: path, access: 'open' })
    expect(await w.done('share-file-with-company', { file: w.idOf(path) })).toMatchObject({ notes: [expect.stringContaining('also outside the company')] })
    expect(w.at(path)?.link?.access).toBe('open')
  })
  test('is not for whoever only reads', async () => {
    w.as(EDDIE)
    expect(await w.ask('share-file', { file: w.idOf(path), mail: VICTOR, may: 'read' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.ask('unshare-file', { file: w.idOf(path), mail: MIA })).toMatchObject(notSent('may not see who else can open it'))
    expect([rights(), w.state().mails]).toEqual([[], []])
  })
})

describe('signing in', () => {
  test('a person who agreed only to reading changes nothing, and hears which right is missing', async () => {
    w.as(MIA, 'root_readonly')
    expect(await w.ask('make-folder', { name: 'May' })).toMatchObject({ kind: 'not_sent', code: 'right_missing', message: expect.stringContaining('Read and write all files') })
    expect(lying()).not.toContain('May')
  })
  test('a program of another company, one that the administrator does not allow any more, and one that is allowed again', async () => {
    w.use(w.asProgram('4711999'))
    expect(await w.ask('find-files')).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    w.use(w.asProgram())
    expect((await w.ask('find-files')).kind).toBe('done')
    await w.tell('company', { app: false })
    // a token that is there holds for its hour
    w.later(3_600_000)
    expect(await w.ask('find-files')).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    await w.tell('company', { app: true })
    w.later(3_600_000)
    expect((await w.ask('find-files')).kind).toBe('done')
  })
})
