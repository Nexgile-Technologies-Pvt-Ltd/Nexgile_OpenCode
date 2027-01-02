/** The company map as files (USE-9, docs/cloud/company-map-as-code.md): out, changed by hand, in again as drafts, and approved by somebody. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { gunzipSync } from 'node:zlib'
import { entriesIn } from '@nexgile/agent-spec/as-file'
import { counted, filesWorld, smallMap, type Files, type FilesWorld } from './files-world.ts'

let m: FilesWorld
const TURNOVER = 'ontology/numbers/turnover.yaml'
const INVOICE = 'ontology/objects/invoice.yaml'
beforeAll(async () => {
  m = await filesWorld('files')
  await smallMap(m)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

/** A file that the map has, with one text instead of another. */
const edited = (files: Files, path: string, before: string, after: string): Files => {
  if (!files[path]?.includes(before)) throw new Error(`${path} does not say "${before}"`)
  return { ...files, [path]: files[path]!.replace(before, after) }
}
const results = ({ entries }: Awaited<ReturnType<FilesWorld['compare']>>) => entries.map(({ kind, id, becomes, beside, changes }) => [`${kind}/${id}`, becomes, beside, changes.map(({ path, before, after }) => [path.join('.'), before, after])])
const audit = async (action: string) => (await m.w.t.admin`select actor_type, actor_id, details from audit_events where org_id = ${m.c.orgA.id} and action = ${action} order by occurred_at desc limit 1`)[0] as { actor_type: string; actor_id: string; details: Record<string, unknown> }

test('one file for each entry that somebody approved, in the format of a package, with its reasons and without its state', async () => {
  const out = await m.out()
  expect(Object.keys(out).sort()).toEqual([
    'company-map.yaml', 'ontology/links/invoice-customer.yaml', 'ontology/numbers/in-stock.yaml', TURNOVER, 'ontology/objects/customer.yaml', INVOICE, 'ontology/objects/order.yaml',
    'ontology/things/customer.yaml', 'ontology/words/client.yaml',
  ])
  expect(out['company-map.yaml']).toBe('format: nexgile.company-map/v1\n')
  expect(out[TURNOVER]).toBe(`id: turnover
title: Number turnover
description: |-
  All invoices.
  Also those that nobody has paid: "open" ones, too.
object: invoice
formula: sum(amount)
unit: EUR
day: day
source: { kind: database, ref: crm }
owner: person:${m.editor.userId}
valid: { from: ${(await m.entry('number/turnover')).content.valid ? ((await m.entry('number/turnover')).content.valid as { from: string }).from : ''}, until: null }
`)
  expect(Object.values(out).filter((text) => /state:|approved:|draft/.test(text))).toEqual([])
  expect(await audit('company_map.files_given')).toMatchObject({ actor_type: 'user', actor_id: m.admin.userId, details: { entries: 8 } })
  const packed = await m.request(m.admin, 'GET', m.path('?as=tar.gz'))
  expect([packed.headers.get('content-type'), packed.headers.get('content-disposition')]).toEqual(['application/gzip', expect.stringMatching(/filename="[a-z0-9-]+-company-map\.tar\.gz"/)])
  expect(gunzipSync(packed.bytes).length).toBeGreaterThan(0)
  expect(Object.fromEntries(entriesIn(packed.bytes)!.map((one) => [one.name, new TextDecoder().decode(one.read())]))).toEqual(out)
})

test('out and in again changes nothing, and the same map gives the same bytes', async () => {
  const before = await m.writes()
  const archive = await m.archive()
  expect(await m.compare(archive, m.admin)).toEqual({ seen: null, files: 8, counts: counted({ same: 8 }), entries: [], mistakesTotal: 0, mistakes: [], othersTotal: 0, others: [], saysState: 0 })
  const taken = await m.takeAnswer(archive, null, m.admin)
  expect([taken.status, taken.body]).toEqual([200, { counts: counted({ same: 8 }) }])
  expect(await m.writes()).toBe(before)
  m.w.clock.now += 86_400_000
  expect(Buffer.compare(await m.archive(), archive)).toBe(0)
  m.w.clock.now -= 86_400_000
})

