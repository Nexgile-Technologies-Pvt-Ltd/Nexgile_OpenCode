/** The pages of the files of a case as pictures for a model (FIL-2): what is black in them, which pages do not go at all, and whose they are. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { dotsOfPng } from '@nexgile/text-recognition/picture'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { Clock, Json, ModelPicture } from '../../contracts/index.ts'
import { createDocumentReader } from '../../documents/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { createPageShower, type PageReader, type PageShower, PapersOfFiles, ReadPages, WordCorrections } from '../../recognition/index.ts'
import { KEYS, newOwner } from '../../recognition/__tests__/support.ts'
import { deletePersonalData, StoredRunRecord } from '../../record/index.ts'
import { giveFilesToRun } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { MOST_SIDE, takenOut } from '../../recognition/for-models.ts'
import { type ShownToModels, StoredCaseFiles, StoredCasePictures } from '../index.ts'

let t: TestStore
let sql: SQL
let sheet: Uint8Array
let owner: Awaited<ReturnType<typeof newOwner>>
let now: number
const clock: Clock = { now: () => new Date(now), waitUntil: () => Promise.reject(new Error('nobody waits here')) }
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  // white paper of 1654 × 2339 dots, whose words are made up below
  sheet = await madeUpPicture('empty.webp').bytes()
}, 30_000)
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  now = Date.now()
  owner = await newOwner(t.store)
})

async function handIn(bytes: Uint8Array, name = 'scan.webp', to = owner): Promise<string> {
  const files = new Files({ store: t.store, keys: KEYS, clock: { ...clock, now: () => new Date() }, rulesOf: () => USUAL_FILE_RULES, onError: (error) => { throw error } })
  const by = { kind: 'person', id: 'ada' } as const
  const begun = await files.begin({ areaId: to.areaId, by, name, size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const received = await files.receive({ areaId: to.areaId, id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
  if (received.kind === 'refused') throw new Error(received.message)
  expect((await files.whenLookedAt(to.areaId, received.file, 20_000)).state).toBe('ready')
  await t.store.inArea(to.areaId, (tx) => giveFilesToRun(tx, [{ id: begun.file.id, field: 'paper' }], { ...to, releaseDigest: '' } as never))
  return begun.file.id
}

/** Words of 200 × 40 dots, 300 dots under each other. One with "?" behind it is not sure. */
const placeOf = (index: number) => ({ x: 400, y: 200 + index * 300, w: 200, h: 40 })
const reads = (...words: string[]): PageReader => ({
  read: async () => ({ ok: true, read: { width: 1654, height: 2339, angle: 0, certainty: 95, isBlank: words.length === 0, lines: words.map((word, index) => [[{ text: word.replace(/\?$/, ''), certainty: word.endsWith('?') ? 40 : 97, isSure: !word.endsWith('?'), ...placeOf(index) }]]) } }),
})
const LETTER = ['Invoice', 'IBAN', 'DE89370400440532013000', 'Total', '64O?', 'EUR']

interface Asked {
  may?: ShownToModels
  policy?: Json
  shower?: Pick<PageShower, 'show'>
  modelLabels?: string[]
}
const CHECKED: ShownToModels = { read: true, unread: false }
const ALL: ShownToModels = { read: true, unread: true }
const pagesWith = (reader: PageReader) => new ReadPages({ store: t.store, keys: KEYS, clock: { ...clock, now: () => new Date() }, reader, languagesOf: () => ({ codes: ['eng'], folder: null }) })
/** The file as an agent reads it, and then its pictures. */
const readBy = (id: string, reader: PageReader, may: ShownToModels, scope = owner) =>
  new StoredCaseFiles({ store: t.store, keys: KEYS, pictures: { pages: pagesWith(reader), isOn: () => true, shownToModels: async () => may } }).read({ ...scope, releaseDigest: '' } as never, id)
const casePictures = ({ may = CHECKED, policy = {}, shower = createPageShower() }: Asked = {}) =>
  new StoredCasePictures({ store: t.store, keys: KEYS, clock, shower, papers: new PapersOfFiles(createDocumentReader()), pages: pagesWith(reads()), shownToModels: async () => may, content: createContentChecks({ values: storedHiddenValues({ store: t.store, keys: KEYS }), policyOf: () => parseContentPolicy(policy) }) })
const named = (file: string, ...pages: number[]): ModelPicture[] => pages.map((page) => ({ file, page, about: `page ${page}` }))
const signal = new AbortController().signal
const NOTHING = { pictures: [], shown: [] }

