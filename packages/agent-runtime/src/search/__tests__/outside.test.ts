/** The search in an index of the company (KBS-7): what it asks the store, what it makes of the answer, and when it says that there is none. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { madeUpVectorModel } from '../../testing/index.ts'
import { type HowToOrder, type OutsideSearchParts, type SortingModel, VectorProblem, type WithoutMeaning } from '../index.ts'
import { timeIn } from '../outside.ts'
import { IndexAway, type IndexHit, StoreProblem } from '../stores/index.ts'
import { type About, failure, FIELDS, HELP, names, OPEN, part, world } from './made-up-index.ts'

describe('what comes back', () => {
  test('words and meaning are asked at once, and joined as the search in our own documents does it', async () => {
    const { ask, asked } = world(OPEN)
    const got = await ask('How long does a reimbursement take, in days?')
    expect(names(got)[0]).toBe('refund')
    expect(got).toMatchObject({ without: null, model: 'made-up@1:384' })
    expect(got.said).toBeUndefined()
    expect(asked.map(({ what }) => what)).toEqual(['look', 'words', 'meaning'])
    expect(asked[1]!.words).toContain('reimbursement')
    expect(got.parts[0]).toMatchObject({ by: 'both', of: { id: 'https://help.acme.test/refund', name: 'refund', title: 'Page refund', about: { address: 'https://help.acme.test/refund', changedAt: '2026-11-02T10:00:00.000Z' } }, text: 'You get a refund within ten days.' })
    expect(got.parts[0]!.likeness).toBeGreaterThan(0.8)
  })
  test('only by words, and only by meaning', async () => {
    const byWords = world(OPEN)
    expect(names(await byWords.ask('refund', { by: 'words' }))).toEqual(['refund', 'refund-staff'])
    expect(byWords.asked.map(({ what }) => what)).toEqual(['look', 'words'])
    const byMeaning = world(OPEN)
    const got = await byMeaning.ask('Erstattung', { by: 'meaning' })
    expect(names(got).slice(0, 2).sort()).toEqual(['refund', 'refund-staff'])
    expect(byMeaning.asked.map(({ what }) => what)).toEqual(['look', 'meaning'])
  })
  test('a part with a code of the question comes first, whatever is nearer', async () => {
    const got = await world(OPEN).ask('Was the money of INV-2041 paid back as a refund?')
    expect(names(got)[0]).toBe('invoice')
  })
  test('a question with nothing but a code is not compared by meaning, and nobody has to look why', async () => {
    const { ask, told, asked } = world(OPEN)
    const got = await ask('INV-2041')
    expect(names(got)).toEqual(['invoice'])
    expect(got.without).toBe('only_codes')
    expect(asked.map(({ what }) => what)).toEqual(['look', 'words'])
    expect(told.without.map(([why]) => why)).toEqual(['only_codes'])
  })
  test('more than fit are not in the answer, and it says that there are more', async () => {
    const parts = Array.from({ length: 80 }, (_, n) => part(`refund-${n}`, `Refund number ${n}: ask the desk.`))
    const got = await world({ ...OPEN, parts }).ask('refund desk', { limit: 3 })
    expect(got.parts).toHaveLength(3)
    expect(got.more).toBe(true)
  })
  test('an empty index has no answer and no failure', async () => {
    const got = await world({ ...OPEN, parts: [] }).ask('refund')
    expect(got).toMatchObject({ parts: [], more: false, without: null })
  })
  test('the same text in two documents is one part, which names the other one', async () => {
    const got = await world({ ...OPEN, parts: [part('a', 'You get a refund within ten days.'), part('b', 'You get a refund within ten days.')] }).ask('refund')
    expect(got.parts).toHaveLength(1)
    expect(got.parts[0]!.alsoIn.map(({ name }) => name)).toEqual(['b'])
  })
  test('two parts of one document are parts of the same one, and the best says its name and its version', async () => {
    const url = 'https://help.acme.test/one'
    const got = await world({ ...OPEN, parts: [part('one-1', 'A refund takes ten days.', { url, title: 'One' }), part('one-2', 'A refund needs a receipt.', { url, title: 'One' })] }).ask('refund')
    expect(new Set(got.parts.map(({ document }) => document))).toEqual(new Set([url]))
    expect(new Set(got.parts.map(({ of }) => `${of.name} ${String(of.about.version)}`)).size).toBe(1)
    expect(got.parts.map(({ text }) => text).sort()).toEqual(['A refund needs a receipt.', 'A refund takes ten days.'])
  })
  test('without a title or an address, a part has the name of its file, or the one of the index', async () => {
    const parts = [part('1', 'About a refund.', { title: null, url: 'https://help.acme.test/guides/laptop%20rules.html?v=2' }), part('2', 'One more refund.', { title: ' ', url: '' }), part('3', 'And another refund.', { url: 'https://help.acme.test/%E0%A4%A/', title: '' })]
    const got = await world({ ...OPEN, parts }).ask('refund', { by: 'words' })
    expect(Object.fromEntries(got.parts.map(({ of }) => [of.name, [of.title, of.id]]))).toEqual({
      1: ['laptop rules.html', 'https://help.acme.test/guides/laptop%20rules.html?v=2'], 2: ['help', 'part 2'], 3: ['%E0%A4%A', 'https://help.acme.test/%E0%A4%A/'],
    })
  })
  test('fields that nobody named are not needed', async () => {
    const got = await world({ index: { rights: null }, fields: { text: 'content' }, model: null }).ask('refund')
    expect(got.parts[0]).toMatchObject({ of: { title: 'help', id: 'part refund', about: { address: null, changedAt: null } } })
  })
  test('of a part that is as long as a book, the piece that fits comes back', async () => {
    const book = `${'Nothing of interest stands here. '.repeat(400)}The refund takes ten days. ${'And so on it goes. '.repeat(400)}`
    const [first] = (await world({ ...OPEN, parts: [part('book', book)] }).ask('refund ten days', { by: 'words' })).parts
    expect(first!.text.length).toBeLessThanOrEqual(4_000)
    expect(first!.text).toContain('The refund takes ten days.')
  })
  test('a text that is a list, a number or nothing', async () => {
    const parts = [part('list', '', { content: ['A refund', 'takes ten days'] }), part('none', '', { content: null }), part('empty', '  ', { title: 'refund' })]
    const got = await world({ ...OPEN, parts }).ask('refund', { by: 'words' })
    expect(got.parts.map(({ of, text }) => [of.name, text])).toEqual([['list', 'A refund\ntakes ten days']])
  })
  test('each way to write a time is a time, and anything else is none', () => {
    const same = '2026-11-02T10:00:00.000Z'
    for (const one of ['2026-11-02T10:00:00Z', '2026-11-02T11:00:00+01:00', 1_793_613_600, 1_793_613_600_000, '1793613600', '1793613600000', ['2026-11-02T10:00:00Z']]) expect(timeIn(one)).toBe(same)
    expect(timeIn('2026-11-02')).toBe('2026-11-02T00:00:00.000Z')
    for (const one of [null, undefined, '', 'yesterday', '2026-13-45', true, {}, [], 0, -5, '11/02/2026']) expect(timeIn(one)).toBeNull()
  })
})

describe('who may see it', () => {
  const only = <T>(person: string, value: T, none: T): Promise<T> => Promise.resolve(person === 'ann' ? value : none)
  const people = (groups: string[], email: string | null = null): Partial<OutsideSearchParts> => ({ readers: { groups: (_, person) => only(person, groups, []), email: (_, person) => only(person, email, null), known: () => Promise.resolve(0) } })
  test('only parts for one of the groups of the person, and the store is asked for no other', async () => {
    const { ask, asked } = world({ parts_: people(['staff']) })
    const got = await ask('refund')
    expect(names(got)).toContain('refund')
    expect(names(got)).not.toContain('refund-staff')
    for (const { filter } of asked.slice(1)) expect(filter).toEqual({ field: expect.objectContaining({ name: 'groups' }), in: ['staff'] })
  })
  test('who is in no group finds nothing, and the store is not asked', async () => {
    const { ask, asked } = world({ parts_: people([]) })
    const got = await ask('refund')
    expect(got.parts).toEqual([])
    expect(got.said).toEqual([expect.stringContaining('this search is for nobody whom it could name')])
    expect(asked).toEqual([])
  })
  test('a word that stands for everybody is enough for whoever is in no group', async () => {
    const parts = [...HELP, part('all', 'A refund for everybody.', { groups: ['public'] })]
    const { ask } = world({ parts, parts_: people([]), index: { rights: { in: 'groups', everybody: 'public' } } })
    expect(names(await ask('refund'))).toEqual(['all'])
  })
  test('a start without a person sees only what is for everybody', async () => {
    const parts = [...HELP, part('all', 'A refund for everybody.', { groups: ['public'] })]
    const { ask } = world({ parts, parts_: people(['staff']), index: { rights: { in: 'groups', everybody: 'public' } } })
    for (const reader of [null, [], ['role:operator']]) expect(names(await ask('refund', { reader }))).toEqual(['all'])
  })
  test('addresses of people, in the letters of the sign-in and in small ones', async () => {
    const parts = [part('a', 'A refund for Ann.', { groups: ['Ann@acme.test'] }), part('b', 'A refund for ann in small letters.', { groups: ['ann@acme.test'] }), part('c', 'A refund for Bob.', { groups: ['bob@acme.test'] })]
    const { ask, asked } = world({ parts, parts_: people(['bob@acme.test'], 'Ann@acme.test'), index: { rights: { in: 'emails', everybody: null } } })
    expect(names(await ask('refund')).sort()).toEqual(['a', 'b'])
    expect(asked[1]!.filter).toMatchObject({ in: ['Ann@acme.test', 'ann@acme.test'] })
    expect(names(await world({ parts, parts_: people([], null), index: { rights: { in: 'emails', everybody: null } } }).ask('refund'))).toEqual([])
  })
  test('roles of the area need no person', async () => {
    const parts = [part('a', 'A refund for reviewers.', { groups: ['reviewer'] }), part('b', 'A refund for operators.', { groups: ['operator'] })]
    const { ask } = world({ parts, index: { rights: { in: 'roles', everybody: null } } })
    expect(names(await ask('refund'))).toEqual(['a'])
    expect(names(await ask('refund', { reader: ['role:operator'] }))).toEqual(['b'])
  })
  test('a store that forgets the filter shows nobody more: what does not fit is left out, and somebody is told', async () => {
    const { ask, told } = world({ parts_: people(['staff']), gives: () => HELP.map(({ id, values }) => ({ id, likeness: 0.9, values })) })
    const got = await ask('refund desk')
    expect(names(got)).not.toContain('refund-staff')
    expect(told.strange).toEqual([1, 1])
  })
  test('a part that says nothing about its readers is for nobody', async () => {
    const { ask } = world({ parts_: people(['staff']), gives: (): IndexHit[] => [{ id: 'x', likeness: 0.9, values: { content: 'A refund.' } }, { id: 'y', likeness: 0.9, values: { content: 'A second refund.', groups: null } }] })
    expect(names(await ask('refund'))).toEqual([])
  })
  test('without the field of the rights in the index, nobody gets anything out of it', async () => {
    const { ask, asked } = world({ parts_: people(['staff']), gone: ['groups'] })
    const error = await failure(ask('refund'))
    expect(error).toBeInstanceOf(StoreProblem)
    expect(error).toMatchObject({ code: 'no_field', message: expect.stringContaining('nobody gets anything out of it') })
    // looked at once more, because the index can have been made anew, and never asked
    expect(asked.map(({ what }) => what)).toEqual(['look', 'look'].slice(0, asked.length))
  })
  test('one part by its id is held to the same rights', async () => {
    const { search, index, state } = world({ parts_: people(['staff']) })
    const one = (id: string, reader: string[] | null = ['person:ann']) => search.one(index, { areaId: 'support', id, reader })
    expect(await one('refund')).toMatchObject({ text: 'You get a refund within ten days.', of: { name: 'refund' } })
    expect(await one('refund-staff')).toBeNull()
    expect(await one('never')).toBeNull()
    expect(await one('refund', null)).toBeNull()
    // a store that does not give the field back cannot say for whom it is
    state.hidden = ['groups']
    const hidden = world({ parts_: people(['staff']), hidden: ['groups'] })
    expect(await hidden.search.one(hidden.index, { areaId: 'support', id: 'refund', reader: ['person:ann'] })).toBeNull()
  })
})

describe('the conditions', () => {
  const north = [{ field: 'region', is: 'equals' as const, values: ['north'], orEmpty: false }]
  test('go to the store, and what does not fit is left out once more', async () => {
    const { ask, asked, told } = world(OPEN)
    expect(names(await ask('How many days?', { where: north }))).toEqual(['holiday'])
    expect(asked[1]!.filter).toEqual({ field: expect.objectContaining({ name: 'region' }), in: ['north'] })
    expect(told.strange).toEqual([])
    const careless = world({ ...OPEN, gives: () => HELP.map(({ id, values }) => ({ id, likeness: 0.9, values })) })
    expect(names(await careless.ask('days', { where: north }))).toEqual(['holiday'])
    expect(careless.told.strange).toEqual([4, 4])
  })
  test('one for a field that is not there ends the search with its name, after a second look', async () => {
    const { ask, asked } = world(OPEN)
    const error = await failure(ask('days', { where: [{ field: 'country', is: 'equals', values: ['DE'], orEmpty: false }] }))
    expect(error).toMatchObject({ code: 'no_field', message: 'A condition names the field "country", and the index has no such field.' })
    expect(asked.every(({ what }) => what === 'look')).toBe(true)
  })
})

describe('what leaves the Runtime', () => {
  test('a connection that is held back is not asked, for a search and for one part', async () => {
    const { ask, search, index, asked } = world({ ...OPEN, parts_: { isHeld: (_, connection) => Promise.resolve(connection === 'index-help') } })
    expect(await failure(ask('refund'))).toMatchObject({ name: 'IndexAway', code: 'stopped', mayPass: false })
    expect(await failure(search.one(index, { areaId: 'support', id: 'refund' }))).toMatchObject({ code: 'stopped' })
    expect(asked).toEqual([])
  })
  test('what the rules hide is searched with the hidden text, for the words and for the meaning', async () => {
    const { ask, asked, models } = world({ ...OPEN, parts_: { mayLeave: (_, value) => Promise.resolve(JSON.parse(JSON.stringify(value).replaceAll('Ann Miller', '[person]')) as Json) } })
    await ask('refund of Ann Miller')
    expect(asked[1]!.words).not.toContain('miller')
    expect((models.now as ReturnType<typeof madeUpVectorModel>).questions).toEqual(['refund of [person]'])
  })
  test('what the rules refuse goes nowhere: the question, or a value of a condition', async () => {
    const refused = world({ ...OPEN, parts_: { mayLeave: () => Promise.resolve(null) } })
    expect(await failure(refused.ask('refund'))).toMatchObject({ code: 'kept', mayPass: false, message: expect.stringContaining('Nothing was searched.') })
    const hidden = world({ ...OPEN, parts_: { mayLeave: (_, value) => Promise.resolve({ ...(value as object), values: ['[person]'] }) } })
    expect(await failure(hidden.ask('refund', { where: [{ field: 'region', is: 'equals', values: ['Ann Miller'], orEmpty: false }] }))).toMatchObject({ code: 'kept' })
    expect([...refused.asked, ...hidden.asked]).toEqual([])
  })
  test('a question about a case whose class may not go there asks nobody, neither the index nor a model (GRD-3)', async () => {
    const asked: string[] = []
    const { ask, asked: ofIndex } = world({ ...OPEN, parts_: { whyNotTo: (areaId, connection) => { asked.push(`${areaId} ${connection}`); return Promise.resolve('It has the class PROTECTED.') }, mayLeave: () => Promise.reject(new Error('it was asked')) } })
    const before = ofIndex.length
    expect(await failure(ask('refund'))).toMatchObject({ code: 'kept', mayPass: false, message: 'It has the class PROTECTED. Nothing was searched.' })
    expect([ofIndex.length, new Set(asked).size]).toEqual([before, 1])
    const open = world({ ...OPEN, parts_: { whyNotTo: () => Promise.resolve(null) } })
    expect((await open.ask('refund')).parts.length).toBeGreaterThan(0)
  })

  test('when nobody can look at it, it does not leave either', async () => {
    const { ask, asked } = world({ ...OPEN, parts_: { mayLeave: () => Promise.reject(new VectorProblem('away', 'The check does not answer.')) } })
    expect(await failure(ask('refund'))).toMatchObject({ code: 'check_away', mayPass: true, message: 'The check does not answer. So the question does not leave the Runtime, and nothing was searched.' })
    expect(asked).toEqual([])
  })
  test('the release that asks is known to whoever looks at it', async () => {
    const seen: unknown[] = []
    await world({ ...OPEN, parts_: { mayLeave: (area, value, release) => Promise.resolve((seen.push([area, release]), value)) } }).ask('refund', { forRelease: 'digest-1' })
    expect(seen).toEqual([['support', 'digest-1']])
  })
})

describe('without the meaning', () => {
  const without = async (about: About, question = 'refund', more = {}) => {
    const its = world({ ...OPEN, ...about })
    const got = await its.ask(question, more)
    return { got, its }
  }
  test('no model, no field for it, another size, and a store that cannot: the words answer, and somebody is told why', async () => {
    for (const [about, why, says] of [
      [{ model: null }, 'no_model', ''],
      [{ fields: { ...FIELDS, vector: undefined } }, 'no_vectors', 'name no field with vectors'],
      [{ size: 1_536 }, 'no_vectors', 'The vectors of the index have 1536 numbers, and those of the model "made-up@1:384" have 384.'],
      [{ can: { meaning: false } }, 'no_vectors', 'does not find the nearest vectors'],
      [{ model: { before: () => Promise.reject(new VectorProblem('away', 'It is away.')) } }, 'away', 'It is away.'],
    ] as Array<[About, WithoutMeaning, string]>) {
      const { got, its } = await without(about)
      expect(names(got)).toEqual(['refund', 'refund-staff'])
      expect(got).toMatchObject({ without: why, model: null })
      expect(its.told.without).toHaveLength(1)
      expect(its.told.without[0]![0]).toBe(why)
      expect(its.told.without[0]![1]).toContain(says)
      expect(its.asked.map(({ what }) => what)).toEqual(['look', 'words'])
    }
  })
  test('whoever wanted only the meaning gets the words then', async () => {
    const { got } = await without({ model: null }, 'refund', { by: 'meaning' })
    expect(names(got)).toEqual(['refund', 'refund-staff'])
    expect(got.without).toBe('no_model')
  })
  test('a store that does not say the size of its vectors is asked', async () => {
    const { got } = await without({ size: null })
    expect(got.without).toBeNull()
  })
  test('a model that is slow leaves the words, within the time of the question', async () => {
    const begun = performance.now()
    const { got } = await without({ model: { before: () => Bun.sleep(1_500) } }, 'refund', { withinMs: 500 })
    expect(performance.now() - begun).toBeLessThan(700)
    expect(got.without).toBe('late')
    expect(names(got)).toEqual(['refund', 'refund-staff'])
  })
  test('the model that the settings of the index name is the one that is asked', async () => {
    const its = world({ ...OPEN, index: { rights: null, model: { model: 'company@1:384' } } })
    expect((await its.ask('refund')).without).toBe('no_model')
    const company = madeUpVectorModel({ name: 'company@1:384' })
    const before = its.models.now
    its.models.now = company
    its.models.of('support')
    its.models.now = before
    expect((await its.ask('refund')).model).toBe('company@1:384')
    expect(company.questions).toEqual(['refund'])
  })
})

describe('without the words', () => {
  test('a store that has none says so in the answer, once, and the meaning has all the weight', async () => {
    const { ask, asked } = world({ ...OPEN, can: { words: null } })
    const got = await ask('reimbursement')
    expect(names(got).slice(0, 2).sort()).toEqual(['refund', 'refund-staff'])
    expect(got.said).toEqual([expect.stringContaining('only meanings were compared')])
    expect(asked.map(({ what }) => what)).toEqual(['look', 'meaning'])
    expect((await ask('reimbursement', { by: 'meaning' })).said).toBeUndefined()
  })
  test('a store that only says which parts have a word: ours puts them in order', async () => {
    const parts = [part('a', 'The desk is here, and the desk is there.'), part('b', 'The desk has the refund for the outage.'), ...Array.from({ length: 6 }, (_, n) => part(`c${n}`, `The desk number ${n}.`))]
    const its = world({ ...OPEN, parts, can: { words: 'found' }, gives: (hits) => [...hits].sort((x, y) => (x.id < y.id ? -1 : 1)) })
    expect(names(await its.ask('refund outage desk', { by: 'words' }))[0]).toBe('b')
  })
  test('a store whose nearness is no cosine still has an order', async () => {
    const got = await world({ ...OPEN, can: { words: null }, noNumbers: true }).ask('reimbursement', { how: { meaning: 0.5, least: 0, once: false, sort: false } })
    expect(names(got).slice(0, 2).sort()).toEqual(['refund', 'refund-staff'])
    expect(got.parts[0]).toMatchObject({ likeness: null, by: 'meaning' })
    expect(got.parts[0]!.score).toBeGreaterThan(got.parts.at(-1)!.score)
  })
  test('parts that are too far away are not found', async () => {
    const got = await world({ ...OPEN, model: { least: 0.9999 } }).ask('reimbursement', { by: 'meaning' })
    expect(names(got)).toEqual([])
  })
})

describe('a store with an order of its own', () => {
  const order = ['holiday', 'invoice', 'refund', 'outage']
  const WITHOUT_VECTORS = { text: 'content', title: 'title', address: 'url' }
  test('gets the whole question once, and its order stays, whatever the words say', async () => {
    const { ask, asked, told } = world({ ...OPEN, order, fields: WITHOUT_VECTORS })
    const got = await ask('How long does a refund take?')
    expect(names(got)).toEqual(order)
    expect(asked.map(({ what }) => what)).toEqual(['look', 'question'])
    expect(asked[1]!.question).toBe('How long does a refund take?')
    expect(got).toMatchObject({ without: null, model: null })
    expect([got.said, told.without]).toEqual([undefined, []])
    expect(got.parts.map(({ place, likeness }) => [place, likeness])[0]).toEqual(['Page 7', null])
  })
  test('for words alone and for the meaning alone it is the same question, and a code does not change the order', async () => {
    for (const by of ['words', 'meaning', 'both'] as const) {
      const { ask, asked } = world({ ...OPEN, order, fields: WITHOUT_VECTORS })
      expect(names(await ask('Was INV-2041 paid?', { by }))).toEqual(order)
      expect(asked.map(({ what }) => what)).toEqual(['look', 'question'])
    }
  })
  test('the weights of a base change nothing, its lowest score and its number of parts do', async () => {
    const { ask } = world({ ...OPEN, order, fields: WITHOUT_VECTORS })
    const how = { meaning: 0.2, least: 0, once: false, sort: false } as HowToOrder
    expect(names(await ask('refund', { how, limit: 3 }))).toEqual(order.slice(0, 3))
    expect(names(await ask('refund', { how: { ...how, meaning: 1 } }))).toEqual(order)
  })
  test('with vectors of the company beside it, both lists count', async () => {
    const { ask, asked } = world({ ...OPEN, order })
    const got = await ask('How do I get my money back?')
    expect(asked.map(({ what }) => what).sort()).toEqual(['look', 'meaning', 'question'])
    expect(names(got)[0]).toBe('refund')
    expect(got.parts[0]).toMatchObject({ by: 'both', inWords: 3 })
  })
  test('what it found without the words of the question does not come before what the vectors found', async () => {
    const small = Array.from({ length: 3 }, (_, n) => part(`small-${n}`, `How do I get there, and to the other house number ${n}?`))
    const parts = [...small, part('refund', 'You get a refund within ten days.'), part('back', 'A reimbursement is on your card after a week.')]
    const got = await world({ ...OPEN, parts, order: ['small-0', 'small-1', 'small-2', 'refund'] }).ask('Where do I find my money, when I get it back?')
    expect(names(got)).toEqual(['refund', 'back', 'small-0', 'small-1', 'small-2'])
    expect(got.parts.map(({ by }) => by)).toEqual(['both', 'meaning', 'words', 'words', 'words'])
  })
  test('only the hidden text of a question goes there, and nobody gets what is for somebody else', async () => {
    const { ask, asked } = world({ order: ['refund-staff', 'refund'], fields: { ...WITHOUT_VECTORS, rights: 'groups' }, parts_: { mayLeave: (_, value) => Promise.resolve({ ...(value as object), question: 'refund for [hidden]' } as Json), readers: { groups: () => Promise.resolve(['staff']), email: () => Promise.resolve(null), known: () => Promise.resolve(0) } } })
    expect(names(await ask('refund for Ann Example'))).toEqual(['refund'])
    expect(asked[1]).toMatchObject({ question: 'refund for [hidden]', filter: { in: ['staff'] } })
  })
})

describe('a store that is asked in the name of a person', () => {
  const readers = (email: string | null): Partial<OutsideSearchParts> => ({ readers: { groups: () => Promise.resolve([]), email: (_, person) => Promise.resolve(person === 'ann' ? email : null), known: () => Promise.resolve(0) } })
  const personal: About = { index: { rights: null, asPerson: true }, order: ['refund'], fields: { text: 'content' }, says: { isPersonal: true } }
  test('hears their address with every question, and with one part', async () => {
    const { ask, asked, search, index } = world({ ...personal, parts_: readers('ann@acme.test') })
    expect(names(await ask('refund'))).toEqual(['refund'])
    expect(await search.one(index, { areaId: 'support', id: 'refund', reader: ['person:ann'] })).not.toBeNull()
    expect(asked.map(({ what, as }) => as ?? what)).toEqual(['look', 'ann@acme.test', 'question', 'ann@acme.test', 'one'])
  })
  test('is not asked for nobody, or for somebody who has left', async () => {
    const { ask, asked, search, index } = world({ ...personal, parts_: readers(null) })
    for (const reader of [['person:ann'], ['person:gone', 'role:reviewer'], ['role:reviewer'], undefined]) {
      const got = await ask('refund', { reader } as never)
      expect(got.parts).toEqual([])
      expect(got.said).toEqual([expect.stringContaining('shows each person only what they may see there')])
      expect(await search.one(index, { areaId: 'support', id: 'refund', ...(reader && { reader }) })).toBeNull()
    }
    expect(asked).toEqual([])
  })
  test('settings that do not say so find nothing in it, and settings that say it find nothing in an index that is open to all', async () => {
    const opened = world({ ...personal, index: { rights: null }, parts_: readers('ann@acme.test') })
    const error = (await failure(opened.ask('refund'))) as StoreProblem
    expect([error.code, error.message.includes('ask_as_person')]).toEqual(['personal', true])
    const { ask, asked } = world({ ...personal, says: {}, parts_: readers('ann@acme.test') })
    expect(((await failure(ask('refund'))) as StoreProblem).message).toContain('shows the same to everybody')
    expect(asked.map(({ what }) => what)).toEqual(['look'])
  })
})

describe('the settings of a base', () => {
  const HOW: HowToOrder = { meaning: 0.5, least: 0, once: false, sort: false }
  test('a lowest score leaves the others under it', async () => {
    const { ask } = world(OPEN)
    const all = await ask('refund desk', { how: HOW })
    const least = (all.parts[0]!.score + all.parts.at(-1)!.score) / 2
    const some = await ask('refund desk', { how: { ...HOW, least } })
    expect(some.parts.length).toBeLessThan(all.parts.length)
    expect(some.underCount).toBe(all.parts.length - some.parts.length)
    expect(some.under[0]).toHaveProperty('text')
  })
  test('what says the same as a better part makes room', async () => {
    const parts = [part('a', 'You get a refund within ten days of the return.'), part('b', 'You get a refund within ten days of the return!'), part('c', 'A refund for a gift goes to whoever bought it.')]
    const got = await world({ ...OPEN, parts }).ask('refund', { limit: 2, how: { ...HOW, once: true } })
    expect(names(got)).toContain('c')
    expect(got.alike).toHaveLength(1)
  })
  test('a second model puts them in order, and when it is away the first order holds', async () => {
    const sorter = (scores: (texts: readonly string[]) => Promise<number[]>): SortingModel => ({ name: 'sorter@1', called: ['sorter@1'], isHere: true, labels: [], reads: 20, letters: null, withinMs: 500, scores: (_, texts) => scores(texts) }) as SortingModel
    const sorted = await world({ ...OPEN, sorter: sorter((texts) => Promise.resolve(texts.map((one) => (one.includes('within ten days') ? 1 : one.includes('outage') ? 0.5 : 0)))) }).ask('refund desk', { how: { ...HOW, sort: true } })
    expect(names(sorted)[0]).toBe('refund')
    expect(sorted.sortedBy).toBe('sorter@1')
    const away = await world({ ...OPEN, sorter: sorter(() => Promise.reject(new VectorProblem('away', 'away'))) }).ask('refund desk', { how: { ...HOW, sort: true } })
    expect(away).toMatchObject({ sortedBy: null, notSorted: 'away' })
    expect(names(away)[0]).toBe('refund-staff')
  })
  describe('newer documents count more (KNW-9): no store weighs a day, so it is done here', () => {
    const age = { days: 90, floor: 0.3, day: 'changed' as const, field: null, today: '2026-12-31', timeZone: 'Europe/Berlin' }
    const prices = [part('old', 'The price of a lamp is 40 euros.', { changed: '2024-01-10' }), part('new', 'The price of a lamp is now 45 euros.', { changed: '2026-12-12' }), part('none', 'A lamp has a price.', { changed: null })]
    const lamp = 'price of a lamp'
    test('by the field that the settings of the index name as its date, with the numbers that explain the order', async () => {
      const its = world({ ...OPEN, parts: prices })
      const before = await its.ask(lamp, { by: 'words', how: HOW })
      const got = await its.ask(lamp, { by: 'words', how: { ...HOW, age } })
      expect(names(got)).toEqual(['new', 'none', 'old'])
      expect(got.parts.map(({ aged }) => aged!.day)).toEqual(['2026-12-12', null, '2024-01-10'])
      expect(got.parts.map(({ aged }) => Number(aged!.weight.toFixed(3)))).toEqual([Number((0.5 ** (19 / 90)).toFixed(3)), 0.65, 0.3])
      for (const { score, aged } of got.parts) expect(score).toBeCloseTo(aged!.fits * aged!.weight, 10)
      expect(before.parts.every((one) => !('aged' in one))).toBe(true)
      // with more to choose from, and one question to the store as before
      expect(its.asked.filter(({ what }) => what === 'words').map(({ most }) => most)).toEqual([50, 150])
    })
    test('by a field of the index, which comes back with the parts, and one that is still to come is not new', async () => {
      const parts = [part('now', 'The price of a lamp is 40 euros.', { valid_from: '2026-11-01' }), part('soon', 'The price of a lamp will be 45 euros.', { valid_from: '2027-02-01' }), part('stamp', 'The price of a lamp was 30 euros.', { valid_from: 1_577_836_800 })]
      const its = world({ ...OPEN, parts, also: { valid_from: 'day' } })
      const got = await its.ask(lamp, { by: 'words', how: { ...HOW, age: { ...age, day: 'field', field: 'valid_from' } } })
      expect(got.parts.map(({ of, aged }) => [of.name, aged!.day, aged!.weight >= 0.5])).toEqual([['now', '2026-11-01', true], ['stamp', '2020-01-01', false], ['soon', '2027-02-01', false]])
    })
    test('a field that the index does not have, and the day on which a document was made: nothing is new or old, and the order stays', async () => {
      for (const which of [{ day: 'field' as const, field: 'valid_from' }, { day: 'made' as const, field: null }]) {
        const [before, got] = [await world({ ...OPEN, parts: prices }).ask(lamp, { by: 'words', how: HOW }), await world({ ...OPEN, parts: prices }).ask(lamp, { by: 'words', how: { ...HOW, age: { ...age, ...which } } })]
        expect(names(got)).toEqual(names(before))
        expect(got.parts.map(({ aged }) => [aged!.day, aged!.weight])).toEqual(got.parts.map(() => [null, 0.65]))
      }
    })
    test('of the same text in two documents, the newer one says how old it is, and stands for both', async () => {
      const text = 'The price of a lamp is 40 euros.'
      const got = await world({ ...OPEN, parts: [part('a', text, { changed: '2020-01-01' }), part('b', text, { changed: '2026-12-31' })] }).ask(lamp, { by: 'words', how: { ...HOW, age } })
      expect(got.parts.map(({ of, alsoIn, aged }) => [of.name, alsoIn.map(({ name }) => name), aged!.weight])).toEqual([['b', ['a'], 1]])
    })
  })
  test('a draft of an answer is compared with the question together', async () => {
    const { ask, models } = world(OPEN)
    const got = await ask('What do I get?', { draft: 'A reimbursement', by: 'meaning' })
    expect(got.drafted).toBe(true)
    expect(names(got).slice(0, 2).sort()).toEqual(['refund', 'refund-staff'])
    expect((models.now as ReturnType<typeof madeUpVectorModel>).questions).toEqual(['What do I get?', 'A reimbursement'])
  })
})

describe('the store', () => {
  test('is looked at once in five minutes, and again when the settings change', async () => {
    const { ask, asked, index, search } = world(OPEN)
    await ask('refund')
    await ask('outage')
    expect(asked.filter(({ what }) => what === 'look')).toHaveLength(1)
    await search.ask({ ...index, digest: 'second' }, { areaId: 'support', question: 'refund', by: 'words', limit: 3 })
    expect(asked.filter(({ what }) => what === 'look')).toHaveLength(2)
    // the same name in another area is another index
    await search.ask({ ...index, digest: 'second' }, { areaId: 'other', question: 'refund', by: 'words', limit: 3 })
    expect(asked.filter(({ what }) => what === 'look')).toHaveLength(3)
  })
  test('when the index was made anew since the last look, the question is asked once more', async () => {
    const its = world(OPEN)
    await its.ask('refund')
    let isOld = true
    its.state.before = (what) => {
      if (what === 'look') isOld = false
      else if (isOld) throw new StoreProblem('no_index', 'The index is not there.')
    }
    expect(names(await its.ask('refund', { by: 'words' }))).toEqual(['refund', 'refund-staff'])
    expect(its.asked.filter(({ what }) => what === 'look')).toHaveLength(2)
  })
  test('one that is still not there after that is told once, and not asked again and again', async () => {
    const its = world(OPEN)
    await its.ask('refund')
    its.state.before = (what) => {
      if (what !== 'look') throw new StoreProblem('no_index', 'The index is not there.')
    }
    expect(await failure(its.ask('refund', { by: 'words' }))).toMatchObject({ code: 'no_index' })
    expect(its.asked.filter(({ what }) => what === 'look')).toHaveLength(2)
  })
  test('a failure of one of the two lists is no answer with the other one', async () => {
    for (const broken of ['words', 'meaning']) {
      const its = world({ ...OPEN, before: (what) => (what === broken ? Promise.reject(new IndexAway('away', 'It does not answer.', true)) : undefined) })
      expect(await failure(its.ask('refund'))).toMatchObject({ code: 'away' })
    }
  })
  test('one that is slow ends the search within the time of the question', async () => {
    const its = world({ ...OPEN, before: (what) => (what === 'look' ? undefined : Bun.sleep(3_000)) })
    const begun = performance.now()
    expect(await failure(its.ask('refund', { withinMs: 300 }))).toMatchObject({ code: 'too_slow' })
    expect(performance.now() - begun).toBeLessThan(600)
  })
  test('the look counts in the same time', async () => {
    const its = world({ ...OPEN, before: () => Bun.sleep(200) })
    const begun = performance.now()
    expect(await failure(its.ask('refund', { withinMs: 300 }))).toMatchObject({ code: 'too_slow' })
    expect(performance.now() - begun).toBeLessThan(500)
  })
  test('whoever stops the question gets their own reason back', async () => {
    const stop = new AbortController()
    const its = world({ ...OPEN, before: () => Bun.sleep(1_000) })
    const asked = failure(its.ask('refund', { signal: stop.signal }))
    setTimeout(() => stop.abort(new Error('The person went away.')), 50)
    expect(await asked).toMatchObject({ message: 'The person went away.' })
  })
  test('forty questions at once give the same answer as one', async () => {
    const { ask } = world(OPEN)
    const all = await Promise.all(Array.from({ length: 40 }, () => ask('refund')))
    for (const one of all) expect(names(one)).toEqual(names(all[0]!))
  })
})
