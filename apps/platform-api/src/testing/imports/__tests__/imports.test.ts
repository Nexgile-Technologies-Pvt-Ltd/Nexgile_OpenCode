/** DBR-7: the pure parts of the import: columns of the three tools, rows to cases, steps in rows and in one cell, what is left out, what an update takes. */
import { describe, expect, test } from 'bun:test'
import { ImportTestCasesQuery, TEST_IMPORT_LIMITS as L, type PersonalDataPolicy, type TestImportMapping } from '@nexgile/platform-client'
import { bytesOf, csv, xlsx } from '../../../specs/config-tables/__tests__/made-up-tables.ts'
import { casesOf, linkOf, type ImportedCase, type ImportedCases } from '../cases.ts'
import { cellText, stepsOfCell } from '../cell-text.ts'
import { guessTool, proposeMapping, toolKey, toolName } from '../columns.ts'
import { cleanerOf, readImport, updateOf, type ReadImport } from '../service.ts'
import type { KnownCase } from '../store.ts'
import { readImportFile, TestImportRefused } from '../table.ts'
import { alm, ALM_ROWS, manyCases, qTest, zephyr } from './made-up-exports.ts'

const plain = cleanerOf(null)
const importOf = (bytes: Uint8Array, query: Partial<ImportTestCasesQuery> = {}, last: TestImportMapping | null = null, clean = plain): Promise<ReadImport> =>
  readImport(bytes, ImportTestCasesQuery.parse({ check: 'true', ...query }), async () => last, clean)
const refusal = async (read: () => unknown): Promise<[string, object] | null> => {
  try {
    await read()
    return null
  } catch (err) {
    if (!(err instanceof TestImportRefused)) throw err
    return [err.fault, err.at]
  }
}
const said = ({ row, key, title, folder, steps }: ImportedCase) => [row, key, title, folder, steps.map((s) => `${s.action} => ${s.expected}`)]
const problems = ({ problems }: ImportedCases) => problems.map((p) => [p.row, p.key, p.problem])