/** Which of the words of `reads` are black in the picture. */
async function blackIn(jpeg: string, count: number): Promise<number[]> {
  const bytes = Buffer.from(jpeg, 'base64')
  const { format, width: wide, height: high } = await new Bun.Image(bytes).metadata()
  expect([format, Math.max(wide, high)]).toEqual(['jpeg', MOST_SIDE])
  const { data, width, channels } = await dotsOfPng(await new Bun.Image(bytes).png().bytes())
  const scale = width / 1654
  const isBlack = (index: number) => [-90, 0, 90].every((right) => data[(Math.round(placeOf(index).y * scale) * width + Math.round((placeOf(index).x + right) * scale)) * channels]! < 40)
  return Array.from({ length: count }, (_, index) => index).filter(isBlack)
}

describe('what is black in a picture', () => {
  test('what the area hides from its models, and a word that is not sure', async () => {
    const id = await handIn(sheet)
    expect(await readBy(id, reads(...LETTER), CHECKED)).toMatchObject({ kind: 'text', pictures: { pages: [1], unread: [] } })
    const { pictures: [picture], shown } = await casePictures().forModel(owner, named(id, 1), { allowed: [] }, signal)
    expect(picture).toMatchObject({ file: id, page: 1, about: 'page 1' })
    expect(await blackIn(picture!.jpeg!, LETTER.length)).toEqual([2, 4])
    expect(shown).toEqual([{ file: id, pages: [1], unread: [], covered: 2 }])
  }, 30_000)

  test('where the area keeps nothing from its models, nothing is; where a person allowed it, or the model may have it, it is not either', async () => {
    const id = await handIn(sheet)
    await readBy(id, reads(...LETTER), ALL)
    const black = async (asked: Asked, allowed: Parameters<StoredCasePictures['forModel']>[2]) => {
      const { pictures } = await casePictures(asked).forModel(owner, named(id, 1), allowed, signal)
      return blackIn(pictures[0]!.jpeg!, LETTER.length)
    }
    const open = { places: { to_model: { iban: 'let_through' } } }
    expect(await black({ may: ALL, policy: open }, { allowed: [] })).toEqual([])
    expect(await black({ may: ALL }, { allowed: [] })).toEqual([2])
    expect(await black({ policy: { places: { to_model: { iban: 'ask' } } } }, { allowed: ['iban'] })).toEqual([4])
  }, 30_000)

  test('a word of a file with a text and pictures: both hide the same', async () => {
    const id = await handIn(sheet)
    const file = await readBy(id, reads('Card', '4111-1111-1111-1111', 'thanks'), CHECKED)
    expect(file).toMatchObject({ kind: 'text' })
    const { pictures } = await casePictures().forModel(owner, named(id, 1), { allowed: [] }, signal)
    expect(await blackIn(pictures[0]!.jpeg!, 3)).toEqual([1])
  }, 30_000)
})