test('a change in a file is a draft, and counts when somebody else approved it', async () => {
  const files = edited(await m.out(m.editor), TURNOVER, 'sum(amount)', 'count()')
  const compared = await m.compare(files)
  expect(results(compared)).toEqual([['number/turnover', 'changed', false, [['formula', 'sum(amount)', 'count()']]]])
  expect(compared.counts).toEqual(counted({ changed: 1, same: 5 }))
  const taken = await m.takeAnswer(files, compared.seen)
  expect([taken.status, taken.body]).toEqual([200, { counts: compared.counts }])
  const entry = await m.entry('number/turnover')
  expect([entry.state, entry.content.formula, entry.counts]).toEqual(['draft', 'count()', true])
  expect(await audit('company_map.drafts_put')).toMatchObject({ actor_type: 'user', actor_id: m.editor.userId, details: { from: 'files' } })
  // what counts is still the old one, and so are the files
  expect((await m.out())[TURNOVER]).toContain('sum(amount)')
  // whoever wrote it does not approve it
  await m.give(m.editor, ['company_map.approve'])
  expect((await m.refused(m.send('number/turnover', { decision: 'approve', seen: entry.digest, revision: entry.revision }, m.editor))).reason).toBe('you_wrote')
  await m.takeRights(m.editor)
  await m.approve('number/turnover')
  expect((await m.out())[TURNOVER]).toContain('count()')
  expect((await m.out(m.viewer))[TURNOVER]).toContain('count()')
})

test('the same files twice: the second time nothing happens, also at the same moment and with what was seen before', async () => {
  const files = edited(await m.out(m.editor), INVOICE, 'Made up for a test.', 'What we send to a customer.')
  const { seen, counts } = await m.compare(files)
  const before = await m.writes()
  const answers = await Promise.all([m.takeAnswer(files, seen), m.takeAnswer(files, seen), m.takeAnswer(files, seen)])
  expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
  expect(answers.map(({ body }) => body.counts.changed).sort()).toEqual([0, 0, counts.changed])
  expect(await m.writes()).toBe(before + 1)
  expect((await m.takeAnswer(files, seen)).body).toEqual({ counts: counted({ same: 6 }) })
  await m.approve('object/invoice')
})

test('a new file is a new entry, also several that need each other', async () => {
  const files = {
    ...(await m.out(m.editor)),
    'ontology/objects/parcel.yaml': 'id: parcel\ntitle: Parcel\ndescription: What we send.\ntable: sales.parcels\nkey: [number]\nfields:\n  number: { type: string, title: Number }\n  invoice: { type: string, title: Invoice }\nquestions:\n  connection: crm\n  rows: [{ who: role:sales, all: true }]\nsource: { kind: database, ref: crm }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n',
    'ontology/links/parcel-invoice.yaml': 'id: parcel-invoice\ntitle: belongs to\nfrom: { object: parcel, fields: [invoice] }\nto: { object: invoice, fields: [number] }\nmany: from\nsource: { kind: database, ref: crm }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n',
    'ontology/numbers/parcels.yaml': 'id: parcels\ntitle: Parcels\ndescription: How many we sent.\nobject: parcel\nformula: count()\nsource: { kind: database, ref: crm }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n',
    'company-map.yaml': 'format: nexgile.company-map/v1\nareas:\n  number/parcels: Logistics\n  number/turnover: Finance\n',
  }
  const compared = await m.compare(files)
  expect(results(compared)).toEqual([['link/parcel-invoice', 'new', false, []], ['number/parcels', 'new', false, []], ['object/parcel', 'new', false, []]])
  expect(compared.counts).toEqual(counted({ new: 3, same: 6, areas: 1 }))
  await m.take(files)
  expect([(await m.entry('number/parcels')).area, (await m.entry('number/turnover')).area, (await m.entry('number/turnover')).state]).toEqual(['Logistics', 'Finance', 'approved'])
  for (const key of ['object/parcel', 'link/parcel-invoice', 'number/parcels']) await m.approve(key)
  expect((await m.out())['company-map.yaml']).toBe(files['company-map.yaml'])
  expect((await m.compare(await m.out(m.editor))).counts).toEqual(counted({ same: 9 }))
})

test('what is not in the files stays, and the answer says how many', async () => {
  const before = await m.writes()
  const { counts, seen } = await m.compare({ [TURNOVER]: (await m.out())[TURNOVER]! })
  expect([counts, seen]).toEqual([counted({ same: 1, missing: 8 }), null])
  expect(await m.writes()).toBe(before)
})