describe('the exports of the three tools', () => {
  test('qTest: merged cells, steps in rows, HTML, a title above the heading, every sheet or one', async () => {
    const read = await importOf(qTest())
    expect(read.tool).toBe('qTest')
    expect(read.mapping).toEqual({
      columns: { key: 'Id', title: 'Name', folder: 'Module', description: 'Description', preconditions: 'Precondition', action: 'Test Step Description', expected: 'Test Step Expected Result', refs: 'Requirement Ids' },
      steps: 'row',
      keys: 'file',
      linkPattern: null,
    })
    expect(read.cases.problems).toEqual([])
    expect(read.cases.cases.map(said)).toEqual([
      [3, 'TC-101', 'Pay by card', 'MD-1 Checkout', ['Open the checkout\nand wait => It shows the total', 'Enter <card number> & press Pay => The order is placed']],
      [5, 'TC-102', 'Refuse an old card', 'MD-1 Checkout', ['Pay with a card of last year => It says that the card is too old']],
    ])
    expect(read.cases.cases[0]).toMatchObject({ description: 'Card payments of **new** customers', preconditions: 'A cart with *two* items', refs: 'RQ-7, RQ-9', sheet: 'Checkout' })
    expect(read.table.sheets).toEqual([
      { name: 'Checkout', rows: 3, isRead: true },
      { name: 'Returns', rows: 1, isRead: false },
      { name: 'Legend', rows: 1, isRead: false },
    ])
    const all = await importOf(qTest(), { allSheets: 'true' })
    expect(all.cases.cases.map((c) => [c.sheet, c.key])).toEqual([['Checkout', 'TC-101'], ['Checkout', 'TC-102'], ['Returns', 'TC-201']])
    // the sheet of the colours has other columns
    expect(all.table.sheets.map((s) => s.isRead)).toEqual([true, true, false])
    expect((await importOf(qTest(), { sheet: 'Returns' })).cases.cases.map((c) => c.key)).toEqual(['TC-201'])
  })

  test('ALM: a test is its name in its folder, and the second Description is that of the step', async () => {
    const read = await importOf(alm())
    expect(read.tool).toBe('ALM')
    expect(read.mapping).toEqual({ columns: { key: 'Test Name', title: 'Test Name', folder: 'Subject', description: 'Description', action: 'Description (2)', expected: 'Expected Result' }, steps: 'row', keys: 'folder', linkPattern: null })
    expect(read.cases.cases.map(said)).toEqual([
      [2, 'Subject\\Shop\\Login/Valid user', 'Valid user', 'Subject\\Shop\\Login', ['Open the sign-in page => It asks for a name', 'Enter name and password => The start page opens']],
      [4, 'Subject\\Shop\\Admin/Valid user', 'Valid user', 'Subject\\Shop\\Admin', ['Open the admin page => It opens']],
    ])
    // with the ids of the tests, they are the keys
    const withIds = ALM_ROWS.map((row, i) => [i === 0 ? 'Test ID' : [0, 7, 7, 8][i], ...row])
    const byId = await importOf(xlsx({ Sheet1: withIds }))
    expect(byId.mapping).toMatchObject({ columns: { key: 'Test ID' }, keys: 'file' })
    expect(byId.cases.cases.map((c) => [c.key, c.steps.length])).toEqual([['7', 2], ['8', 1]])
  })

  test('Zephyr: the case on its first row, the test data with the action, the issues it covers', async () => {
    const read = await importOf(zephyr(), { linkPattern: undefined })
    expect(read.tool).toBe('Zephyr')
    expect(read.cases.cases.map(said)).toEqual([
      [2, 'SHOP-T1', 'Voucher of a new customer', '/Vouchers', ['Enter the voucher\n\nTest data: WELCOME10 => The price is 10 % lower', 'Order => The voucher is used up']],
      [4, 'SHOP-T2', 'Voucher of an old customer', '/Vouchers', ['Enter the voucher\n\nTest data: WELCOME10 => It is refused']],
    ])
    expect(read.cases.cases[0]).toMatchObject({ description: 'Vouchers are for first orders', preconditions: 'A new customer', refs: 'SHOP-12, SHOP-13' })
  })

  test('headings are found without case and signs; a file that says nothing has no tool and no key', () => {
    expect(guessTool(['KEY', 'name', 'test_script_(step-by-step)_-_step'])).toBe('Zephyr')
    expect(guessTool(['Colour', 'Meaning'])).toBeNull()
    expect(proposeMapping(['Colour', 'Meaning'], null).columns).toEqual({})
    expect(proposeMapping(['Nr', 'Summary', 'Test step', 'Expected result', 'Key'], 'Our own tool').columns).toEqual({ key: 'Key', title: 'Summary', action: 'Test step', expected: 'Expected result' })
    // the plain script of Zephyr is one cell
    expect(proposeMapping(['Key', 'Name', 'Test Script (Plain Text)'], 'Zephyr')).toMatchObject({ columns: { action: 'Test Script (Plain Text)' }, steps: 'cell' })
    expect([toolName('q-test'), toolName('ZEPHYR'), toolName('TestLink')]).toEqual(['qTest', 'Zephyr', 'TestLink'])
    expect(toolKey('Test Link')).toBe(toolKey('TestLink'))
  })
})

describe('what the columns are', () => {
  const file = bytesOf(csv([['Nr', 'What', 'Do', 'See'], ['1', 'Pay', 'press Pay', 'paid']], ','))
  test('the query names them, in any case; one that the file does not have is refused', async () => {
    const read = await importOf(file, { tool: 'Our tool', key: 'nr', title: 'WHAT', action: 'Do', expected: 'See', linkPattern: 'https://tool.example.test/case/{key}' })
    expect(read.mapping.columns).toEqual({ key: 'Nr', title: 'What', action: 'Do', expected: 'See' })
    expect(read.cases.cases[0]).toMatchObject({ key: '1', title: 'Pay', link: 'https://tool.example.test/case/1' })
    expect(await refusal(() => importOf(file, { key: 'Nr', title: 'Name' }))).toEqual(['column_unknown', { column: 'Name' }])
  })
  test('without them, those of the last import from the tool, when the file has them all; else the usual ones', async () => {
    const last: TestImportMapping = { columns: { key: 'Nr', title: 'What', action: 'Do' }, steps: 'cell', keys: 'file', linkPattern: null }
    expect(await importOf(file, { tool: 'Our tool' }, last)).toMatchObject({ isKnown: true, mapping: last, missing: [] })
    const other = await importOf(file, { tool: 'Our tool' }, { ...last, columns: { ...last.columns, folder: 'Folder' } })
    expect(other).toMatchObject({ isKnown: true, mapping: { columns: {} }, missing: ['key', 'title'], cases: { found: 0 } })
  })
  test('a title that would read differently than it is loses the characters that do it (SEC-013), and the case comes in', async () => {
    const turned = bytesOf(csv([['Nr', 'What', 'Do', 'See'], ['1', 'Invoice \u202Egnp.exe', 'press \u202EPay', 'paid']], ','))
    const read = await importOf(turned, { tool: 'Our tool', key: 'Nr', title: 'What', action: 'Do', expected: 'See' })
    expect(read.cases.cases.map(said)).toEqual([[2, '1', 'Invoice gnp.exe', null, ['press \u202EPay => paid']]])
  })
  test('an import needs a tool, a key and a title; a look says what is missing', async () => {
    expect(await refusal(() => importOf(file, { check: 'false' }))).toEqual(['tool_missing', {}])
    expect(await refusal(() => importOf(file, { check: 'false', tool: 'Our tool', key: 'Nr' }))).toEqual(['column_missing', { columns: ['title'] }])
    expect((await importOf(file, { key: 'Nr' })).missing).toEqual(['title'])
  })
})

