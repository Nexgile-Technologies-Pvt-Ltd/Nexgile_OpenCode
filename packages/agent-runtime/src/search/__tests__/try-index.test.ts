/** One look at an index before it is kept (KBS-7): which field is which, whether the model fits, and whether a search finds something. */
import { describe, expect, test } from 'bun:test'
import { madeUpVectorModel } from '../../testing/index.ts'
import { type AboutReaders, type RightsIn, type TriedIndex, VectorProblem, whyNotUsable } from '../index.ts'
import { likelyFields, likelyRights, matched } from '../matching.ts'
import { type FieldKind, IndexAway, type IndexField, type IndexLook } from '../stores/index.ts'
import { type About, FIELDS, HELP, OPEN, part, type Values, world } from './made-up-index.ts'

const field = (name: string, kind: FieldKind, more: Partial<IndexField> = {}): IndexField => ({ name, kind, filters: true, words: kind === 'text', shows: kind !== 'vector', ...more })
const lookOf = (...fields: IndexField[]): IndexLook => ({ parts: 100, fields, isWhole: true })
const samples = (...values: Values[]) => values.map((one, at) => ({ id: String(at), values: one }))
const readers = (known: number): About['parts_'] => ({ readers: { groups: () => Promise.resolve([]), email: () => Promise.resolve(null), known: (_area, _kind, values) => Promise.resolve(Math.min(known, values.length)) } })
const problems = ({ matched: all }: Pick<TriedIndex, 'matched'>) => Object.fromEntries(all.flatMap(({ ours, problem }) => (problem === null ? [] : [[ours, problem]])))
const why = (found: TriedIndex) => whyNotUsable(found, 'Made-up Search')

describe('which field is which', () => {
  test('by the names that such fields usually have, however they are written', () => {
    for (const [look, wanted] of [
      [lookOf(field('id', 'text'), field('content', 'text'), field('content_vector', 'vector'), field('title', 'text'), field('url', 'text'), field('groups', 'texts'), field('last_modified', 'day')), { text: 'content', vector: 'content_vector', title: 'title', address: 'url', rights: 'groups', date: 'last_modified' }],
      [lookOf(field('pageContent', 'text'), field('embedding', 'vector'), field('metadata.source', 'text'), field('metadata.documentTitle', 'text'), field('metadata.lastModified', 'day'), field('metadata.allowedGroups', 'texts')), { text: 'pageContent', vector: 'embedding', title: 'metadata.documentTitle', address: 'metadata.source', rights: 'metadata.allowedGroups', date: 'metadata.lastModified' }],
      [lookOf(field('chunk', 'text'), field('title', 'text'), field('titleVector', 'vector'), field('chunkVector', 'vector')), { text: 'chunk', vector: 'chunkVector', title: 'title' }],
      [lookOf(field('Text', 'text'), field('NAME', 'text'), field('ACL', 'texts')), { text: 'Text', title: 'NAME', rights: 'ACL' }],
    ] as Array<[IndexLook, object]>) expect(likelyFields(look, [])).toEqual(wanted)
  })
  test('a field of another kind is not taken for its name alone', () => {
    expect(likelyFields(lookOf(field('content', 'number'), field('body', 'text'), field('title', 'yes'), field('date', 'other'), field('groups', 'number')), [])).toEqual({ text: 'body' })
  })
  test('without a usual name, the one with the longest texts holds the text', () => {
    const long = 'A long text about how a customer gets the money back after a return.'
    const look = lookOf(field('a', 'text'), field('b', 'text'), field('c', 'text'))
    expect(likelyFields(look, samples({ a: 'x', b: long, c: 'EN' }, { a: 'y', b: long, c: 'DE' }))).toEqual({ text: 'b' })
    expect(likelyFields(look, samples({ a: 'x', b: 'y', c: 'z' }))).toEqual({})
  })
  test('a store that does not say its kinds: what stands in the parts says it', () => {
    const look = lookOf(field('text', 'unknown'), field('groups', 'unknown'), field('date', 'unknown'), field('title', 'unknown'))
    expect(likelyFields(look, samples({ text: 'A text', groups: ['a'], date: '2026-01-01', title: 7 }))).toEqual({ text: 'text', rights: 'groups', date: 'date' })
  })
  test('one field is never two of ours', () => {
    const found = likelyFields(lookOf(field('text', 'text'), field('source', 'text')), [])
    expect(found).toEqual({ text: 'text', address: 'source' })
    expect(new Set(Object.values(found)).size).toBe(2)
  })
  test('what says who may see it: groups, addresses of people, or roles', () => {
    for (const [name, values, wanted] of [['groups', ['legal'], 'groups'], ['users', ['ann@acme.test'], 'emails'], ['allowed_roles', ['reviewer'], 'roles'], ['userEmails', [], 'emails'], ['acl', [], 'groups']] as Array<[string, string[], RightsIn]>) {
      expect(likelyRights(name, samples({ [name]: values }))).toBe(wanted)
    }
  })
})

