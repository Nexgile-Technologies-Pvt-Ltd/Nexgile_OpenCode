/** What happens to a file beside its content, at the made-up Microsoft 365 (ACT-3, #2137): its place and name, copies, check-outs, versions, and the bin of a site. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, MIA, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const lies = async (path: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', path, text: 'Some words', ...more })).id
const inContracts = (path: string, more: JsonObject = {}): Promise<string> => lies(path, { in: 'Finance/Contracts', by: 'adam', ...more })
const contracts = async (): Promise<string> => (await w.out('find-libraries', { site: FINANCE })).find(({ name }: any) => name === 'Contracts').library
const there = (whose: string): any[] => w.state().drives[whose]?.items ?? []
const paths = (whose: string): string[] => there(whose).filter(({ size }) => size !== null).map(({ path }) => path).sort()
const textOf = (outcome: any): string => new TextDecoder().decode(outcome.files[0].bytes)
const notesOf = (outcome: any): string => (outcome.notes ?? []).join(' ')

describe('another name and another place', () => {
  test('a new name keeps the ending, and taking it back gives the old one', async () => {
    const file = await lies('Invoices/4711.pdf')
    expect(await w.out('rename-file', { file: 'Invoices/4711.pdf', name: '4711 paid.pdf' })).toMatchObject({ file, name: '4711 paid.pdf', path: 'Invoices/4711 paid.pdf', before: '4711.pdf' })
    expect(await w.out('rename-file-back', { file, before: '4711.pdf' })).toMatchObject({ name: '4711.pdf', before: '4711 paid.pdf' })
    // other letters of the same name are a new name
    expect(await w.out('rename-file', { file, name: '4711.PDF' })).toMatchObject({ name: '4711.PDF' })
    expect(notesOf(await w.done('rename-file', { file, name: '4711.PDF' }))).toMatch(/already/)
    await w.refused('rename-file', { file, name: '4711.docx' }, /ending/)
    await w.refused('rename-file', { file, name: 'a/b.pdf' }, /no name/)
    await w.refused('rename-file', { file: '', name: 'x' }, /./)
    // a folder has no ending
    expect(await w.out('rename-file', { file: 'Invoices', name: 'Invoices 2.0' })).toMatchObject({ kind: 'folder', name: 'Invoices 2.0' })
    expect(paths('mia')).toEqual(['Invoices 2.0/4711.PDF'])
  })
  test('a name that something has already is refused, and nothing is written over', async () => {
    await lies('a.txt', { text: 'A' })
    await lies('b.txt', { text: 'B' })
    await w.refused('rename-file', { file: 'a.txt', name: 'B.txt' }, /already/)
    await lies('Old/b.txt', { text: 'old B' })
    await w.refused('move-file', { file: 'b.txt', toFolder: 'Old' }, /already/)
    // somebody was faster, between the look and the change
    w.onTheWay(async ([method], send) => { if (method === 'PATCH') await lies('c.txt', { by: 'mia', text: 'C' }); return send() })
    expect(await w.ask('rename-file', { file: 'a.txt', name: 'c.txt' })).toMatchObject({ code: 'bad_input' })
    expect(there('mia').find(({ path }) => path === 'c.txt')).toBeDefined()
    expect(paths('mia')).toEqual(['Old/b.txt', 'a.txt', 'b.txt', 'c.txt'])
  })
  test('a file and a folder go into another folder and back', async () => {
    await lies('Archive/x.txt')
    const file = await lies('Invoices/4711.pdf')
    const moved = await w.out('move-file', { file: 'Invoices/4711.pdf', toFolder: 'Archive' })
    expect(moved).toMatchObject({ file, path: 'Archive/4711.pdf' })
    expect(await w.out('move-file-back', { file, movedFrom: moved.movedFrom })).toMatchObject({ path: 'Invoices/4711.pdf' })
    expect(await w.out('move-file', { file })).toMatchObject({ path: '4711.pdf' })
    expect(notesOf(await w.done('move-file', { file }))).toMatch(/already/)
    expect(await w.out('move-file', { file: 'Archive', toFolder: 'Invoices' })).toMatchObject({ kind: 'folder', path: 'Invoices/Archive' })
    await w.refused('move-file', { file: 'Invoices', toFolder: 'Invoices' }, /itself/)
    await w.refused('move-file', { file, toFolder: 'Invoices/Archive/x.txt' }, /no folder/)
    await w.refused('move-file', { file, toFolder: 'Nowhere' }, /has nothing at/)
    expect(await w.ask('move-file', { file: 'Invoices', toFolder: 'Invoices/Archive' })).toMatchObject({ kind: 'refused' })
    expect(paths('mia')).toEqual(['4711.pdf', 'Invoices/Archive/x.txt'])
  })
  test('a version that somebody has read must still be the one that is there', async () => {
    const file = await lies('Limits.txt')
    const { version } = await w.done('read-file-facts', { file })
    await lies('Limits.txt', { text: 'Other words', by: 'mia' })
    expect(await w.ask('rename-file', { file, name: 'Limits 2.txt' }, { expectVersion: version } as never)).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(paths('mia')).toEqual(['Limits.txt'])
  })
})

describe('a copy', () => {
  test('lies beside the original with another name, or in another folder or library', async () => {
    const file = await lies('Forms/Travel.docx', { text: 'The form' })
    const copy = await w.out('copy-file', { file, name: 'Travel Mia.docx' })
    expect(copy).toMatchObject({ name: 'Travel Mia.docx', path: 'Forms/Travel Mia.docx' })
    expect(textOf(await w.done('read-file', { file: copy.file }))).toBe('The form')
    await w.refused('copy-file', { file }, /already/)
    expect(await w.out('copy-file', { file, sameName: 'keep_both' })).toMatchObject({ name: 'Travel 1.docx' })
    const library = await contracts()
    expect(await w.out('copy-file', { file, toLibrary: library })).toMatchObject({ library, path: 'Travel.docx' })
    expect(paths('Finance/Contracts')).toEqual(['Travel.docx'])
    // a folder comes with everything in it
    expect(await w.out('copy-file', { file: 'Forms', name: 'Forms 2027' })).toMatchObject({ kind: 'folder' })
    expect(paths('mia').filter((path) => path.startsWith('Forms 2027/'))).toEqual(['Forms 2027/Travel 1.docx', 'Forms 2027/Travel Mia.docx', 'Forms 2027/Travel.docx'])
  })
  test('a large one takes a while, and the next look finds it', async () => {
    const file = await lies('Large.zip')
    await w.tell('sharepoint', { copy_takes: 3 })
    expect(await w.out('copy-file', { file, name: 'Large 2.zip' })).toMatchObject({ name: 'Large 2.zip' })
    await w.tell('sharepoint', { copy_takes: 50 })
    const slow = await w.ask('copy-file', { file, name: 'Large 3.zip' })
    expect(slow).toMatchObject({ kind: 'not_known', message: expect.stringContaining('still copying') })
    await w.tell('sharepoint', { copy_takes: 0 })
    expect(await w.out('copy-file', { file, name: 'Large 3.zip' }, { known: slow.written })).toMatchObject({ name: 'Large 3.zip' })
    expect(paths('mia')).toEqual(['Large 2.zip', 'Large 3.zip', 'Large.zip'])
  }, 60_000)
  test('that goes wrong over there says why', async () => {
    const file = await lies('Broken.zip')
    await w.tell('sharepoint', { copy_breaks: true })
    expect(await w.ask('copy-file', { file, name: 'Copy.zip' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringMatching(/could not copy it: ./) })
  })
})

describe('checked out', () => {
  test('nobody else changes the file as long, and everybody reads who has it', async () => {
    const library = await contracts()
    const file = await inContracts('Loan.txt')
    await w.tell('check_out', { in: 'Finance/Contracts', path: 'Loan.txt', by: 'adam' })
    const words = new RegExp(`"Loan.txt" is checked out by ${ADAM}`)
    for (const [action, more] of Object.entries<JsonObject>({ 'check-out-file': {}, 'check-in-file': {}, 'undo-check-out': {}, 'rename-file': { name: 'x.txt' }, 'delete-file': {}, 'replace-file': { content: w.file('Loan.txt', 'new', 'text/plain') }, 'go-back-to-version': { version: '1.0' } })) {
      const outcome = await w.ask(action, { library, file, ...more })
      if (action !== 'go-back-to-version') expect({ action, ...outcome }).toMatchObject({ action, code: ['check-in-file', 'undo-check-out'].includes(action) ? 'bad_input' : 'in_use', message: expect.stringMatching(words) })
      else expect(outcome.kind).not.toBe('done')
    }
    expect(there('Finance/Contracts')).toHaveLength(1)
  })
  test('out, changed and in again with words, and what was changed is thrown away', async () => {
    const library = await contracts()
    const file = await inContracts('Loan.txt', { text: 'One' })
    await w.refused('check-in-file', { library, file }, /Nobody has "Loan.txt" checked out/)
    await w.refused('undo-check-out', { library, file }, /Nobody has/)
    await w.out('check-out-file', { library, file })
    expect(notesOf(await w.done('check-out-file', { library, file }))).toMatch(/already/)
    await w.out('replace-file', { library, file, content: w.file('Loan.txt', 'Two', 'text/plain') })
    expect(await w.out('check-in-file', { library, file, comment: 'After the talk' })).toMatchObject({ number: '2.0' })
    expect((await w.out('list-versions', { library, file })).map(({ version, by, comment, isNow }: any) => [version, by, comment, isNow])).toEqual([['2.0', MIA, 'After the talk', true], ['1.0', ADAM, null, false]])
    await w.out('check-out-file', { library, file })
    await w.out('replace-file', { library, file, content: w.file('Loan.txt', 'Three', 'text/plain') })
    expect(await w.shown('undo-check-out', { library, file })).toMatchObject({ parts: [{ title: 'Loan.txt' }], versions: expect.any(Array) })
    await w.agreed('undo-check-out', { library, file })
    expect(textOf(await w.done('read-file', { library, file }))).toBe('Two')
  })
  test('a library that asks for it: a change says so, and a new file is seen by everybody', async () => {
    const library = await contracts()
    const file = await inContracts('Loan.txt')
    await w.tell('library', { in: 'Finance/Contracts', wants_check_out: true })
    expect(await w.ask('replace-file', { library, file, content: w.file('Loan.txt', 'Two', 'text/plain') })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/asks that "Loan.txt" is checked out.*"check-out-file"/) })
    const made = await w.done('put-file', { library, content: w.file('New.txt', 'N', 'text/plain') })
    expect(notesOf(made)).toBe('')
    expect(there('Finance/Contracts').find(({ path }) => path === 'New.txt')).not.toHaveProperty('out')
    // a column that somebody has to fill in first
    await w.tell('library', { in: 'Finance/Contracts', needs: 'Cost center' })
    const hidden = await w.done('put-file', { library, content: w.file('Newer.txt', 'N', 'text/plain') })
    expect(notesOf(hidden)).toMatch(/nobody else sees it.*Cost center/)
    // SharePoint itself says no here, so the call goes out and nothing changes
    const before = JSON.stringify(there('Finance/Contracts'))
    expect(await w.ask('check-in-file', { library, file: 'Newer.txt' })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/did not take the check-in.*Cost center/) })
    expect(JSON.stringify(there('Finance/Contracts'))).toBe(before)
  })
  test('a draft is only for those who write', async () => {
    const library = await contracts()
    const file = await inContracts('Loan.txt')
    await w.tell('library', { in: 'Finance/Contracts', keeps_drafts: true })
    await w.out('check-out-file', { library, file })
    const { output, ...rest } = await w.done('check-in-file', { library, file, isDraft: true }) as any
    expect(output.number).toMatch(/\.1$/)
    expect(notesOf(rest)).toMatch(/draft/)
  })
})

describe('kept by the company', () => {
  test('a file with a label is not changed or deleted, and says which label it is', async () => {
    const library = await contracts()
    const file = await inContracts('Contract.txt')
    await w.tell('label', { in: 'Finance/Contracts', path: 'Contract.txt', name: 'Contracts, 10 years' })
    for (const [action, more] of Object.entries<JsonObject>({ 'delete-file': {}, 'rename-file': { name: 'y.txt' }, 'replace-file': { content: w.file('Contract.txt', 'x', 'text/plain') } })) {
      expect({ action, ...(await w.ask(action, { library, file, ...more })) }).toMatchObject({ action, code: 'bad_input', message: expect.stringContaining('"Contracts, 10 years"') })
    }
    // Microsoft does not write which status it is
    w.onTheWay(async ([method], send) => (method === 'DELETE' ? Response.json({ error: { code: 'accessDenied', message: 'No.' } }, { status: 403 }) : send()))
    expect(await w.ask('delete-file', { library, file })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"Contracts, 10 years"') })
    await w.tell('label', { in: 'Finance/Contracts', path: 'Contract.txt', name: null })
    expect(await w.ask('delete-file', { library, file })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(paths('Finance/Contracts')).toEqual(['Contract.txt'])
  })
})

describe('versions', () => {
  const three = async (): Promise<{ library: string; file: string }> => {
    const library = await contracts()
    const file = await inContracts('Price.txt', { text: 'One' })
    w.later(60_000)
    await inContracts('Price.txt', { text: 'Two', by: 'eddie' })
    w.later(60_000)
    await inContracts('Price.txt', { text: 'Three' })
    return { library, file }
  }
  test('are listed with who, when and how large, and read one by one', async () => {
    const at = await three()
    expect(await w.out('list-versions', at)).toEqual([
      { version: '3.0', isNow: true, by: ADAM, at: '2027-03-22T09:02:00Z', comment: null, size: 5, file: at.file, name: 'Price.txt' },
      { version: '2.0', isNow: false, by: EDDIE, at: '2027-03-22T09:01:00Z', comment: null, size: 3, file: at.file, name: 'Price.txt' },
      { version: '1.0', isNow: false, by: ADAM, at: '2027-03-22T09:00:00Z', comment: null, size: 3, file: at.file, name: 'Price.txt' },
    ])
    for (const [version, text] of [['1.0', 'One'], ['2.0', 'Two'], ['3.0', 'Three']]) {
      const read = await w.done('read-version', { ...at, version: version! })
      expect([textOf(read), (read.output as any).isNow]).toEqual([text!, version === '3.0'])
    }
    await w.refused('read-version', { ...at, version: '9.0' }, /no version 9\.0/)
    await w.refused('read-version', { ...at, version: 'last' }, /number of a version/)
  })
  test('the old one becomes a new one, after somebody has seen both, and it can be left again', async () => {
    const at = await three()
    expect(await w.shown('go-back-to-version', { ...at, version: '1.0' })).toMatchObject({ parts: [{ title: 'Price.txt' }], versions: [{ version: '3.0', by: 'Adam Admin', isNow: true }, { version: '1.0', by: 'Adam Admin' }] })
    const gone = await w.agreed('go-back-to-version', { ...at, version: '1.0' })
    expect(gone).toEqual({ file: at.file, name: 'Price.txt', now: '4.0', version: '3.0' })
    expect(textOf(await w.done('read-file', at))).toBe('One')
    expect(await w.agreed('leave-older-version', { ...at, version: gone.version })).toMatchObject({ now: '5.0', version: '4.0' })
    expect(textOf(await w.done('read-file', at))).toBe('Three')
    await w.refused('go-back-to-version', { ...at, version: '5.0' }, /has now/)
    await w.refused('go-back-to-version', { ...at, version: '8.0' }, /no version/)
  })
  test('somebody else who was faster is seen, and nothing is lost', async () => {
    const at = await three()
    const outcome = await w.lost('go-back-to-version', { ...at, version: '1.0' }, () => inContracts('Price.txt', { text: 'Four', by: 'eddie' }))
    expect(outcome).toMatchObject({ kind: 'not_sent', message: expect.stringMatching(/Somebody has changed/) })
  })
})

describe('what was worked on lately', () => {
  test('the newest files of the sites, and only those since a time', async () => {
    await inContracts('Old.txt')
    w.later(40 * 60_000)
    await inContracts('New.txt')
    const all = await w.out('list-recent-files', { site: FINANCE })
    expect(all.map(({ name }: any) => name)).toEqual(['New.txt', 'Old.txt'])
    expect((await w.out('list-recent-files', { site: FINANCE, since: '2027-03-22T09:30:00Z' })).map(({ name }: any) => name)).toEqual(['New.txt'])
  })
})

describe('the bin of a site', () => {
  test('has what was deleted, and gives it back to where it lay', async () => {
    const library = await contracts()
    await inContracts('2026/Loan.txt', { text: 'One' })
    await w.out('delete-file', { library, file: '2026/Loan.txt' })
    const [gone] = await w.out('list-thrown-away', { site: FINANCE })
    expect(gone).toMatchObject({ name: 'Loan.txt', kind: 'file', layIn: '/sites/finance/Contracts/2026', thrownBy: MIA })
    expect(await w.out('list-thrown-away', { site: FINANCE, words: 'tax' })).toEqual([])
    expect(await w.out('bring-back-file', { site: FINANCE, thrown: gone.thrown })).toEqual({ name: 'Loan.txt', layIn: '/sites/finance/Contracts/2026' })
    expect(paths('Finance/Contracts')).toEqual(['2026/Loan.txt'])
    await w.refused('bring-back-file', { site: FINANCE, thrown: gone.thrown }, /has no/)
    // by its name, the newest one
    await w.out('delete-file', { library, file: '2026/Loan.txt' })
    await w.out('bring-back-file', { site: FINANCE, thrown: 'Loan.txt' })
  })
  test('something else has the name there by now', async () => {
    const library = await contracts()
    await inContracts('Loan.txt', { text: 'One' })
    await w.out('delete-file', { library, file: 'Loan.txt' })
    await inContracts('Loan.txt', { text: 'Another' })
    const outcome = await w.ask('bring-back-file', { site: FINANCE, thrown: 'Loan.txt' })
    expect(outcome.kind).toBe('refused')
    expect((outcome as any).message).toMatch(/already exists/i)
  })
})