describe('rows to cases', () => {
  const mapping: TestImportMapping = { columns: { key: 'Key', title: 'Name', folder: 'Folder', action: 'Step', expected: 'Result' }, steps: 'row', keys: 'file', linkPattern: null }
  const cases = (rows: ReadonlyArray<readonly unknown[]>, m = mapping, columns = ['Key', 'Name', 'Folder', 'Step', 'Result']) => casesOf(readImportFile(bytesOf(csv([columns, ...rows], ','))), m, plain)

  test('further rows belong to the case above, with its key or without one; empty rows say nothing', async () => {
    const read = await cases([['A', 'First', 'f', '1a', '1b'], ['', '', '', '', ''], ['A', 'First', 'f', '2a', ''], ['', '', '', '', '3b'], ['B', 'Second', '', '', '']])
    expect(read.cases.map(said)).toEqual([
      [2, 'A', 'First', 'f', ['1a => 1b', '2a => ', ' => 3b']],
      // a case without steps gets one to fill in
      [6, 'B', 'Second', null, [' => ']],
    ])
  })
  test('a row that cannot be read is listed with its number and leaves out its case alone', async () => {
    const read = await cases([
      ['A', 'First', '', 'x', 'y'],
      ['', 'No key', '', 'x', 'y'],
      ['', '', '', 'its second step', ''],
      ['B', '', '', 'no title', ''],
      ['A', 'First again', '', 'x', ''],
      ['C', 'x'.repeat(301), '', 'x', ''],
      ['D', 'Long step', '', 'fine', ''],
      ['', '', '', 'x'.repeat(4001), ''],
      ['E', 'Many steps', '', '1', ''],
      ...Array.from({ length: 50 }, () => ['', '', '', 'one more', '']),
      ['F'.repeat(401), 'Long key', '', 'x', ''],
      ['G', 'Last', '', 'x', 'y'],
    ])
    expect(problems(read)).toEqual([
      [3, null, 'key_missing'],
      [5, 'B', 'title_missing'],
      [6, 'A', 'key_twice'],
      [7, 'C', 'title_too_long'],
      [9, 'D', 'step_too_long'],
      [10, 'E', 'too_many_steps'],
      [61, `${'F'.repeat(399)}…`, 'key_too_long'],
    ])
    expect(read.problems.map((p) => p.max)).toEqual([undefined, undefined, undefined, 300, 4000, 50, 400])
    expect(read.cases.map((c) => c.key)).toEqual(['A', 'G'])
    expect(read.found).toBe(9)
    // the first of two cases with one key counts
    expect(read.cases[0]!.title).toBe('First')
  })
  test('rows before the first key are a case without one', async () => {
    expect(problems(await cases([['', '', '', 'lost', ''], ['A', 'First', '', '', '']]))).toEqual([[2, null, 'key_missing']])
  })
  test('one cell with all steps: by their numbers, or a line each', async () => {
    const read = await cases([['A', 'First', '', '1. Open\n2. Pay\n   by card\n3. Leave', '2. paid\n3. gone'], ['B', 'Second', '', 'Open\nPay', 'It is paid']], { ...mapping, steps: 'cell' })
    expect(read.cases.map((c) => c.steps)).toEqual([
      [{ action: 'Open', expected: '' }, { action: 'Pay\n   by card', expected: 'paid' }, { action: 'Leave', expected: 'gone' }],
      [{ action: 'Open', expected: '' }, { action: 'Pay', expected: 'It is paid' }],
    ])
  })
  test('the test data of one cell belong to the steps in the same way', async () => {
    const read = await cases([['A', 'First', '', '1. Open\n2. Pay', '1. opened\n2. paid', '2. 5 EUR'], ['B', 'Second', '', 'Open\nPay', '', 'a customer with a card'], ['C', 'Third', '', '', '', 'only data']], { ...mapping, columns: { ...mapping.columns, data: 'Data' }, steps: 'cell' }, ['Key', 'Name', 'Folder', 'Step', 'Result', 'Data'])
    expect(read.cases.map((c) => c.steps.map((s) => s.action))).toEqual([['Open', 'Pay\n\nTest data: 5 EUR'], ['Open\n\nTest data: a customer with a card', 'Pay'], ['Test data: only data']])
  })
  test('texts are cut to what a case can hold only where nobody loses a step: folder and links to requirements', async () => {
    const read = await cases([['A', 'First', 'f'.repeat(600), '', '']])
    expect(read.cases[0]!.folder).toHaveLength(L.folderChars)
    expect(read.cases[0]!.folder!.endsWith('…')).toBe(true)
  })
})