describe('what is not right with a field', () => {
  const problem = (fields: object, look: IndexLook, values: Values[], size: number | null = null) => problems({ matched: matched({ text: 'text', ...fields }, look, samples(...values), size === null ? null : { size }) })
  const TEXT = field('text', 'text')
  test('each problem that it can have', () => {
    const full = { text: 'A text' }
    expect(problem({}, lookOf(TEXT), [full])).toEqual({})
    expect(problem({ title: 'name' }, lookOf(TEXT), [full])).toEqual({ title: 'not_there' })
    expect(problem({ vector: 'text2' }, lookOf(TEXT, field('text2', 'text')), [full])).toEqual({ vector: 'other_kind' })
    expect(problem({ rights: 'g' }, lookOf(TEXT, field('g', 'texts', { filters: false })), [{ ...full, g: ['a'] }])).toEqual({ rights: 'not_found_by' })
    expect(problem({ title: 't' }, lookOf(TEXT, field('t', 'text', { shows: false })), [full])).toEqual({ title: 'hidden' })
    expect(problem({ vector: 'v' }, lookOf(TEXT, field('v', 'vector', { size: 1_536 })), [full], 384)).toEqual({ vector: 'other_size' })
    expect(problem({}, lookOf(field('text', 'text', { words: false })), [full])).toEqual({ text: 'no_words' })
    expect(problem({ address: 'a' }, lookOf(TEXT, field('a', 'text')), [{ ...full, a: 'S:\\files\\a.docx' }])).toEqual({ address: 'no_address' })
    expect(problem({ date: 'd' }, lookOf(TEXT, field('d', 'text')), [{ ...full, d: 'last spring' }])).toEqual({ date: 'no_time' })
    expect(problem({ title: 't', rights: 'g' }, lookOf(TEXT, field('t', 'text'), field('g', 'texts')), [{ ...full, t: ' ', g: [] }, full])).toEqual({ title: 'empty', rights: 'empty' })
  })
  test('one text is called so, also in a store to which it is the same as a list of texts', () => {
    const kinds = (...values: Values[]) => matched({ text: 'text', title: 't' }, lookOf(TEXT, field('t', 'texts')), samples(...values), null).find(({ ours }) => ours === 'title')!.kind
    expect([kinds({ t: 'Refunds' }, {}), kinds({ t: ['Refunds'] }, { t: 'Refunds' }), kinds({})]).toEqual(['text', 'texts', 'texts'])
  })
  test('nothing is wrong with what nobody could look at: an empty index, and vectors whose size nobody knows', () => {
    const look = lookOf(TEXT, field('t', 'text'), field('a', 'text'), field('d', 'day'), field('v', 'vector', { size: null }))
    expect(problem({ title: 't', address: 'a', date: 'd', vector: 'v' }, look, [], 384)).toEqual({})
  })
  test('one address that a browser opens is enough, and one time', () => {
    expect(problem({ address: 'a', date: 'd' }, lookOf(TEXT, field('a', 'text'), field('d', 'number')), [{ text: 'x', a: 'internal', d: null }, { text: 'x', a: 'https://help.acme.test/1', d: 1_793_613_600 }])).toEqual({})
  })
  test('a store that takes any field knows only those that a part has', () => {
    const look: IndexLook = { parts: 5, isWhole: false, fields: [TEXT] }
    expect(problem({ title: 'name', rights: 'groups' }, look, [{ text: 'x', name: 'A name' }])).toEqual({ rights: 'not_there' })
  })
  test('some only take something away, and others end it', () => {
    const [text, , title, address, rights, date] = matched({ text: 'text', title: 't', address: 'a', rights: 'g', date: 'd' }, lookOf(TEXT, field('t', 'text'), field('a', 'text'), field('g', 'number'), field('d', 'text')), samples({ text: 'x', a: 'somewhere', g: 4, d: 'soon' }), null)
    expect([text, title, address, rights, date].map((one) => one!.isUsable)).toEqual([true, true, true, false, true])
  })
})

