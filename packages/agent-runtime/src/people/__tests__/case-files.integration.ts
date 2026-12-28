/** The text of a file that a person gave with an answer, for an agent of the same case (#1656). With the real store and the real reader, in its own process. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mediaTypeOf, READABLE_ENDINGS, type TestFile } from '@nexgile/agent-spec/schema'
import { addTryCase, sha256 } from '../../store/index.ts'
import { formOf } from '../../documents/index.ts'
import { bytesTold } from '../../files/index.ts'
import { docxFile, heading, lockedDocx, oldWord, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import { StoredCaseFiles } from '../index.ts'
import { peopleWorld, reasonQuestion, type PeopleWorld } from './world.ts'

let w: PeopleWorld
let files: StoredCaseFiles
beforeAll(async () => {
  w = await peopleWorld()
  files = new StoredCaseFiles({ store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
}, 30_000)
afterAll(() => w?.drop())

/** Sam gives the file in a new case. */
async function given(name: string, bytes: Uint8Array | string, type = 'application/octet-stream') {
  const runId = await w.newRun()
  const { questionId } = await w.questions.ask(reasonQuestion(w, runId))
  const added = await w.questions.addFile({ areaId: 'finance', questionId, person: 'sam', field: 'photo', name, type, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes })
  if (added.kind !== 'taken') throw new Error(`The file was not taken: ${JSON.stringify(added)}`)
  const [run] = await w.sql<Array<{ case_id: string }>>`select case_id from runs where id = ${runId}`
  return { runId, id: added.file.id, scope: { areaId: 'finance', caseId: run!.case_id } }
}
const read = async (...file: Parameters<typeof given>) => {
  const { id, scope } = await given(...file)
  return files.read(scope, id)
}

test('PDF, Word, web pages, tables and plain text, by the name of the file or by what the browser said', async () => {
  const pdf = pdfFile([{ lines: ['We have moved.'] }, { lines: ['Yours, Ada'] }])
  expect(await read('Letter.PDF', pdf)).toEqual({ name: 'Letter.PDF', kind: 'text', parts: [{ place: 'Page 1', text: 'We have moved.' }, { place: 'Page 2', text: 'Yours, Ada' }], notes: [] })
  expect(await read('no ending', pdf, 'application/pdf')).toMatchObject({ kind: 'text', parts: [{ text: 'We have moved.' }, {}] })
  expect(await read('Contract.docx', docxFile(heading('Returns') + paragraph('Within 14 days.')))).toMatchObject({ kind: 'text', parts: [{ place: 'Returns', text: 'Within 14 days.' }] })
  expect(await read('mail.html', '<p>Dear all</p><script>alert(1)</script>')).toMatchObject({ kind: 'text', parts: [{ text: 'Dear all' }] })
  expect(await read('prices.csv', 'item;price\nlamp;5')).toMatchObject({ kind: 'text', parts: [{ text: expect.stringContaining('lamp') }] })
  expect(await read('note.txt', 'Müller called.')).toMatchObject({ kind: 'text', parts: [{ text: 'Müller called.' }] })
})

