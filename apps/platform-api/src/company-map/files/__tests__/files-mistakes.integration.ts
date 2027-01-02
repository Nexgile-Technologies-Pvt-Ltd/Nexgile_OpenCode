/** Files with mistakes in them (USE-9): nothing comes in, and the answer names all of them with the line and the field. And everything that is no file of a map. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rawTar, zipped } from '../../../../../../packages/agent-spec/src/release/__tests__/helpers.ts'
import { digestOf } from '../../../studio/ontology/store.ts'
import { asEntry, type CompanyEntry } from '../../store.ts'
import { counted, filesWorld, smallMap, zipOf, type Files, type FilesWorld } from './files-world.ts'

let m: FilesWorld
let out: Files
beforeAll(async () => {
  m = await filesWorld('wrong')
  await smallMap(m)
  out = await m.out(m.editor)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const REST = 'source: { kind: database, ref: crm }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n'
const number = (id: string, more: string) => `id: ${id}\ntitle: ${id}\ndescription: A number.\n${more}${REST}`
const mistakesIn = async (files: Record<string, string | Uint8Array>, who = m.editor) => {
  const before = await m.writes()
  const { mistakes, mistakesTotal, seen } = await m.compare(files, who)
  expect([seen, mistakesTotal]).toEqual([null, mistakes.length])
  // and nothing comes in, whatever somebody says that they saw
  const taken = await m.takeAnswer(files, null, who)
  expect([taken.status, taken.body.error.code, taken.body.error.details.length]).toEqual([400, 'validation_failed', mistakes.length])
  expect(await m.writes()).toBe(before)
  return mistakes.map(({ file, line, field, message }) => [file, line, field, message])
}

test('a mistake in the middle: nothing comes in, and every mistake is named with its file, line and field', async () => {
  const files = {
    ...out,
    'ontology/numbers/turnover.yaml': out['ontology/numbers/turnover.yaml']!.replace('sum(amount)', 'sum(amuont)'),
    'ontology/objects/invoice.yaml': out['ontology/objects/invoice.yaml']!.replace('title: Object invoice', 'title: Invoices'),
    'ontology/numbers/good.yaml': number('good', 'object: invoice\nformula: count()\n'),
    'ontology/numbers/open.yaml': 'id: open\ntitle: "Open\nobject: invoice\n',
    'ontology/numbers/lost.yaml': number('lost', 'object: parcel\nformula: count()\n'),
    'ontology/numbers/strange.yaml': number('strange', 'object: invoice\nformula: count()\nsum_of: amount\n'),
    'ontology/numbers/elsewhere.yaml': number('elsewhere', 'object: invoice\nformula: count()\n').replace('ref: crm', 'ref: stockroom'),
    'ontology/links/invoice-customer.yaml': out['ontology/links/invoice-customer.yaml']!.replace('fields: [customer]', 'fields: [buyer]'),
    // it names a file that nobody can read: that one says what is wrong
    'ontology/examples/open-ones.yaml': `id: open-ones\ntitle: How many\nquestion: How many?\nquery: SELECT count() FROM invoice\nanswer: { number: open }\n${REST}`,
  }
  const found = await mistakesIn(files)
  // the quote that nobody closed is in line 2, where it has to be closed, and not where the file ends
  expect(found.map(([file, line, field]) => [String(file).replace('ontology/', ''), line, field])).toEqual([
    ['examples/open-ones.yaml', 5, 'answer'], ['links/invoice-customer.yaml', 5, 'from.fields.0'], ['numbers/elsewhere.yaml', null, ''], ['numbers/lost.yaml', 4, 'object'], ['numbers/open.yaml', 2, ''],
    ['numbers/strange.yaml', 6, 'sum_of'], ['numbers/turnover.yaml', 7, 'formula'],
  ])
  console.info(found.map((one) => one.join(' | ')).join('\n'))
})

test('names of people and sources that are not here, and of entries that somebody took out', async () => {
  expect(await mistakesIn({ 'ontology/numbers/a.yaml': number('a', 'object: invoice\nformula: count()\n').replace('role:sales-lead', 'person:nobody@a.test') })).toEqual([['ontology/numbers/a.yaml', 7, 'owner', 'Nobody in this organisation is called "person:nobody@a.test".']])
  await m.addApproved('object/gone', { source: { kind: 'database', ref: 'crm' } })
  await m.decide('object/gone', { decision: 'take_out', revision: (await m.entry('object/gone')).revision, note: 'Old.' })
  expect(await mistakesIn({ 'ontology/numbers/a.yaml': number('a', 'object: gone\nformula: count()\n') })).toEqual([['ontology/numbers/a.yaml', 4, 'object', expect.stringContaining('"gone"')]])
  // also with a file of it: what was taken out stays out
  expect((await m.compare({ ...out, 'ontology/objects/gone.yaml': out['ontology/objects/customer.yaml']!.replaceAll('customer', 'gone'), 'ontology/numbers/a.yaml': number('a', 'object: gone\nformula: count()\n') })).mistakesTotal).toBe(1)
})

test('what the map says already is no mistake, whatever it says', async () => {
  // an entry of before, as no rule of today would take it
  const org = m.c.orgA.id
  const [row] = (await m.w.t.admin`select content from company_map_entries where org_id = ${org} and entry_id = 'client' and kind = 'word'`) as unknown as [{ content: Record<string, unknown> }]
  const content = { ...row.content, made_up: 'of before' }
  const digest = await digestOf(asEntry({ kind: 'word', content } as unknown as CompanyEntry))
  for (const table of ['company_map_entries', 'company_map_texts']) await m.w.t.admin`update ${m.w.t.admin(table)} set content = ${content}::json, digest = ${digest} where org_id = ${org} and entry_id = 'client' and kind = 'word'`
  const files = await m.out(m.editor)
  expect(files['ontology/words/client.yaml']).toContain('made_up: of before')
  expect(await m.compare(files)).toMatchObject({ counts: counted({ same: 6 }), mistakes: [] })
  // somebody who changes it repairs it
  const changed = { ...files, 'ontology/words/client.yaml': files['ontology/words/client.yaml']!.replace('title: Word client', 'title: Client') }
  expect((await mistakesIn(changed)).map(([, line, field]) => [line, field])).toEqual([[expect.any(Number), 'made_up']])
})

test('more mistakes than an answer holds: the number says how many', async () => {
  const many = Object.fromEntries(Array.from({ length: 350 }, (_, n) => [`ontology/numbers/n-${n}.yaml`, number(`n-${n}`, 'object: parcel\nformula: count()\n')]))
  const { mistakes, mistakesTotal } = await m.compare(many)
  expect([mistakes.length, mistakesTotal]).toEqual([200, 350])
  const taken = await m.takeAnswer(many, null)
  expect([taken.status, taken.body.error.message, taken.body.error.details.length]).toEqual([400, 'Nothing came in, because there are 350 mistakes in these files. Compare them first: it says where.', 200])
})

test('archives that do harm', async () => {
  const words = 'ontology/words/client.yaml'
  expect(await mistakesIn({ ...out, '../../etc/passwd': 'x' })).toEqual([['../../etc/passwd', null, '', 'This name leads out of its folder.']])
  const link = zipped(rawTar([{ path: words, kind: '2', link: '/etc/passwd', content: '' }]))
  const answer = await m.request(m.editor, 'POST', m.path('/compare'), link, { 'content-type': 'application/gzip' })
  expect(answer.body.mistakes).toEqual([{ file: words, line: null, column: null, field: '', message: 'This is a link to another place, and nobody goes there. Put the file itself here.' }])
  const bomb = `id: client\ntitle: &a [x, x, x]\ndescription: [*a, *a, *a]\n`
  expect((await mistakesIn({ [words]: bomb }))[0]!.slice(0, 2)).toEqual([words, 2])
  const text = { [words]: `${out[words]!}also: ["<script>alert(1)</script>", "'; drop table company_map_entries; --"]\n` }
  expect((await m.compare(text)).counts).toEqual(counted({ changed: 1, missing: 5 }))
})

test('what is no set of files: a sentence that says so, and nothing changes', async () => {
  const before = await m.writes()
  const send = (path: string, body: Uint8Array | undefined, headers?: Record<string, string>) => m.request(m.editor, 'POST', m.path(path), body, headers)
  const seen = `?seen=sha256:${'0'.repeat(64)}`
  for (const path of ['/compare', seen]) {
    const answers = [
      await send(path, new Uint8Array()), await send(path, new TextEncoder().encode('{"entries": []}')), await send(path, zipOf(out).slice(0, 200)), await send(path, zipOf({ 'README.md': '# x' })),
      await send(path, zipOf(out), { 'content-type': 'application/json' }), await send(path, new Uint8Array(32 * 1024 * 1024 + 1)),
    ]
    expect(answers.map(({ status, body }) => [status, body.error.details?.[0]?.message ?? body.error.message])).toEqual([
      [400, 'These are not the files of a company map. Send them as a zip or as tar.gz.'], [400, 'These are not the files of a company map. Send them as a zip or as tar.gz.'], [400, 'This archive is damaged, or a part of it is missing. Pack the files again.'],
      [400, 'There is no company map in this archive: neither a file "company-map.yaml" nor a folder "ontology".'], [415, expect.any(String)], [413, expect.any(String)],
    ])
  }
  for (const query of ['', '?seen=x', `${seen}&again=maybe`, `${seen}&all=true`]) {
    const answer = await send(query, zipOf(out))
    expect([query, answer.status, answer.body.error.details[0].path]).toEqual([query, 400, expect.stringMatching(/seen|again|all/)])
  }
  expect((await m.request(m.editor, 'GET', m.path('?as=rar'))).status).toBe(400)
  expect(await m.writes()).toBe(before)
})
