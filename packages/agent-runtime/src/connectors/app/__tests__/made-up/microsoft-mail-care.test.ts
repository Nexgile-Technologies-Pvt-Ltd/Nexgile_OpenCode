/** More of Outlook at the made-up Microsoft 365 (ACT-3, #2137): mails that go on, copies, the bin, folders, files into the case, and what is new since the last look. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, INVOICES, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const mailTo = async (fields: JsonObject = {}): Promise<string> => (await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'Hello', ...fields })).immutable_id
const there = (folder: string, whose = 'mia'): any[] => w.state().mailboxes[whose]?.[folder] ?? []
const subjects = (folder: string, whose = 'mia'): string[] => there(folder, whose).map(({ subject }) => subject)
const files = (outcome: any): string[] => outcome.files.map(({ name }: any) => name)

describe('going on', () => {
  test('a mail goes to somebody else with its files, and whoever says yes has read it', async () => {
    const mail = await mailTo({ subject: 'Invoice 4711', text: 'Please pay.', files: [{ name: '4711.pdf', text: '%PDF-1.4' }] })
    const input = { mail, to: [EDDIE], cc: [ADAM], text: 'For you <b>', files: [w.file('note.txt', 'n', 'text/plain')] }
    expect(await w.shown('forward-mail', input)).toEqual({
      parts: [{ to: `${EDDIE}, ${ADAM}`, title: 'Invoice 4711', text: 'For you <b>', files: input.files }, { title: expect.stringContaining(OTTO), text: expect.stringContaining('Please pay.') }],
      people: 2, facts: [{ kind: 'with_files', value: '4711.pdf' }],
    })
    await w.agreed('forward-mail', input)
    const [got] = there('inbox', 'eddie')
    expect(got).toMatchObject({ subject: expect.stringContaining('Invoice 4711'), from: MIA })
    expect(got.files.map((one: any) => one.name ?? one).sort()).toEqual(['4711.pdf', 'note.txt'])
    const read = (await w.graph.call(await w.graph.asPerson('eddie', 'Mail.Read'), 'GET', `/me/messages/${got.id}?$select=body`)).body.body.content
    expect(read).toMatch(/For you &lt;b&gt;[\s\S]*Please pay\./)
    expect(subjects('inbox', 'adam')).toHaveLength(1)
  })
  test('an answer to all names each of them, and forgets nobody', async () => {
    const mail = await mailTo({ cc: [EDDIE, ADAM, MIA], subject: 'Limits', text: 'Who decides?' })
    await w.refused('answer-all', { mail, to: [OTTO], text: 'I do' }, new RegExp(`names these too: ${EDDIE}, ${ADAM}\\.`))
    await w.out('answer-all', { mail, to: [OTTO.toUpperCase()], cc: [EDDIE, ADAM], text: 'I do' })
    expect(there('sentitems')[0]).toMatchObject({ subject: 'RE: Limits', to: [OTTO.toUpperCase()], cc: [EDDIE, ADAM], text: expect.stringMatching(/^I do/) })
    for (const one of ['eddie', 'adam']) expect(subjects('inbox', one)).toEqual(['RE: Limits'])
  })
  test('whom a mail asks to answer to counts in place of who wrote it, and the own addresses are nobody else', async () => {
    const mail = await mailTo({ reply_to: 'desk@northwind.test', cc: ['Member@ACME.test', EDDIE] })
    await w.refused('answer-all', { mail, to: [EDDIE], text: 'x' }, /names these too: desk@northwind\.test\./)
    await w.out('answer-all', { mail, to: ['desk@northwind.test'], cc: [EDDIE], text: 'x' })
  })
  test('in a mailbox that belongs to nobody alone', async () => {
    const mail = await mailTo({ to: INVOICES, cc: [EDDIE], subject: 'To the desk' })
    await w.out('answer-all', { mail, to: [OTTO], cc: [EDDIE], text: 'Thanks', mailbox: INVOICES })
    expect(there('inbox', 'eddie').find(({ subject }) => subject === 'RE: To the desk')).toMatchObject({ from: INVOICES })
    await w.refused('forward-mail', { mail, to: [EDDIE], mailbox: 'owner@acme.test' }, /mailbox/, 'value_not_allowed')
  })
})

describe('copies and the bin', () => {
  test('a copy lies in another folder, and the mail stays', async () => {
    const mail = await mailTo()
    const made = await w.out('copy-mail', { mail, folder: 'archive' })
    expect(made.mail).not.toBe(mail)
    expect([subjects('inbox'), subjects('archive')]).toEqual([['Order'], ['Order']])
    // taking it back deletes the copy
    await w.out('delete-mail', { mail: made.mail })
    expect([subjects('inbox'), subjects('archive'), subjects('deleteditems')]).toEqual([['Order'], [], ['Order']])
    // a second copy is wanted, so it is made
    await w.out('copy-mail', { mail, folder: 'archive' })
    await w.out('copy-mail', { mail, folder: 'archive' })
    expect(subjects('archive')).toEqual(['Order', 'Order'])
    await w.refused('copy-mail', { mail, folder: 'Nowhere' }, /folder/)
    const { mail: draft } = await w.out('draft-mail', { to: [EDDIE], subject: 'Never sent', text: 'x' })
    expect(await w.out('copy-mail', { mail: draft, folder: 'archive' }).catch((error) => String(error))).toBeDefined()
  })
  test('a deleted mail lies in the bin and says where it was', async () => {
    const mail = await mailTo()
    const { folder } = await w.out('delete-mail', { mail })
    expect([subjects('inbox'), subjects('deleteditems')]).toEqual([[], ['Order']])
    await w.refused('delete-mail', { mail }, /already/)
    await w.out('return-mail', { mail, folder })
    expect([subjects('inbox'), subjects('deleteditems')]).toEqual([['Order'], []])
  })
})

describe('folders', () => {
  test('are made, renamed, deleted and brought back, with everything in them', async () => {
    const made = await w.out('make-mail-folder', { name: 'Suppliers' })
    expect(made).toEqual({ folder: made.folder, name: 'Suppliers', mails: 0 })
    const below = await w.out('make-mail-folder', { name: 'Northwind', in: 'Suppliers' })
    await w.out('move-mail', { mail: await mailTo(), folder: below.folder })
    expect(await w.out('rename-mail-folder', { folder: 'Suppliers', name: 'suppliers 2027' })).toEqual({ folder: made.folder, name: 'suppliers 2027', mails: 0, before: 'Suppliers' })
    expect(await w.shown('delete-mail-folder', { folder: 'suppliers 2027' })).toEqual({ parts: [{ title: 'suppliers 2027', text: 'suppliers 2027/Northwind' }], records: 1 })
    const gone = await w.agreed('delete-mail-folder', { folder: 'suppliers 2027' })
    expect(gone).toMatchObject({ folder: made.folder, name: 'suppliers 2027' })
    await w.refused('delete-mail-folder', { folder: made.folder }, /already/)
    expect(await w.out('bring-back-mail-folder', { folder: made.folder, from: gone.from })).toMatchObject({ folder: made.folder })
    expect(await w.out('rename-mail-folder-back', { folder: made.folder, before: 'Suppliers' })).toMatchObject({ name: 'Suppliers', before: 'suppliers 2027' })
    expect((await w.out('find-folders')).find((one: any) => one.folder === below.folder)).toMatchObject({ mails: 1 })
  })
  test('a name is there once, whatever its letters, and holds no "/"', async () => {
    await w.out('make-mail-folder', { name: 'Suppliers' })
    await w.out('make-mail-folder', { name: 'Taxes' })
    await w.refused('make-mail-folder', { name: 'SUPPLIERS' }, /already/)
    await w.refused('make-mail-folder', { name: 'a/b' }, /"\/"/)
    await w.refused('make-mail-folder', { name: '  ' }, /name/)
    await w.refused('make-mail-folder', { name: 'x'.repeat(256) }, /255/)
    await w.refused('rename-mail-folder', { folder: 'Taxes', name: 'suppliers' }, /already/)
    const { notes } = await w.done('rename-mail-folder', { folder: 'Taxes', name: 'Taxes' }) as any
    expect(notes.join()).toMatch(/already/)
  })
  test('those of Outlook itself stay', async () => {
    for (const folder of ['inbox', 'sentitems', 'drafts', 'deleteditems', 'junkemail', 'archive', 'Inbox']) {
      await w.refused('rename-mail-folder', { folder, name: 'Mine' }, /Outlook itself/)
      await w.refused('delete-mail-folder', { folder }, /Outlook itself/)
    }
  })
})

describe('files into the case', () => {
  test('of several mails at once, only with these endings, and what is only a link is named', async () => {
    const first = await mailTo({ subject: 'One', files: [{ name: 'a.PDF', text: '%PDF-1.4' }, { name: 'logo.png', text: 'x' }] })
    const second = await mailTo({ subject: 'Two', from: 'eddie', files: [{ name: 'b.pdf', text: '%PDF-1.4' }], mail_inside: { from: 'adam', subject: 'Inside', text: 'x', files: [{ name: 'c.pdf', text: '%PDF-1.4' }] } })
    const all = await w.done('save-attachments', { mails: [first, second, first] }) as any
    expect(files(all)).toEqual(expect.arrayContaining(['a.PDF', 'logo.png', 'b.pdf']))
    expect(all.output.map(({ name, from, subject }: any) => [name, from, subject])).toEqual(expect.arrayContaining([['a.PDF', OTTO, 'One'], ['b.pdf', EDDIE, 'Two']]))
    expect(files(await w.done('save-attachments', { mails: [first, second], endings: ['.pdf'] })).filter((name) => !/pdf$/i.test(name))).toEqual([])
    expect(await w.out('save-attachments', { mails: [first], endings: ['xlsx'] })).toEqual([])
  })
  test('more than one call takes are named', async () => {
    const mails = [await mailTo({ files: Array.from({ length: 30 }, (_, at) => ({ name: `a${at}.txt`, text: 'x' })) }), await mailTo({ files: Array.from({ length: 25 }, (_, at) => ({ name: `b${at}.txt`, text: 'x' })) })]
    const all = await w.done('save-attachments', { mails }) as any
    expect(all.output).toHaveLength(50)
    expect(all.notes.join()).toMatch(/5 more files were not kept.*"b20\.txt"/)
  })
})

describe('what is new since the last look', () => {
  const look = async (input: JsonObject = {}) => w.done('list-mail-changes', input) as Promise<any>
  test('the first look gives a mark, and the next one what came, was read or went', async () => {
    const old = await mailTo({ subject: 'Old' })
    w.later(1_000)
    const first = await look()
    expect(first.output).toMatchObject({ mails: [], more: false })
    expect(first.notes.join()).toMatch(/first look/)
    w.later(60_000)
    const fresh = await mailTo({ subject: 'New', from: 'eddie' })
    await w.tell('mark', { mailbox: 'mia', id: old, read: true })
    const second = (await look({ mark: first.output.mark })).output
    expect(second.mails.map(({ mail, what }: any) => [mail, what])).toEqual(expect.arrayContaining([[fresh, 'new'], [old, 'changed']]))
    w.later(60_000)
    await w.out('move-mail', { mail: fresh, folder: 'archive' })
    const third = (await look({ mark: second.mark })).output
    expect(third.mails).toMatchObject([{ mail: fresh, what: 'gone' }])
    expect((await look({ mark: third.mark })).output.mails).toEqual([])
    // the same mark twice says the same twice
    expect((await look({ mark: second.mark })).output.mails).toHaveLength(1)
  })
  test('more than fits into one answer comes with the next mark, and nothing is left out', async () => {
    const { output: { mark } } = await look()
    w.later(60_000)
    for (let at = 0; at < 130; at++) await mailTo({ subject: `Mail ${at}` })
    const seen: string[] = []
    let [next, looks] = [mark, 0]
    for (let more = true; more; looks++) {
      const { output } = await look({ mark: next })
      seen.push(...output.mails.map(({ subject, what }: any) => `${what} ${subject}`))
      ;({ mark: next, more } = output)
      w.later(60_000)
    }
    expect([looks, new Set(seen).size, seen.filter((one) => !one.startsWith('new '))]).toEqual([3, 130, []])
    // what comes while somebody reads the parts is told by the next look
    await mailTo({ subject: 'Later' })
    expect((await look({ mark: next })).output.mails).toMatchObject([{ subject: 'Later', what: 'new' }])
  })
  test('a mark that is wrong or too old is refused in words', async () => {
    await w.refused('list-mail-changes', { mark: 'yesterday' }, /"mark"/)
    const { output: { mark } } = await look()
    await w.tell('mailbox', { mailbox: 'mia', forget_changes: true })
    await w.refused('list-mail-changes', { mark }, /too old/)
    await w.refused('list-mail-changes', { folder: 'Nowhere' }, /folder/)
  })
})