test('a file without a text says why, and one that is not what it says brings nothing down', async () => {
  for (const [name, bytes, why, type] of [
    ['IMG_1.jpg', new Uint8Array([0xff, 0xd8, 0xff]), 'other_kind', 'image/jpeg'], ['scan.pdf', pdfFile([{ isScan: true }]), 'scan'], ['secret.pdf', pdfFile([{ lines: ['x'] }], { password: 'p' }), 'password'],
    ['secret.docx', lockedDocx(), 'password'], ['old.doc', oldWord(), 'old_word'], ['empty.txt', ' \n ', 'empty'], ['not a.pdf', '<html>', 'damaged'], ['table.xlsx', 'PK', 'other_kind', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ] as const)
    expect([name, await read(name, bytes, type)]).toEqual([name, { name, kind: 'no_text', why }])
})

test('only in its own case and its own area, and only when there is one', async () => {
  const [mine, other] = [await given('note.txt', 'mine'), await given('note.txt', 'theirs')]
  expect(await files.read(mine.scope, mine.id)).toMatchObject({ kind: 'text' })
  expect(await files.read(mine.scope, other.id)).toBeNull()
  expect(await files.read({ ...mine.scope, areaId: 'sales' }, mine.id)).toBeNull()
  for (const id of ['', 'INV-1', 'file-', `file-${crypto.randomUUID()}`, "'; drop table runs; --", 'x'.repeat(100_000)]) expect(await files.read(mine.scope, id)).toBeNull()
})

test('one that is lost, or that somebody changed in the object store, is not read', async () => {
  const { runId, id, scope } = await given('note.txt', 'the true words')
  const [row] = await w.sql<Array<{ digest: string }>>`select digest from question_files where id = ${id}`
  await w.t.store.objects.put(`finance/runs/${runId}/${row!.digest}`, new TextEncoder().encode('other words'))
  expect(await files.read(scope, id)).toEqual({ name: 'note.txt', kind: 'no_text', why: 'lost' })
  await w.t.store.objects.deleteUnder(`finance/runs/${runId}/`)
  expect(await files.read(scope, id)).toEqual({ name: 'note.txt', kind: 'no_text', why: 'lost' })
})

test('whoever ends the step ends the reading', async () => {
  const { id, scope } = await given('long.txt', 'line of a text\n'.repeat(300_000))
  await expect(files.read(scope, id, AbortSignal.abort(new Error('The run was canceled')))).rejects.toThrow('The run was canceled')
})

describe('a made-up file of a test or a try, of which only the text is there (#1691)', () => {
  const told = async (file: TestFile) => {
    const runId = await w.newRun()
    const { questionId } = await w.questions.ask(reasonQuestion(w, runId))
    const added = await w.questions.addFile({ areaId: 'finance', questionId, person: 'sam', field: 'photo', name: file.name, type: mediaTypeOf(file.name), ...bytesTold(file) })
    if (added.kind !== 'taken') throw new Error(`The file was not taken: ${JSON.stringify(added)}`)
    const [run] = await w.sql<Array<{ case_id: string }>>`select case_id from runs where id = ${runId}`
    return files.read({ areaId: 'finance', caseId: run!.case_id }, added.file.id)
  }

  test('the check knows the same readable files as the reader, and an agent gets the text of each', async () => {
    expect(READABLE_ENDINGS.filter((ending) => formOf(`letter.${ending}`) === null)).toEqual([])
    // the other way round: what the reader knows, a test may write with a text
    for (const ending of ['pdf', 'docx', 'docm', 'dotx', 'html', 'htm', 'md', 'markdown', 'csv', 'tsv', 'txt', 'text', 'log', 'json', 'xml', 'yaml', 'yml']) expect(READABLE_ENDINGS).toContain(ending)
    for (const ending of READABLE_ENDINGS) expect([ending, await told({ name: `letter.${ending}`, text: 'Within 14 days.' })]).toMatchObject([ending, { kind: 'text', parts: [{ text: 'Within 14 days.' }] }])
    expect(await told({ name: 'letter.pdf', text: 'Within 14 days.' })).toMatchObject({ parts: [{ place: 'Page 1' }] })
    expect(await told({ name: 'letter.docx', text: '# Returns\n\nWithin 14 days.' })).toMatchObject({ parts: [{ place: 'Returns', text: 'Within 14 days.' }] })
  })

  test('without a text, an agent hears why, as from a real file', async () => {
    const why = async (name: string) => (await told({ name })) as unknown
    expect(await why('damage.jpg')).toEqual({ name: 'damage.jpg', kind: 'no_text', why: 'other_kind' })
    expect(await why('Letter.DOC')).toEqual({ name: 'Letter.DOC', kind: 'no_text', why: 'old_word' })
    expect(await why('scan.pdf')).toEqual({ name: 'scan.pdf', kind: 'no_text', why: 'scan' })
    expect(await why('letter.docx')).toEqual({ name: 'letter.docx', kind: 'no_text', why: 'empty' })
    expect(await why('letter.txt')).toEqual({ name: 'letter.txt', kind: 'no_text', why: 'empty' })
  })

  test('its kind is what a browser says, so that a form can refuse it', () => {
    expect([mediaTypeOf('letter.pdf'), mediaTypeOf('damage.HEIC'), mediaTypeOf('letter')]).toEqual(['application/pdf', 'image/heic', 'application/octet-stream'])
  })
})

test('a try that went on from another one reads its files, and nobody else does', async () => {
  const { id, scope: { caseId: first } } = await given('note.txt', 'of the first try')
  const at = new Date()
  /** A case of a try, after another one. */
  const after = async (fromTry?: string) => {
    const caseId = crypto.randomUUID()
    await w.t.store.inArea('finance', (tx) => addTryCase(tx, { package: 'refunds', workflow: 'refund', key: sha256(caseId), caseId, runId: crypto.randomUUID(), until: at, at, fromTry }), 'test')
    return caseId
  }
  const second = await after(first)
  const third = await after(second)
  const other = await after(await after())
  const reads = async (caseId: string) => (await files.read({ areaId: 'finance', caseId }, id))?.kind ?? null
  expect([await reads(first), await reads(second), await reads(third), await reads(other)]).toEqual(['text', 'text', 'text', null])
})