describe('which pages go', () => {
  test('not one, where the area shows none, and nobody opens the file', async () => {
    const id = await handIn(sheet)
    expect(await readBy(id, reads(...LETTER), { read: false, unread: false })).not.toHaveProperty('pictures')
    const shower: Pick<PageShower, 'show'> = { show: () => Promise.reject(new Error('nobody draws here')) }
    expect(await casePictures({ may: { read: false, unread: false }, shower }).forModel(owner, named(id, 1), { allowed: [] }, signal)).toEqual(NOTHING)
  })

  test('one that nobody can read goes only where the area shows those too', async () => {
    const id = await handIn(sheet)
    const scribbles = reads('a?', 'b?', 'c?')
    expect(await readBy(id, scribbles, CHECKED)).not.toHaveProperty('pictures')
    expect(await casePictures().forModel(owner, named(id, 1), { allowed: [] }, signal)).toEqual(NOTHING)
    expect(await readBy(id, scribbles, ALL)).toMatchObject({ kind: 'no_text', why: 'unclear', pictures: { pages: [1], unread: [1] } })
    const { pictures, shown } = await casePictures({ may: ALL }).forModel(owner, named(id, 1), { allowed: [] }, signal)
    expect(await blackIn(pictures[0]!.jpeg!, 3)).toEqual([])
    expect(shown).toEqual([{ file: id, pages: [1], unread: [1], covered: 0 }])
  }, 30_000)

  test('one that takes the reader too long goes too, and an empty or a damaged one never does', async () => {
    for (const [answer, pages] of [[{ ok: false, why: 'too_much' }, [1]], [{ ok: false, why: 'broken' }, null], [(await reads().read(new Uint8Array(), {} as never)), null]] as const) {
      const id = await handIn(sheet)
      const file = await readBy(id, { read: async () => answer }, ALL)
      expect([answer.ok, file && 'pictures' in file ? file.pictures!.pages : null]).toEqual([answer.ok, pages as never])
      expect((await casePictures({ may: ALL }).forModel(owner, named(id, 1), { allowed: [] }, signal)).pictures).toHaveLength(pages === null ? 0 : 1)
    }
  }, 30_000)

  test('nothing, when the rules of the area hold one of them back', async () => {
    const id = await handIn(sheet)
    await readBy(id, reads(...LETTER), CHECKED)
    expect(await casePictures({ policy: { places: { to_model: { iban: 'refuse' } } } }).forModel(owner, named(id, 1), { allowed: [] }, signal)).toEqual(NOTHING)
  })

  test('of a PDF only the page that is a picture, by its number', async () => {
    const jpeg = await new Bun.Image(sheet).jpeg({ quality: 80 }).bytes()
    const id = await handIn(pdfFile([{ lines: ['The goods came on 12 May.'] }, { photo: { jpeg, ...(await new Bun.Image(jpeg).metadata()) } }]), 'delivery.pdf')
    expect(await readBy(id, reads(...LETTER), CHECKED)).toMatchObject({ kind: 'text', pictures: { pages: [2], unread: [] } })
    const { pictures, shown } = await casePictures().forModel(owner, named(id, 1, 2, 3), { allowed: [] }, signal)
    expect(pictures.map(({ page }) => page)).toEqual([2])
    expect(shown).toEqual([{ file: id, pages: [2], unread: [], covered: 2 }])
  }, 30_000)

  test('of an archive each photo and scan in it, by the numbers that all their pages have together (FIL-3)', async () => {
    const archive = zipFile([{ name: 'letter.txt', bytes: 'Hello' }, { name: 'photos/1.webp', bytes: sheet }, { name: 'photos/2.webp', bytes: sheet }])
    const id = await handIn(archive, 'claim.zip')
    expect(await readBy(id, reads(...LETTER), CHECKED)).toMatchObject({ kind: 'text', pictures: { pages: [1, 2], unread: [], names: ['photos/1.webp', 'photos/2.webp'] } })
    const { pictures, shown } = await casePictures().forModel(owner, named(id, 1, 2, 3), { allowed: [] }, signal)
    expect(shown).toEqual([{ file: id, pages: [1, 2], unread: [], covered: 4 }])
    expect(await blackIn(pictures[1]!.jpeg!, LETTER.length)).toEqual(await blackIn(pictures[0]!.jpeg!, LETTER.length))
  }, 30_000)

  test('one that cannot be drawn is left out, and the others go', async () => {
    const [first, second] = [await handIn(sheet), await handIn(sheet)]
    for (const id of [first, second]) await readBy(id, reads('Total'), CHECKED)
    let count = 0
    const shower: Pick<PageShower, 'show'> = { show: async () => (count++ === 0 ? { ok: false, why: 'too_much' } : { ok: true, bytes: new Uint8Array([1]), width: 1, height: 1 }) }
    const { pictures, shown } = await casePictures({ shower }).forModel(owner, [...named(first, 1), ...named(second, 1)], { allowed: [] }, signal)
    expect(pictures).toHaveLength(1)
    expect(shown.map(({ file }) => file)).toEqual(pictures.map(({ file }) => file))
  })
})

describe('whose they are', () => {
  test('one whose file is lost is left out, and the step goes on', async () => {
    const [id, other] = [await handIn(sheet), await handIn(sheet, 'other.webp')]
    for (const one of [id, other]) await readBy(one, reads('Total'), CHECKED)
    expect(await t.store.objects.deleteUnder(`${owner.areaId}/files/${id}/`)).toBeGreaterThan(0)
    const { pictures, shown } = await casePictures().forModel(owner, [...named(id, 1), ...named(other, 1)], { allowed: [] }, signal)
    expect([pictures.map(({ file }) => file), shown.map(({ file }) => file)]).toEqual([[other], [other]])
  }, 30_000)

  test('a file of another case, of another area, or that nobody knows gives nothing', async () => {
    const id = await handIn(sheet)
    await readBy(id, reads('Total'), CHECKED)
    const other = await newOwner(t.store)
    for (const [scope, file] of [[other, id], [{ ...owner, areaId: 'sales' }, id], [owner, 'file-nobody'], [owner, "'; drop table files; --"]] as const) {
      expect(await casePictures().forModel(scope, named(file, 1), { allowed: [] }, signal)).toEqual(NOTHING)
    }
  })

  test('a page that nobody has read, and every page after the values of the run are deleted, give nothing', async () => {
    const id = await handIn(sheet)
    expect(await casePictures().forModel(owner, named(id, 1), { allowed: [] }, signal)).toEqual(NOTHING)
    await readBy(id, reads('Total'), CHECKED)
    const pictures = casePictures()
    expect((await pictures.forModel(owner, named(id, 1), { allowed: [] }, signal)).pictures).toHaveLength(1)
    await sql`update runs set state = 'done', ended_at = now() where id = ${owner.runId}`
    await deletePersonalData({ store: t.store, keys: KEYS, clock }, 'finance', owner.caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'asked for it' })
    // also not from what was made a moment ago
    expect(await pictures.forModel(owner, named(id, 1), { allowed: [] }, signal)).toEqual(NOTHING)
  }, 30_000)
})