describe('the headings of a table that is of none of the three tools', () => {
  test('everyday names are proposed, and none of the tools is guessed from them', async () => {
    const byHand = await importOf(bytesOf(csv([['Key', 'Title', 'Step', 'Expected'], ['A-1', 'Pay', 'Press Pay', 'Paid']], ',')))
    expect([byHand.tool, byHand.mapping?.columns, byHand.mapping?.steps]).toEqual(['', { key: 'Key', title: 'Title', action: 'Step', expected: 'Expected' }, 'row'])
    // A column called as the field is here is that field, also in a file of a tool that says it otherwise
    expect(proposeMapping(['Id', 'Name', 'Folder', 'Test Step Description'], 'qTest').columns).toMatchObject({ key: 'Id', title: 'Name', folder: 'Folder' })
    // docs of TestRail, "Exporting test cases": one cell with all steps, or a row for each
    // qTest and ALM have no name of their own for the test data: a column of that name is still not left out in silence
    for (const tool of ['qTest', 'ALM', null]) expect(proposeMapping(['Id', 'Name', 'Test Step', 'Test Data', 'Expected Result'], tool).columns).toMatchObject({ data: 'Test Data' })
    expect(proposeMapping(['ID', 'Title', 'Preconditions', 'References', 'Section', 'Steps', 'Expected Result'], null)).toMatchObject({
      columns: { key: 'ID', title: 'Title', preconditions: 'Preconditions', refs: 'References', folder: 'Section', action: 'Steps', expected: 'Expected Result' }, steps: 'cell',
    })
    expect(proposeMapping(['Key', 'Summary', 'Steps', 'Expected'], 'Zephyr').columns).toEqual({ key: 'Key', title: 'Summary', action: 'Steps', expected: 'Expected' })
  })
})