test('what a person is writing is not overwritten: a colleague waits beside it, a program always', async () => {
  const files = await m.out(m.editor)
  const theirs = await m.token(m.editor, ['company_map:write', 'company_map:read'])
  // a program, and the entry counts
  const byProgram = edited(files, 'ontology/objects/customer.yaml', 'Made up for a test.', 'Says a program.')
  const compared = await m.compare(byProgram, theirs)
  expect(results(compared)).toEqual([['object/customer', 'changed', true, [['description', 'Made up for a test.', 'Says a program.']]]])
  await m.take(byProgram, theirs)
  const waits = await m.entry('object/customer')
  expect([waits.state, waits.content.description, waits.proposals.map(({ changes }) => changes.map(({ after }) => after))]).toEqual(['approved', 'Made up for a test.', [['Says a program.']]])
  expect((await m.compare(byProgram, theirs)).counts).toEqual(counted({ waits: 1, same: 8 }))
  // the admin writes, and the editor brings in files
  const now = await m.entry('number/turnover')
  await m.decide('number/turnover', { decision: 'change', revision: now.revision, content: { ...now.content, title: 'Turnover of the admin' } })
  expect((await m.entry('number/turnover')).title).toBe('Turnover of the admin')
  const mine = edited(files, TURNOVER, 'title: Number turnover', 'title: Turnover of the editor')
  const beside = await m.compare(mine)
  expect(results(beside)).toEqual([['number/turnover', 'changed', true, [['title', 'Turnover of the admin', 'Turnover of the editor']]]])
  await m.take(mine)
  const both = await m.entry('number/turnover')
  expect([both.title, both.proposals.map(({ changes }) => changes.map(({ before, after }) => [before, after]))]).toEqual(['Turnover of the admin', [[['Turnover of the admin', 'Turnover of the editor']]]])
  // the one who wrote the draft takes the place of it
  const own = edited(files, TURNOVER, 'title: Number turnover', 'title: Turnover')
  expect(results(await m.compare(own, m.admin))[0]!.slice(0, 3)).toEqual(['number/turnover', 'changed', false])
  await m.take(own, m.admin)
  expect((await m.entry('number/turnover')).title).toBe('Turnover')
  await m.approve('number/turnover', m.owner)
})

test('somebody writes between the comparing and the bringing in: nothing comes in, and it says so', async () => {
  const files = edited(await m.out(m.editor), 'ontology/words/client.yaml', 'What people say for it.', 'What Sales says for it.')
  const { seen } = await m.compare(files)
  const word = await m.entry('word/client', m.editor)
  await m.decide('word/client', { decision: 'change', revision: word.revision, content: { ...word.content, title: 'Client or buyer' } }, m.editor)
  const before = await m.writes()
  const answer = await m.takeAnswer(files, seen)
  expect([answer.status, answer.body.error.code, answer.body.error.details, answer.body.error.message]).toEqual([409, 'conflict', { reason: 'changed' }, 'The map says something else now than when you compared these files with it. Compare them again.'])
  expect(await m.writes()).toBe(before)
  // a write somewhere else does not matter
  const again = await m.compare(files)
  await m.add('word/buyer', { source: { kind: 'person', ref: 'Sales' } })
  expect((await m.takeAnswer(files, again.seen)).status).toBe(200)
  await m.approve('word/client')
})

test('a file that nobody brought up to date does not take the map back, until somebody says so', async () => {
  const old = await m.out(m.editor)
  await m.take(edited(old, TURNOVER, 'title: Turnover', 'title: Turnover with tax'))
  await m.approve('number/turnover')
  const before = await m.writes()
  const compared = await m.compare(old)
  expect(results(compared)).toEqual([['number/turnover', 'older', false, [['title', 'Turnover with tax', 'Turnover']]]])
  expect(await m.take(old)).toEqual(compared.counts)
  expect([await m.writes(), (await m.entry('number/turnover')).title]).toEqual([before, 'Turnover with tax'])
  await m.take(old, m.editor, { again: true })
  expect([(await m.entry('number/turnover')).title, (await m.entry('number/turnover')).state]).toEqual(['Turnover', 'draft'])
  await m.approve('number/turnover')
})

test('what somebody rejected or turned down does not come back with the same files', async () => {
  const files = edited(await m.out(m.editor), TURNOVER, 'title: Turnover', 'title: A title that nobody wants')
  await m.take(files)
  const draft = await m.entry('number/turnover')
  await m.decide('number/turnover', { decision: 'reject', means: 'back', revision: draft.revision, note: 'Too long.' })
  expect((await m.entry('number/turnover')).title).not.toBe('A title that nobody wants')
  expect(results(await m.compare(files))[0]!.slice(0, 3)).toEqual(['number/turnover', 'refused', false])
  const before = await m.writes()
  expect((await m.take(files)).refused).toBe(1)
  expect(await m.writes()).toBe(before)
  // a program, and somebody turns its change down
  const token = await m.token(m.editor, ['company_map:write'])
  const other = edited(await m.out(m.editor), INVOICE, 'What we send to a customer.', 'A bill.')
  await m.take(other, token)
  const invoice = await m.entry('object/invoice')
  await m.decide('object/invoice', { decision: 'turn_down', proposal: invoice.proposals[0]!.digest, revision: invoice.revision })
  expect((await m.compare(other, token)).counts.refused).toBe(1)
  expect((await m.take(other, token)).refused).toBe(1)
  expect((await m.entry('object/invoice')).proposals).toEqual([])
  await m.take(other, token, { again: true })
  expect((await m.entry('object/invoice')).proposals).toHaveLength(1)
})

