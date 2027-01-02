/** The text of a file that a person gave with an answer, for an agent of the same case (#1656). With the real store and the real reader, in its own process. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mediaTypeOf, PICTURE_ENDINGS, READABLE_ENDINGS, type TestFile } from '@nexgile/agent-spec/schema'
import { bombFile, zipFile } from '@nexgile/file-readers/testing/archive-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { addTryCase, sha256 } from '../../store/index.ts'
import { createDocumentReader, formOf } from '../../documents/index.ts'
import { bytesTold } from '../../files/index.ts'
import { docxFile, heading, lockedDocx, oldWord, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import type { PageOfFile } from '../../recognition/index.ts'
import { MOST_PICTURES, StoredCaseFiles } from '../index.ts'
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

test('a file is opened once for all who ask one after the other, and each time it has to be there still', async () => {
  const real = createDocumentReader()
  const opened: string[] = []
  const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
  const counting = new StoredCaseFiles({ store: w.t.store, keys, reader: { ...real, read: (form, ...more) => (opened.push(form), real.read(form, ...more)) } })
  const { runId, id, scope } = await given('letter.pdf', pdfFile([{ lines: ['We have moved.'] }]))
  const first = await counting.read(scope, id)
  expect(first).toMatchObject({ kind: 'text', parts: [{ text: 'We have moved.' }] })
  expect([await counting.read(scope, id), await counting.read(scope, id)]).toEqual([first, first])
  expect(opened).toEqual(['pdf'])
  // a scan has no text, and that is no other one a moment later. What is damaged is opened again: the machine may have had no room for it
  const scan = await given('scan.pdf', pdfFile([{ isScan: true }]))
  const damaged = await given('not a.pdf', '<html>')
  for (const one of [scan, scan, damaged, damaged]) expect(await counting.read(one.scope, one.id)).toMatchObject({ kind: 'no_text' })
  expect(opened).toEqual(['pdf', 'pdf', 'pdf', 'pdf'])

  expect(await counting.read({ ...scope, areaId: 'sales' }, id)).toBeNull()
  expect(await counting.read(scan.scope, id)).toBeNull()
  await w.t.store.objects.deleteUnder(`finance/runs/${runId}/`)
  expect(await counting.read(scope, id)).toEqual({ name: 'letter.pdf', kind: 'no_text', why: 'lost' })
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

test('the tables in a file belong to the person who gave it with an answer, and only an area that reads such files has them', async () => {
  const { id, scope } = await given('parts.csv', 'part,pieces\nP-1,4\n', 'text/csv')
  const world = (isOn: boolean) => new StoredCaseFiles({
    store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) },
    pictures: { isOn: () => isOn, pages: { read: async () => { throw new Error('there is no picture here') } } },
  })
  const tables = (personId: string | null, isOn = true) => world(isOn).givenTables({ ...scope, personId, timeZone: 'UTC' })
  // nobody has sent the answer yet
  expect(await tables('sam')).toEqual({ tables: [], without: [] })
  const [question] = await w.sql<Array<{ question_id: string }>>`select question_id from question_files where id = ${id}`
  expect(await w.questions.answer({ areaId: 'finance', questionId: question!.question_id, person: 'sam', answer: { reason: 'broken', photo: id } })).toMatchObject({ kind: 'taken' })
  expect(await tables('sam')).toMatchObject({ tables: [{ fileName: 'parts.csv', count: 1, csv: 'part,pieces\nP-1,4\n', place: { caseId: scope.caseId, file: id, sheet: 1 } }], without: [] })
  for (const other of ['ben', null]) expect(await tables(other)).toEqual({ tables: [], without: [] })
  expect(await tables('sam', false)).toEqual({ tables: [], without: [{ fileName: 'parts.csv', sheet: null, why: 'This area does not read such files.' }] })
})

describe('pictures, where the area has them read (FIL-2)', () => {
  const asked: Array<{ form: string; pages: readonly number[] }> = []
  const page = (number: number, words: string): PageOfFile => {
    const lines = [[words.split(' ').map((text) => ({ text, x: 1, y: 1, w: 1, h: 1, certainty: 95, isSure: true }))]]
    return { page: number, state: 'read', why: null, words: words.split(' ').length, unsure: 0, certainty: 95, content: { width: 9, height: 9, angle: 0, certainty: 95, lines } }
  }
  let answer: (number: number) => PageOfFile = (number) => page(number, `Words of page ${number}`)
  let isOn = true
  const withPictures = () => new StoredCaseFiles({
    store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) },
    pictures: { isOn: () => isOn, pages: { async read(_owner, { papers }: any, pages) { asked.push({ form: papers[0].form, pages }); return pages.map((number) => answer(number)) } } },
  })
  beforeEach(() => {
    asked.length = 0
    isOn = true
    answer = (number) => page(number, `Words of page ${number}`)
  })
  const readPicture = async (...file: Parameters<typeof given>) => {
    const { id, scope } = await given(...file)
    return withPictures().read(scope, id)
  }
  const failed = (number: number, why: 'too_much' | 'broken'): PageOfFile => ({ page: number, state: 'failed', why, words: 0, unsure: 0, certainty: 0, content: null })

  test('a photo that a person gave with an answer has a text without a page, and a fax has its pages', async () => {
    expect(await readPicture('IMG 1.jpg', new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg')).toEqual({ name: 'IMG 1.jpg', kind: 'text', parts: [{ place: '', text: 'Words of page 1' }], notes: ['This is a picture, and a program has read the text in it: 4 words, all of them sure.'], about: { holds: {}, noticed: [] }, recognised: { pages: 1, words: 4, unsure: 0, unread: 0 } })
    expect(await readPicture('fax.tif', await madeUpPicture('two-pages.tif').bytes(), 'image/tiff')).toMatchObject({ parts: [{ place: 'Page 1' }, { place: 'Page 2', text: 'Words of page 2' }], recognised: { pages: 2, words: 8 } })
    expect(asked).toEqual([{ form: 'picture', pages: [1] }, { form: 'picture', pages: [1, 2] }])
  })

  test('whether a model may see it depends on the rules of the run that reads: the file names its release, also one of another run of the case', async () => {
    const heard: unknown[] = []
    const files = new StoredCaseFiles({
      store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) },
      pictures: {
        isOn: () => true, pages: { read: async (_owner, _file, pages) => pages.map((number) => answer(number)) },
        shownToModels: async (of) => (heard.push(of), { read: false, unread: false }),
      },
    })
    const { id, scope: { areaId, caseId } } = await given('IMG 3.jpg', new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg')
    await files.read({ areaId, caseId, releaseDigest: 'the-next-release' }, id)
    await files.read({ areaId, caseId }, id)
    expect(heard).toEqual([{ areaId, caseId, release: 'the-next-release' }, { areaId, caseId }])
  })

  test('a PDF of both kinds keeps its order, and a stamp on a scanned page is not told twice', async () => {
    const scan = pdfFile([{ isScan: true, lines: ['Received 4 May'] }, { lines: ['A written page'] }, { isScan: true }])
    expect(await readPicture('both.pdf', scan)).toMatchObject({ parts: [{ place: 'Page 1', text: 'Words of page 1' }, { place: 'Page 2', text: 'A written page' }, { place: 'Page 3', text: 'Words of page 3' }], notes: ['The pages 1, 3 are pictures, and a program has read the text in them: 8 words, all of them sure.'] })
    // when the page cannot be read, the stamp is all that is known of it
    answer = (number) => failed(number, 'too_much')
    expect(await readPicture('both.pdf', scan)).toMatchObject({ parts: [{ text: 'Received 4 May' }, { text: 'A written page' }], notes: [expect.stringContaining('The pages 1, 3 are pictures and were not read')], recognised: { pages: 0, words: 0, unsure: 0, unread: 2 } })
    expect(asked).toEqual([{ form: 'pdf', pages: [1, 3] }, { form: 'pdf', pages: [1, 3] }])
  })

  test(`of a long scan ${MOST_PICTURES} pages are read, and the agent hears of the others`, async () => {
    const read = await readPicture('long.pdf', pdfFile(Array.from({ length: MOST_PICTURES + 2 }, () => ({ isScan: true }))))
    expect(asked[0]!.pages).toEqual(Array.from({ length: MOST_PICTURES }, (_, index) => index + 1))
    expect(read).toMatchObject({ notes: [expect.any(String), 'The pages 31, 32 of 32 are pictures too, and nobody has read them: of one file, 30 such pages are read. What stands there is not known.'], recognised: { pages: 30, unread: 2 } })
  })

  test('for a run that can wait, the pages of a long scan are asked for, as many as the area takes; without somebody who reads them it reads them itself', async () => {
    const wanted: unknown[] = []
    let waitId: string | null = 'w-1'
    const files = new StoredCaseFiles({
      store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) },
      pictures: {
        isOn: () => true, pages: { read: async (_owner, _file, pages) => (asked.push({ form: 'pdf', pages }), pages.map((number) => answer(number))) }, mostPages: () => 40,
        waits: { ask: async ({ owner, ...what }) => (wanted.push({ ...what, of: owner.areaId }), waitId) },
      },
    })
    // the second page is a text, so nobody has to recognise it
    const { id, scope } = await given('long.pdf', pdfFile(Array.from({ length: 50 }, (_, index) => (index === 1 ? { lines: ['A written page'] } : { isScan: true }))))
    const run = { ...scope, runId: 'run-of-the-step', releaseDigest: 'd' }
    expect(await files.readOrWait(run, id, 'draft/file-1')).toEqual({ waitsForPages: 'w-1' })
    const pages = Array.from({ length: 41 }, (_, index) => index + 1).filter((page) => page !== 2)
    expect(wanted).toEqual([{ of: 'finance', runId: 'run-of-the-step', stepKey: 'draft/file-1', fileId: id, pages }])
    expect(asked).toEqual([])
    // they are read
    waitId = null
    expect(await files.readOrWait(run, id, 'draft/file-1')).toMatchObject({ file: { kind: 'text', recognised: { pages: 40, unread: 9 } } })
    // whoever only looks does not ask
    expect(await files.read(scope, id)).toMatchObject({ kind: 'text' })
    expect([wanted.length, asked]).toEqual([2, [{ form: 'pdf', pages }, { form: 'pdf', pages }]])
    // a letter that is written, and a number that is none
    const letter = await given('letter.pdf', pdfFile([{ lines: ['A written page'] }]))
    expect(await files.readOrWait({ ...letter.scope, runId: 'r', releaseDigest: 'd' }, letter.id, 'k')).toMatchObject({ file: { kind: 'text' } })
    expect(await files.readOrWait(run, 'file-of-nobody', 'k')).toEqual({ file: null })
    expect(wanted).toHaveLength(2)
  })

  test('a file in which nobody could read anything says why', async () => {
    const why = async (one: (number: number) => PageOfFile, name = 'x.jpg', bytes: Uint8Array = new Uint8Array([0xff, 0xd8, 0xff])) => {
      answer = one
      return readPicture(name, bytes, 'image/jpeg')
    }
    expect(await why((number) => ({ ...failed(number, 'broken'), state: 'blank', why: null }))).toEqual({ name: 'x.jpg', kind: 'no_text', why: 'empty', about: { holds: {}, noticed: [] }, recognised: { pages: 0, words: 0, unsure: 0, unread: 0 } })
    expect(await why((number) => failed(number, 'broken'))).toMatchObject({ why: 'damaged', recognised: { unread: 1 } })
    expect(await why((number) => failed(number, 'too_much'))).toMatchObject({ why: 'too_much' })
    expect(await why((number) => ({ ...page(number, 'ab cd ef'), unsure: 3 }))).toMatchObject({ why: 'unclear', recognised: { pages: 0, words: 0, unread: 1 } })
    expect(await why((number) => failed(number, 'broken'), 'scan.pdf', pdfFile([{ isScan: true }, { isScan: true }]))).toMatchObject({ why: 'damaged' })
    // a list of pages that leads nowhere
    expect(await readPicture('x.tif', new TextEncoder().encode('II*\0\0\0\0\0\0\0\0'), 'image/tiff')).toMatchObject({ kind: 'no_text', why: 'damaged' })
    expect(await readPicture('x.png', new Uint8Array([1]), 'image/png')).toMatchObject({ kind: 'no_text', why: 'damaged' })
    expect(await readPicture('drawing.svg', '<svg/>', 'image/svg+xml')).toEqual({ name: 'drawing.svg', kind: 'no_text', why: 'other_file', about: { holds: {}, noticed: [] } })
  })

  describe('in an archive (FIL-3)', () => {
    const photo = () => madeUpPicture('photo.heic').bytes()
    const claim = async () => zipFile([
      { name: 'photos/1.heic', bytes: await photo() }, { name: 'letter.docx', bytes: docxFile(paragraph('Two pumps are missing.')) }, { name: 'scan.pdf', bytes: pdfFile([{ isScan: true }, { lines: ['A written page'] }, { isScan: true }]) },
      { name: 'photos/2.heic', bytes: await photo() }, { name: 'secret.pdf', bytes: 'x', hasPassword: true },
    ])

    test('photos and scanned pages stand in their places between the texts', async () => {
      const read = await readPicture('claim.zip', await claim(), 'application/zip')
      expect(asked).toEqual([{ form: 'picture', pages: [1, 2, 4, 5] }])
      expect(read).toMatchObject({
        kind: 'text', about: { holds: { files: 5 }, noticed: [{ code: 'files_password', count: 1 }] }, recognised: { pages: 4, words: 16, unsure: 0, unread: 0 },
        parts: [{ place: 'photos/1.heic', text: 'Words of page 1' }, { place: 'letter.docx', text: 'Two pumps are missing.' }, { place: 'scan.pdf, Page 1', text: 'Words of page 2' }, { place: 'scan.pdf, Page 2', text: 'A written page' }, { place: 'scan.pdf, Page 3', text: 'Words of page 4' }, { place: 'photos/2.heic', text: 'Words of page 5' }],
        files: [{ name: 'photos/1.heic', parts: 1 }, { name: 'letter.docx', parts: 1 }, { name: 'scan.pdf', parts: 3 }, { name: 'photos/2.heic', parts: 1 }, { name: 'secret.pdf', parts: 0 }],
        notes: [expect.stringMatching(/^This is an archive with 5 files\./), '1 file in it opens only with a password, and was not read: "secret.pdf".', 'In "photos/1.heic": This is a picture, and a program has read the text in it: 4 words, all of them sure.', 'In "scan.pdf": The pages 1, 3 are pictures, and a program has read the text in them: 8 words, all of them sure.', expect.stringMatching(/^In "photos\/2/)],
      })
    })

    test('one on which nobody can read anything is named, and the others are read', async () => {
      answer = (number) => (number === 1 ? { ...page(number, 'ab cd ef'), unsure: 3 } : number === 2 ? failed(2, 'too_much') : number === 4 ? { ...failed(4, 'broken'), state: 'blank', why: null } : failed(number, 'broken'))
      expect(await readPicture('claim.zip', await claim(), 'application/zip')).toMatchObject({
        parts: [{ place: 'letter.docx' }, { place: 'scan.pdf, Page 2' }], recognised: { pages: 0, words: 0, unsure: 0, unread: 3 },
        notes: [expect.any(String), expect.any(String), expect.stringMatching(/^In "photos\/1\.heic": It is a picture in which a program finds no text/), expect.stringMatching(/^In "scan\.pdf": Page 1 is a picture and was not read/), 'In "photos/2.heic": The file is damaged, or it is not what its name says.'],
      })
      const photos = zipFile([{ name: '1.heic', bytes: await photo() }, { name: '2.heic', bytes: await photo() }])
      answer = (number) => (number === 1 ? { ...failed(1, 'broken'), state: 'blank', why: null } : failed(number, 'too_much'))
      expect(await readPicture('photos.zip', photos, 'application/zip')).toMatchObject({ kind: 'no_text', why: 'too_much', about: { holds: { files: 2 } }, recognised: { unread: 1 } })
      answer = (number) => (number === 1 ? { ...failed(1, 'broken'), state: 'blank', why: null } : page(number, 'Pump 3'))
      expect(await readPicture('photos.zip', photos, 'application/zip')).toMatchObject({ parts: [{ place: '2.heic', text: 'Pump 3' }], notes: [expect.any(String), 'In "1.heic": There is no text in it.', expect.any(String)] })
    })

    test(`of all pictures in it together ${MOST_PICTURES} are read, and the agent hears which are not`, async () => {
      const bytes = await photo()
      const read = await readPicture('many.zip', zipFile(Array.from({ length: MOST_PICTURES + 2 }, (_, index) => ({ name: `${index + 1}.heic`, bytes }))), 'application/zip')
      expect(asked[0]!.pages).toHaveLength(MOST_PICTURES)
      expect(read).toMatchObject({ recognised: { pages: 30, unread: 2 }, notes: expect.arrayContaining(['Of the pages that are pictures, 2 were not read: 31.heic; 32.heic. Of one file, 30 such pages are read. What stands there is not known.']) })
    })

    test('a model that can see hears the name of each picture, and not its number', async () => {
      const shown = new StoredCaseFiles({
        store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) },
        pictures: { isOn: () => true, shownToModels: async () => ({ read: true, unread: true }), pages: { read: async (_owner, _file, pages) => pages.map((number) => page(number, 'Pump 3 pieces')) } },
      })
      const { id, scope } = await given('claim.zip', await claim(), 'application/zip')
      expect(await shown.read(scope, id)).toMatchObject({ pictures: { pages: [1, 2, 4, 5], unread: [], names: ['photos/1.heic', 'scan.pdf, page 1', 'scan.pdf, page 3', 'photos/2.heic'] } })
    })

    test('where the area reads no files, an archive has no text, and one that is made to do harm has none anywhere', async () => {
      expect(await readPicture('bomb.zip', bombFile(1_024, 10 * 1024 * 1024), 'application/zip')).toEqual({ name: 'bomb.zip', kind: 'no_text', why: 'archive_size', about: { holds: {}, noticed: [] } })
      isOn = false
      expect(await readPicture('claim.zip', await claim(), 'application/zip')).toEqual({ name: 'claim.zip', kind: 'no_text', why: 'other_kind' })
      expect(asked).toEqual([])
    })
  })

  test('where the area does not have it, everything is as before', async () => {
    isOn = false
    expect(await readPicture('IMG 1.jpg', new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg')).toEqual({ name: 'IMG 1.jpg', kind: 'no_text', why: 'other_kind' })
    expect(await readPicture('scan.pdf', pdfFile([{ isScan: true }]))).toEqual({ name: 'scan.pdf', kind: 'no_text', why: 'scan' })
    expect(await readPicture('both.pdf', pdfFile([{ lines: ['written'] }, { isScan: true }]))).toEqual({ name: 'both.pdf', kind: 'text', parts: [{ place: 'Page 1', text: 'written' }], notes: ['Page 2 of 2 is a picture without a text. What stands there is not known.'] })
    expect(asked).toEqual([])
  })

  test('a made-up picture of a test has the text that the test says, or none that anybody can read', async () => {
    const told = async (file: TestFile) => {
      const runId = await w.newRun()
      const { questionId } = await w.questions.ask(reasonQuestion(w, runId))
      const added = await w.questions.addFile({ areaId: 'finance', questionId, person: 'sam', field: 'photo', name: file.name, type: mediaTypeOf(file.name), ...bytesTold(file) })
      if (added.kind !== 'taken') throw new Error(`The file was not taken: ${JSON.stringify(added)}`)
      const [run] = await w.sql<Array<{ case_id: string }>>`select case_id from runs where id = ${runId}`
      return withPictures().read({ areaId: 'finance', caseId: run!.case_id }, added.file.id)
    }
    for (const ending of PICTURE_ENDINGS) expect([ending, await told({ name: `note.${ending}`, text: 'Pump | 3' })]).toEqual([ending, { name: `note.${ending}`, kind: 'text', parts: [{ place: '', text: 'Pump | 3' }], notes: [] }])
    expect(await told({ name: 'damage.jpg' })).toEqual({ name: 'damage.jpg', kind: 'no_text', why: 'unclear' })
    expect(asked).toEqual([])
  })
})