describe('a picture that was made', () => {
  function counting(): Pick<PageShower, 'show'> & { count: number } {
    const shower = createPageShower()
    const counted = { count: 0, show: (...asked: Parameters<PageShower['show']>) => (counted.count++, shower.show(...asked)) }
    return counted
  }

  test('is not made again for the next call, but it is after ten minutes, and after a person has corrected a word', async () => {
    const id = await handIn(sheet)
    await readBy(id, reads(...LETTER), CHECKED)
    const shower = counting()
    const pictures = casePictures({ shower })
    const show = async () => (await pictures.forModel(owner, named(id, 1), { allowed: [] }, signal)).pictures[0]!.jpeg!
    const first = await show()
    expect([await show(), shower.count]).toEqual([first, 1])
    const record = new StoredRunRecord({ store: t.store, clock, keys: KEYS })
    expect(await new WordCorrections({ store: t.store, keys: KEYS, record, clock }).correct(owner, { fileId: id, page: 1, word: 5, was: '64O', since: null, now: '640', by: 'mia' })).toMatchObject({ kind: 'done' })
    expect(await blackIn(await show(), LETTER.length)).toEqual([2])
    expect(shower.count).toBe(2)
    now += 11 * 60_000
    await show()
    expect(shower.count).toBe(3)
  }, 30_000)

  test('whoever ends the step ends the drawing', async () => {
    const id = await handIn(sheet)
    await readBy(id, reads('Total'), CHECKED)
    await expect(casePictures().forModel(owner, named(id, 1), { allowed: [] }, AbortSignal.abort(new Error('The run was canceled')))).rejects.toThrow('The run was canceled')
  })
})

test('the words that a check has taken out: a number in pieces, one beside a word, and both of two equal ones', () => {
  const S = '[iban 1 abcde]'
  const out = (before: string, after: string) => [...takenOut(before, after)]
  expect(out('IBAN DE89 3704 0044 now', `IBAN ${S} now`)).toEqual(['DE89', '3704', '0044'])
  expect(out('IBAN:DE89 3704, now', `IBAN:${S}, now`)).toEqual(['IBAN:DE89', '3704,'])
  expect(out('13 of 3704 13', `13 of ${S}`)).toEqual(['13', '3704'])
  expect(out('nothing to hide', 'nothing to hide')).toEqual([])
  expect(out('', '')).toEqual([])
})

test('of a file that a step has opened with a key, an agent gets neither the text nor a picture, unless it may read it, and the work itself gets the text (#2169)', async () => {
  const id = await handIn(sheet)
  await readBy(id, reads('Invoice'), CHECKED)
  const text = await handIn(new TextEncoder().encode('Vera gets 5254.35'), 'wage.txt')
  const files = new StoredCaseFiles({ store: t.store, keys: KEYS })
  const scope = { ...owner, releaseDigest: '' } as never
  const look = async () => {
    const read = await files.read(scope, text)
    const work = await files.read(scope, text, undefined, 'for work')
    const { pictures } = await casePictures().forModel(owner, named(id, 1), { allowed: [] }, signal)
    return [read?.kind === 'no_text' ? read.why : read?.kind, work?.kind, JSON.stringify(read).includes('5254.35'), pictures.length]
  }
  const before = await look()
  expect(before).toEqual(['text', 'text', true, 1])
  for (const [opened, is] of [['{}', ['opened', 'text', false, 0]], ['{"agents": true}', before]] as const) {
    await sql`update files set opened = ${opened}::text::jsonb where id in (${id}, ${text})`
    expect(await look()).toEqual(is as never)
  }
})