test('what was taken out of the map stays out', async () => {
  const files = await m.out(m.editor)
  const number = await m.entry('number/parcels')
  await m.decide('number/parcels', { decision: 'take_out', revision: number.revision, note: 'Nobody uses it.' })
  const compared = await m.compare(files)
  expect(results(compared)).toEqual([['number/parcels', 'out', false, []]])
  expect(compared.seen).toBeNull()
  expect((await m.take(files, m.editor, { again: true })).out).toBe(1)
  expect(Object.keys(await m.out())).not.toContain('ontology/numbers/parcels.yaml')
})

test('a file that says that it is approved is a draft all the same, and the answer says so', async () => {
  const files = {
    'ontology/words/purchaser.yaml': `id: purchaser\ntitle: Purchaser\ndescription: Another word.\nstands_for: { thing: customer }\nsource: { kind: person, ref: Sales }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\nstate: approved\napproved: { by: person:${m.admin.userId}, at: 2026-01-01T00:00:00Z }\n`,
  }
  expect((await m.compare(files)).saysState).toBe(1)
  await m.take(files)
  const entry = await m.entry('word/purchaser')
  expect([entry.state, entry.approved, entry.counts]).toEqual(['draft', null, false])
})

test('an address of a colleague is that colleague, and the next files say their id', async () => {
  const files = edited(await m.out(m.editor), 'ontology/things/customer.yaml', `person:${m.editor.userId}`, `person:${m.admin.email.toUpperCase()}`)
  await m.take(files)
  expect((await m.entry('thing/customer')).owner).toBe(`person:${m.admin.userId}`)
  expect((await m.compare(files)).counts.same).toBe(8)
  await m.approve('thing/customer')
  expect((await m.out())['ontology/things/customer.yaml']).toContain(`owner: person:${m.admin.userId}\n`)
})

test('files of any program: with CRLF and a byte order mark, in a folder, in another order, with other endings', async () => {
  const out = await m.out(m.editor)
  const windows = Object.fromEntries(Object.entries(out).map(([path, text]) => [`map-main/${path.replace(/\.yaml$/, '.yml')}`, `\uFEFF${text.replaceAll('\n', '\r\n')}`]))
  const same = Object.keys(out).length - 1
  expect((await m.compare({ 'map-main/README.md': '# Our map\n', 'map-main/.gitignore': 'x', ...windows })).counts).toEqual(counted({ same }))
  expect((await m.compare({ 'map-main/README.md': '# Our map\n', ...windows })).others).toEqual(['README.md'])
  const packed = await m.request(m.editor, 'GET', m.path('?as=tar.gz'))
  const answer = await m.request(m.editor, 'POST', m.path('/compare'), packed.bytes, { 'content-type': 'application/gzip' })
  expect(answer.body.counts).toEqual(counted({ same }))
})

test('a map comes into an empty organisation, and is the same one after it was approved', async () => {
  const { orgB, members: { B } } = m.c
  const files = await m.out()
  const parts = Object.keys(files).length - 1
  // neither its people nor its sources are there
  const strange = await m.compare(files, B.editor, orgB.id)
  expect([strange.seen, strange.counts.new, strange.mistakesTotal]).toEqual([null, parts, expect.any(Number)])
  expect(new Set(strange.mistakes.map(({ field, message }) => [field, message.replace(/"[^"]*"/, '…')].join(': ')))).toEqual(new Set(['owner: Nobody in this organisation is called ….', ': There is no source … that you can ask. Leave this file out, or let somebody bring it in who can.']))
  for (const name of ['CRM', 'ERP']) await m.source(name, undefined, orgB.id)
  const theirs = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replaceAll(/person:[0-9a-f-]{36}/g, 'role:sales-lead')]))
  expect(await m.take(theirs, B.editor, { orgId: orgB.id })).toEqual(counted({ new: parts }))
  expect(await m.out(B.admin, orgB.id)).toEqual({ 'company-map.yaml': 'format: nexgile.company-map/v1\n' })
  await m.approveAll(orgB.id, B.admin)
  expect(await m.out(B.admin, orgB.id)).toEqual(theirs)
  // and A has nothing of it
  expect(await m.out()).toEqual(files)
})