describe('the text of a cell', () => {
  test('markup becomes what the page draws, a cell without markup stays as it is', () => {
    expect(cellText('<p>Open <b> the shop </b>and <i>wait</i>&nbsp;&amp; see</p><p>Next &uuml;</p>')).toBe('Open **the shop** and *wait* & see\n\nNext ü')
    expect(cellText('<ol><li>one</li><li>two <b>three</b></li></ol>')).toBe('1. one\n2. two **three**')
    expect(cellText('<a href="https://shop.example.test/a">the shop</a> <a href="javascript:alert(1)">no</a><script>alert(1)</script><style>p{}</style>')).toBe('[the shop](https://shop.example.test/a) no')
    expect(cellText('one <b>two</b>\nthree')).toBe('one **two**\nthree')
    for (const same of ['Enter <user name> and 2 < 3 & 4 > 1', 'a\n  b', '&amp; stays', '🙂 مرحبا', '']) expect(cellText(same)).toBe(same)
  })
  test('a title and what the case was linked to are one line of text: no signs of Markdown are put into them', async () => {
    const link = '<a href="https://qtest.example.test/7">RQ-7</a>'
    const read = await importOf(bytesOf(csv([['Key', 'Title', 'Requirements', 'Description'], ['T-1', `<p>Pay <b>by card</b> <i>twice</i></p>`, link, `See ${link} <b>first</b>`]], ',')), {
      tool: 'Ours', key: 'Key', title: 'Title', refs: 'Requirements', description: 'Description',
    })
    expect(read.cases.cases[0]).toMatchObject({ title: 'Pay by card twice', refs: 'RQ-7', description: 'See [RQ-7](https://qtest.example.test/7) **first**' })
  })
  test('nothing that a database refuses comes out of it', () => {
    expect(cellText('<p>a&#0;b&#1;c&#55357;</p>').isWellFormed()).toBe(true)
    expect(/[\u0000-\u0008]/.test(cellText('<p>a&#0;b&#1;c</p>'))).toBe(false)
  })
  test('steps of one cell', () => {
    expect(stepsOfCell('Step 1: Open\nStep 2: wait 1.5 seconds\n2.5 more', '')).toEqual([{ action: 'Open', expected: '' }, { action: 'wait 1.5 seconds\n2.5 more', expected: '' }])
    expect(stepsOfCell('', 'It works')).toEqual([{ action: '', expected: 'It works' }])
    expect(stepsOfCell('- Open\n- Pay', 'opened\npaid')).toEqual([{ action: 'Open', expected: 'opened' }, { action: 'Pay', expected: 'paid' }])
    expect(stepsOfCell(' ', '')).toEqual([])
  })
  test('a link is an address of the web, from its cell or with the key', () => {
    expect(linkOf('A 1', '', 'https://t.example.test/?id={key}')).toBe('https://t.example.test/?id=A%201')
    expect(linkOf('A', 'https://t.example.test/A', 'https://other.example.test/{key}')).toBe('https://t.example.test/A')
    for (const cell of ['javascript:alert(1)', 'www.example.test', 'https://t.example.test/a b', `https://t.example.test/${'a'.repeat(2000)}`]) expect(linkOf('A', cell, null)).toBeNull()
  })
})

describe('files that cannot be read', () => {
  test('each has its reason', async () => {
    for (const [bytes, reason] of [
      [bytesOf(''), ['empty', {}]],
      [bytesOf('just a sentence\nand another\n'), ['one_column', {}]],
      [bytesOf('Key,Name\n'), ['no_rows', {}]],
      [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), ['old_excel', {}]],
      [new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]), ['unreadable', {}]],
      [bytesOf(`${Array.from({ length: 201 }, (_, i) => `C${i}`).join(',')}\n${Array.from({ length: 201 }, () => 1).join(',')}\n`), ['too_many_columns', { count: 201, max: 200 }]],
      [bytesOf(`Key,Name\n${'a,b\n'.repeat(L.rows + 1)}`), ['too_many_rows', { count: L.rows + 1, max: L.rows }]],
      [new Uint8Array(L.fileBytes + 1), ['too_large', {}]],
    ] as const) {
      expect(await refusal(() => importOf(bytes))).toEqual(reason as unknown as [string, object])
    }
    expect(await refusal(() => importOf(qTest(), { sheet: 'Nothing' }))).toEqual(['sheet_unknown', { sheet: 'Nothing' }])
  })
  test('a thousand cases of three rows each are read whole', async () => {
    const read = await importOf(manyCases(1000))
    expect(read.cases.problems).toEqual([])
    expect(read.cases.cases).toHaveLength(1000)
    expect(read.cases.cases.every((c) => c.steps.length === 3)).toBe(true)
    expect(read.cases.cases[999]).toMatchObject({ key: 'SHOP-T1000', title: 'Order number 1000', row: 2999 })
  })
})