describe('the whole look', () => {
  test('an index that fits: its parts, its fields, the model, and three questions', async () => {
    const { tried, asked } = world({ parts_: readers(2) })
    const found = await tried()
    expect(found).toMatchObject({ parts: 5, read: 5, rights: 'groups', readers: { read: 2, known: 2 }, can: { words: 'ranked', meaning: true }, model: { name: 'made-up@1:384', size: 384, tried: 5, found: 5, fits: true, problem: null }, questions: { asked: 3, found: 3 } })
    expect(found.matched.map(({ ours, field, filled, problem }) => [ours, field, filled, problem])).toEqual([['text', 'content', 5, null], ['vector', 'vector', 5, null], ['title', 'title', 5, null], ['address', 'url', 5, null], ['rights', 'groups', 5, null], ['date', 'changed', 5, null]])
    expect(found.fields).toContainEqual({ name: 'vector', kind: 'vector', size: 384 })
    expect(found.questions.ms).toBeGreaterThanOrEqual(0)
    expect(why(found)).toBeNull()
    expect(asked.filter(({ what }) => what === 'some')).toHaveLength(1)
  })
  test('an account that may search and not read which fields there are is told what is missing', async () => {
    const { tried, asked } = world({ before: () => Promise.reject(new IndexAway('not_allowed', 'The account may not do this.', false)) })
    const error = await tried().then(() => null, (reason: unknown) => reason)
    expect(error).toBeInstanceOf(IndexAway)
    expect(error).toMatchObject({ code: 'not_allowed', message: 'The account may not do this. It has to read the definition of the index, too: which fields it has.' })
    expect(asked.map(({ what }) => what)).toEqual(['look'])
  })
  test('nothing of what stands in the parts is in the answer', async () => {
    const all = JSON.stringify(await world().tried())
    for (const { values } of HELP) for (const text of [values.content, values.title, values.url]) expect(all).not.toContain(String(text))
    expect(all).not.toContain('staff')
  })
  test('three titles say whether it is the right index, and only of parts that the person may see themself', async () => {
    const people = (groups: string[]): About['parts_'] => ({ readers: { groups: () => Promise.resolve(groups), email: () => Promise.resolve(null), known: () => Promise.resolve(1) } })
    const titles = async (groups: string[], about: About = {}) => (await world({ ...about, parts_: people(groups) }).tried({ rights: 'groups', reader: ['person:ann'] })).examples.map(({ title }) => title)
    expect(await titles(['staff'])).toEqual(['Page refund', 'Page holiday', 'Page outage'])
    expect(await titles(['desk'])).toEqual(['Page refund-staff', 'Page outage'])
    expect(await titles([])).toEqual([])
    expect(await titles([], OPEN)).toEqual([])
    // an index that is open to all shows them to whoever connects it, and the same title once
    const open = { ...OPEN, fields: { text: 'content', title: 'title' }, parts: [part('a', 'One text of it.', { title: 'Twice' }), part('b', 'Another text of it.', { title: 'Twice' }), part('c', 'A third text of it.', { title: 'Once' })] }
    expect((await world(open).tried()).examples).toEqual([{ title: 'Twice', place: null }, { title: 'Once', place: null }])
    expect((await world({ ...open, fields: { text: 'content' } }).tried()).examples).toEqual([])
  })
  test('of a store that does not give back who may see a part, the titles come from a search for this person', async () => {
    const people = (groups: string[]): About['parts_'] => ({ readers: { groups: () => Promise.resolve(groups), email: () => Promise.resolve(null), known: () => Promise.resolve(0) } })
    const usual = HELP.map(({ id }) => id)
    for (const about of [{ hidden: ['groups'], order: usual }, { hidden: ['groups'] }] as About[]) {
      const titles = async (groups: string[]) => (await world({ ...about, parts_: people(groups) }).tried({ rights: 'groups', reader: ['person:ann'] })).examples.map(({ title }) => title)
      expect(await titles(['desk'])).toEqual(['Page refund-staff', 'Page outage'])
      expect(await titles(['staff'])).not.toContain('Page refund-staff')
      expect(await titles([])).toEqual([])
    }
  })
  test('a store with an order of its own is tried with whole questions, and says what works otherwise there', async () => {
    const found = await world({ ...OPEN, order: HELP.map(({ id }) => id), fields: { text: 'content', title: 'title' }, says: { documents: 5, of: 'files', notes: [{ code: 'own_order', text: 'It has an order of its own.' }] } }).tried()
    expect(why(found)).toBeNull()
    expect(found).toMatchObject({ documents: 5, of: 'files', isPersonal: false, notes: [{ code: 'own_order', text: 'It has an order of its own.' }], can: { words: null, question: true }, model: null, questions: { asked: 3, found: 3 } })
    const none = await world({ ...OPEN, order: [], fields: { text: 'content', title: 'title' } }).tried()
    expect(why(none)?.code).toBe('finds_nothing')
  })
  test('one that shows each person something else is tried in the name of whoever connects it', async () => {
    const personal: About = { index: { rights: null, asPerson: true }, order: HELP.map(({ id }) => id), fields: { text: 'content', title: 'title' }, says: { isPersonal: true } }
    const people = (email: string | null): About['parts_'] => ({ readers: { groups: () => Promise.resolve([]), email: () => Promise.resolve(email), known: () => Promise.resolve(0) } })
    const { tried, asked } = world({ ...personal, parts_: people('ann@acme.test') })
    expect((await tried({ reader: ['person:ann'] })).isPersonal).toBe(true)
    expect(new Set(asked.flatMap(({ as }) => as ?? []))).toEqual(new Set(['ann@acme.test']))
    const nobody = await world({ ...personal, parts_: people(null) }).tried({ reader: ['person:ann'] }).catch((error: unknown) => error)
    expect(nobody instanceof IndexAway && nobody.code).toBe('no_person')
    const wrong = await world({ ...personal, index: { rights: null } }).tried().catch((error: Error) => error.message)
    expect(wrong).toContain('ask_as_person')
  })
  test('when nobody has matched the fields, the likeliest ones are tried', async () => {
    const found = await world().tried({ fields: null })
    expect(Object.fromEntries(found.matched.map(({ ours, field }) => [ours, field]))).toEqual({ text: 'content', vector: 'vector', title: 'title', address: 'url', rights: 'groups', date: 'changed' })
    expect(why(found)).toBeNull()
  })
  test('an index in which nothing looks like a text', async () => {
    const found = await world({ look: [field('a', 'number'), field('v', 'vector', { size: 384 })], parts: [{ id: '1', values: { a: 4 } }] }).tried({ fields: null })
    expect(found).toMatchObject({ model: null, questions: { asked: 0 } })
    expect(why(found)).toMatchObject({ code: 'no_text' })
  })
  test('a field that is not there: nothing more is asked, and it says which', async () => {
    const { tried, asked } = world()
    const found = await tried({ fields: { ...FIELDS, text: 'body' } })
    expect(why(found)).toEqual({ code: 'fields', message: 'The index has no field "body".' })
    expect(asked.map(({ what }) => what)).toEqual(['look', 'some'])
  })
  test('vectors of another size: their numbers are said, and nothing is compared', async () => {
    const { tried, asked } = world({ size: 1_536 })
    const found = await tried()
    expect(problems(found)).toEqual({ vector: 'other_size' })
    expect(why(found)).toMatchObject({ code: 'fields', message: expect.stringContaining('have 1536 numbers, and those of the model "made-up@1:384" have 384.') })
    expect(asked.map(({ what }) => what)).toEqual(['look', 'some'])
  })
  test('vectors with the right size from another model: a part is not near its own text', async () => {
    const found = await world({ gives: (hits) => hits.filter(({ likeness }) => likeness === null || likeness < 0.95), parts: Array.from({ length: 40 }, (_, n) => part(`p${n}`, `The text number ${n} of the word${n} and other${n * 7} things.`)) }).tried()
    expect(found.model).toMatchObject({ tried: 10, fits: false })
    expect(found.model!.found).toBeLessThan(8)
    expect(why(found)).toMatchObject({ code: 'other_model', message: expect.stringContaining('did not make the vectors of this index') })
  })
  test('one of ten that is not found is no reason: an index finds only about right', async () => {
    let calls = 0
    const parts = Array.from({ length: 40 }, (_, n) => part(`p${n}`, `The text number ${n} of the word${n} and other${n * 7} things.`))
    const found = await world({ parts, gives: (hits) => (hits[0]?.likeness != null && hits.length === 3 && ++calls === 4 ? [] : hits) }).tried()
    expect(found.model).toMatchObject({ tried: 10, found: 9, fits: true })
  })
  test('the same text in many parts: it is found by its text, too', async () => {
    const parts = Array.from({ length: 50 }, (_, n) => part(`p${n}`, 'You get a refund within ten days.'))
    expect((await world({ parts, gives: (hits) => hits.toReversed() }).tried()).model).toMatchObject({ tried: 10, found: 10, fits: true })
  })
  test('no model, and one that is away: the words are enough when the store has them', async () => {
    for (const [about, problem] of [[{ model: null }, 'no_model'], [{ model: { before: () => Promise.reject(new VectorProblem('away', 'It is away.')) } }, 'away']] as Array<[About, string]>) {
      const found = await world(about).tried()
      expect(found.model).toMatchObject({ problem, tried: 0, fits: null })
      expect(found.questions.found).toBe(3)
      expect(why(found)).toBeNull()
      expect(why(await world({ ...about, can: { words: null } }).tried())).toMatchObject({ code: 'nothing_to_compare' })
    }
  })
  test('neither words nor vectors: nothing could be found', async () => {
    const { vector: _, ...fields } = FIELDS
    const found = await world({ can: { words: null } }).tried({ fields })
    expect(found.model).toBeNull()
    expect(why(found)).toMatchObject({ code: 'nothing_to_compare', message: expect.stringContaining('no field with vectors is named') })
  })
  test('a store that finds nothing of what stands in it', async () => {
    const found = await world({ model: null, before: undefined, gives: undefined, can: { words: 'ranked' } }).tried()
    expect(why(found)).toBeNull()
    const deaf = world({ model: null })
    deaf.state.gives = (hits) => (deaf.asked.at(-1)?.what === 'some' ? hits : [])
    expect(why(await deaf.tried())).toMatchObject({ code: 'finds_nothing' })
  })
  test('an empty index can be kept: somebody fills it later', async () => {
    const found = await world({ parts: [] }).tried()
    expect(found).toMatchObject({ parts: 0, read: 0, model: { tried: 0, fits: null }, questions: { asked: 0, found: 0, ms: null } })
    expect(why(found)).toBeNull()
  })
  test('one part alone says nothing about the model', async () => {
    const found = await world({ parts: HELP.slice(0, 1) }).tried()
    expect(found.model).toMatchObject({ tried: 1, found: 1, fits: null })
    expect(why(found)).toBeNull()
  })
  test('groups that nobody here has: how many there are, and how many somebody has', async () => {
    const seen: unknown[] = []
    const known: AboutReaders['known'] = (area, kind, values) => Promise.resolve((seen.push([area, kind, [...values].sort()]), 0))
    const its = world({ index: { rights: { in: 'groups', everybody: 'desk' } }, parts_: { readers: { groups: () => Promise.resolve([]), email: () => Promise.resolve(null), known } } })
    expect((await its.tried()).readers).toEqual({ read: 1, known: 0 })
    expect(seen).toEqual([['support', 'groups', ['staff']]])
    expect((await its.tried({ rights: 'roles' })).rights).toBe('roles')
    const { rights: _, ...open } = FIELDS
    expect(await its.tried({ fields: open })).toMatchObject({ rights: null, readers: null })
  })
  test('the model is asked with the text of each part, and never with more of it than it needs', async () => {
    const its = world({ parts: [part('long', 'word '.repeat(5_000)), ...HELP] })
    await its.tried()
    const { questions } = its.models.now as ReturnType<typeof madeUpVectorModel>
    expect(Math.max(...questions.map(({ length }) => length))).toBeLessThanOrEqual(1_500)
  })
})