describe('what an update takes', () => {
  const from = (over: Partial<ImportedCase> = {}): ImportedCase => ({ sheet: null, row: 2, key: 'A', title: 'Title', folder: null, description: 'Text', preconditions: '', steps: [{ action: 'a', expected: 'b' }], refs: null, link: null, hidden: false, personal: false, ...over })
  const known = (imported: KnownCase['imported'], over: Partial<ImportedCase> = {}): KnownCase => ({ caseId: 'c', number: 1, externalKey: 'A', toolName: 'qTest', url: null, imported, deleted: false, ...from(over) })
  /** What an import of this case stored. */
  const digests = (c: ImportedCase) => updateOf(known({}), c, ['title', 'description', 'preconditions', 'steps'], true).imported
  const first = digests(from())
  const fields = ['title', 'description', 'preconditions', 'steps'] as const

  test('the same file changes nothing; what only the file changed is taken; what only a person changed stays', () => {
    expect(updateOf(known(first), from(), fields, false)).toMatchObject({ take: [], kept: [], imported: first })
    expect(updateOf(known(first), from({ title: 'New' }), fields, false)).toMatchObject({ take: ['title'], kept: [] })
    expect(updateOf(known(first, { title: 'Mine' }), from(), fields, false)).toMatchObject({ take: [], kept: [] })
    // also when it is asked to overwrite: the file says nothing new
    expect(updateOf(known(first, { title: 'Mine' }), from(), fields, true)).toMatchObject({ take: [], kept: [] })
  })
  test('what both changed stays and is named, each time, until somebody takes the file', () => {
    const both = updateOf(known(first, { title: 'Mine' }), from({ title: 'Theirs', description: 'Other' }), fields, false)
    expect(both).toMatchObject({ take: ['description'], kept: ['title'] })
    expect(both.imported.title).toBe(first.title)
    expect(updateOf(known(both.imported, { title: 'Mine', description: 'Other' }), from({ title: 'Theirs', description: 'Other' }), fields, false)).toMatchObject({ take: [], kept: ['title'] })
    expect(updateOf(known(first, { title: 'Mine' }), from({ title: 'Theirs' }), fields, true)).toMatchObject({ take: ['title'], kept: [] })
  })
  test('both the same way is no difference; a part that had no column is taken only where nobody wrote it', () => {
    const same = updateOf(known(first, { title: 'New' }), from({ title: 'New' }), fields, false)
    expect(same).toMatchObject({ take: [], kept: [] })
    expect(same.imported.title).not.toBe(first.title)
    const { preconditions: _, ...without } = first
    expect(updateOf(known(without), from({ preconditions: 'A cart' }), fields, false)).toMatchObject({ take: ['preconditions'], kept: [] })
    expect(updateOf(known(without, { preconditions: 'Mine' }), from({ preconditions: 'A cart' }), fields, false)).toMatchObject({ take: [], kept: ['preconditions'] })
    // a part without a column is not looked at
    expect(updateOf(known(first), from({ description: '' }), ['title', 'steps'], false)).toMatchObject({ take: [], kept: [], imported: first })
  })
})

describe('what may not be stored', () => {
  const policy = (over: Partial<PersonalDataPolicy> = {}): PersonalDataPolicy => ({ person_name: 'ask', email: 'ask', phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow', ...over })
  const file = bytesOf(csv([['Key', 'Name', 'Step', 'Expected result'], ['A', 'Sign in', 'Enter m.nyberg@web-post.net', 'in'], ['B', 'Other', 'x', 'y']], ','))
  const read = (over: Partial<PersonalDataPolicy>) => importOf(file, { tool: 'Zephyr' }, null, cleanerOf(policy(over)))
  test('personal data: asked about it stays and is counted, hidden always, refused with its case', async () => {
    expect((await read({})).cases.cases.map((c) => [c.key, c.personal, c.hidden])).toEqual([['A', true, false], ['B', false, false]])
    const hidden = (await read({ email: 'mask' })).cases.cases
    expect(hidden[0]).toMatchObject({ personal: false, hidden: true })
    expect(hidden[0]!.steps[0]!.action).not.toContain('nyberg@')
    const refused = (await read({ email: 'refuse' })).cases
    expect(refused.cases.map((c) => c.key)).toEqual(['B'])
    expect(problems(refused)).toEqual([[2, 'A', 'personal_data']])
  })
  test('a secret is hidden, whatever the organisation says', async () => {
    const secret = `ghp_${'a1B2'.repeat(9)}`
    const { cases } = (await importOf(bytesOf(csv([['Key', 'Name', 'Step'], ['A', 'Call it', `use ${secret}`]], ',')), { tool: 'Zephyr' })).cases
    expect(cases[0]!.hidden).toBe(true)
    expect(JSON.stringify(cases)).not.toContain(secret)
  })
})
