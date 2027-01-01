/** Algolia against its made-up copy: the smallest key is enough to find, nothing is written over by mistake, and what a person has seen can be written again (APP-3, #2148). */
import { beforeEach, describe, expect, test } from 'bun:test'
import { algoliaKey, DEV_ALGOLIA } from '../../../../../../../infra/dev/fake-apps/algolia.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld } from './world.ts'

type Company = 'fabrikam' | 'globex'
const isCompany = (who: string): who is Company => who === 'fabrikam' || who === 'globex'

describe('Algolia', () => {
  const world = madeUpWorld({
    app: 'algolia', service: 'algolia', person: 'fabrikam',
    // "searcher" has the key that only searches, and "products" one that holds for some of the indexes
    secretOf: (who) => (isCompany(who) ? algoliaKey(who) : algoliaKey('fabrikam', who === 'searcher' ? 'search' : 'products')),
    fields: (who) => ({ app: DEV_ALGOLIA[isCompany(who) ? who : 'fabrikam'], region: who === 'globex' ? 'de' : 'us' }),
  })
  const { read, answered, done, call, write, notRead, notDone, untilDone, shown } = world
  /** What comes of it, whether it only reads or changes something. */
  const tried = (action: string, input: JsonObject) => (/^(add|change|delete)-/.test(action) ? write(action, input) : world.connector.read(call(action, input)))
  const does = (command: string, input: JsonObject): Promise<any> => world.apps.do('algolia', command, input)
  beforeEach(() => { void does('works_for', { ms: 0 }) })
  const there = (index = 'products', company: Company = 'fabrikam'): any => world.state().apps[company].indexes[index]
  const rowOf = (record: string, index?: string): any => there(index).newest.find(({ objectID }: any) => objectID === record)
  const sent = (method: string, path: RegExp) => world.apps.log.filter(({ what }) => what.startsWith(`${method} `) && path.test(what))
  const found = async (input: JsonObject): Promise<string[]> => (await read('find', { index: 'products', ...input })).records.map(({ record }: any) => record)
  const value = (field: string, text: string, as?: string): JsonObject => ({ field, value: text, ...(as && { as }) })
  const change = (record: string, ...values: JsonObject[]): JsonObject => ({ index: 'products', records: [{ record, values }] })
  const add = (record: string | null, ...values: JsonObject[]): JsonObject => ({ index: 'products', records: [{ ...(record !== null && { record }), values }] })

  describe('finding', () => {
    test('by words, by several conditions at once, and in the order of a copy that sorts otherwise', async () => {
      expect(await found({ words: 'chair' })).toEqual(['chair-17', 'chair-18', 'chair-19'])
      expect(await found({ index: 'products_price_asc', words: 'chair' })).toEqual(['chair-19', 'chair-18', 'chair-17'])
      expect(await found({ where: [{ field: 'category', values: ['Tables', 'Lamps'] }, { field: 'price', is: 'at_most', values: ['320'] }] })).toEqual(['lamp-1', 'table-5'])
      expect(await found({ where: [{ field: 'category', is: 'none_of', values: ['Tables', 'Chairs'] }] })).toEqual(['lamp-1'])
      expect(await found({ where: [{ field: 'price', is: 'at_least', values: ['129.5'] }, { field: 'price', is: 'at_most', values: ['149'] }] })).toEqual(['chair-17', 'chair-18'])
      // one that is open only for filters and not for counting
      expect((await answered('find', { index: 'products', where: [{ field: 'inStock', values: ['false'] }] })).notes).toEqual([])
    })
    test('a value with quotation marks, brackets or a word of the filter in it is only a value', async () => {
      await does('put', { record: 'odd', values: { name: 'Odd', category: 'A "big" one) OR category:Chairs \\ AND NOT' } })
      expect(await found({ where: [{ field: 'category', values: ['A "big" one) OR category:Chairs \\ AND NOT'] }] })).toEqual(['odd'])
      expect(await found({ where: [{ field: 'category', values: ['x" OR category:"Chairs'] }] })).toEqual([])
    })
    test('by a number that the settings do not open for words, and by a field that is closed the answer says why it is empty', async () => {
      const byNumber = await answered('find', { index: 'products', where: [{ field: 'popularity', values: ['80', '90'] }] })
      expect([(byNumber.output as any).records.map(({ record }: any) => record), byNumber.notes]).toEqual([['chair-17', 'chair-18'], []])
      // a comparison needs no open field, so nothing is said about it
      expect(await answered('find', { index: 'products', where: [{ field: 'price', is: 'at_least', values: ['99999'] }] })).toMatchObject({ output: { total: 0 }, notes: [] })
      const closed = await answered('find', { index: 'products', where: [{ field: 'maker.country', values: ['SE'] }] })
      expect(closed).toMatchObject({ output: { total: 0, records: [] }, notes: [expect.stringMatching(/"maker\.country".*attributesForFaceting/)] })
      // it would be left out in silence
      expect((await answered('find', { index: 'products', where: [{ field: 'maker.country', is: 'none_of', values: ['SE'] }] })).notes).toHaveLength(1)
      expect((await answered('find', { index: 'products', where: [{ field: 'category', values: ['Beds'] }] })).notes).toEqual([])
    })
    test('counts by a field, and says by which it cannot', async () => {
      const outcome = await answered('find', { index: 'products', countBy: ['category', 'price'], fields: ['name'], most: 1 })
      expect(outcome.output).toEqual({ total: 6, isExact: true, records: [{ record: 'chair-17', values: [{ field: 'name', value: 'Chair with arms', as: 'text' }] }], counts: [{ field: 'category', value: 'Chairs', count: 3 }, { field: 'category', value: 'Tables', count: 2 }, { field: 'category', value: 'Lamps', count: 1 }] })
      expect(outcome.notes).toEqual([expect.stringContaining('Algolia counts nothing by "price"')])
    })
    test('in an index with a million records: a thousand of them, page by page, and an estimate of all', async () => {
      await does('alike', { records: 1_000_000 })
      const outcome = await read('find', { index: 'products', most: 1_000 })
      expect([outcome.total, outcome.isExact, outcome.records.length, new Set(outcome.records.map(({ record }: any) => record)).size]).toEqual([1_000_006, false, 1_000, 1_000])
      expect(sent('POST', /\/query/)).toHaveLength(20)
      expect(await read<any[]>('list-indexes', { words: 'articles' })).toMatchObject([{ index: 'articles', records: 2 }])
    }, 30_000)
    test('does not count among the searches of people', async () => {
      await does('search', { words: 'chair' })
      await found({ words: 'chair' })
      await found({ words: 'chair', where: [{ field: 'popularity', values: ['80'] }] })
      expect(there().looked_for_today).toEqual({ chair: 1 })
    })
    test('a comparison without a number, too many words and an index that is not there are no question', async () => {
      await notRead('find', { index: 'products', where: [{ field: 'changedAt', is: 'at_least', values: ['2027-03-01'] }] }, /seconds since 1970/)
      await notRead('find', { index: 'products', where: [{ field: 'price', is: 'at_most', values: ['1', '2'] }] }, /one number/)
      await notRead('find', { index: 'products', words: 'ä'.repeat(300) }, /512 bytes/)
      expect(await tried('find', { index: 'nothing' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    })
    test('a long value stands in a list with its beginning, and in the record itself whole', async () => {
      await does('put', { record: 'long', values: { name: 'Long', text: 'x'.repeat(5_000) } })
      const [long] = (await read('find', { index: 'products', words: 'long', fields: ['text'] })).records.filter(({ record }: any) => record === 'long')
      expect(long.values[0].value).toBe(`${'x'.repeat(1_000)}…`)
      expect((await read('read-record', { index: 'products', record: 'long' })).values[1].value).toHaveLength(5_000)
    })
  })

  describe('a key', () => {
    test('that only searches is enough to find and to read, and for nothing else', async () => {
      world.as('searcher')
      expect(await found({ words: 'lamp', where: [{ field: 'popularity', values: ['50'] }] })).toEqual(['lamp-1'])
      expect(await read('read-record', { index: 'products', record: 'chair-17' })).toMatchObject({ values: expect.arrayContaining([{ field: 'price', value: '149', as: 'number' }]) })
      for (const [action, input] of [['list-indexes', {}], ['read-settings-of-index', { index: 'products' }], ['read-numbers-of-search', { index: 'products' }]] as const) expect(await tried(action, input)).toMatchObject({ kind: 'refused', code: 'not_allowed' })
      expect(await tried('add-records', add('x', value('name', 'X')))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
      expect(await tried('delete-records', { index: 'products', records: ['chair-17'] })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
      expect(there().records).toBe(6)
    })
    test('that holds for some indexes sees no other', async () => {
      world.as('products')
      expect((await read<any[]>('list-indexes', {})).map(({ index }) => index)).toEqual(['products', 'products_price_asc'])
      expect(await tried('read-record', { index: 'articles', record: 'help-1' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    })
    test('that ended asks for a new sign-in, and the one of another company sees only its own', async () => {
      world.as('globex')
      expect((await read<any[]>('list-indexes', {})).map(({ index, records }) => [index, records])).toEqual([['products', 1]])
      expect(await read('read-numbers-of-search', { index: 'products' })).toMatchObject({ searches: 0, percentWithoutResult: '0.00', mostSearched: [] })
      world.apps.fault({ fault: 'token_ended', service: 'algolia' })
      expect(await tried('find', { index: 'products' })).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    })
    test('is in no answer and in no record of the calls', async () => {
      await read('find', { index: 'products' })
      const key = algoliaKey()
      expect(JSON.stringify(world.apps.log.map(({ what }) => what))).not.toContain(key)
    })
  })

  describe('reading', () => {
    test('a record says of each value what it is, so that it can be written again, and nothing of what is hidden', async () => {
      const { values } = await read('read-record', { index: 'products', record: 'lamp-1' })
      const by = Object.fromEntries(values.map(({ field, ...one }: any) => [field, one]))
      expect(by).toMatchObject({ name: { value: 'Lampe „Abend“ 💡', as: 'text' }, price: { value: '79', as: 'number' }, inStock: { value: 'true', as: 'yes_no' }, colours: { value: '[]', as: 'json' }, maker: { value: '', as: 'empty' } })
      expect(by).not.toHaveProperty('purchasePrice')
      expect(await tried('read-record', { index: 'products', record: 'nothing' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    })
    test('the settings in words that somebody understands, and the rest as it is', async () => {
      const settings = await read('read-settings-of-index', { index: 'products' })
      expect(settings).toMatchObject({ searches: ['name', 'brand', 'description'], filters: [{ field: 'category', isCounted: true }, { field: 'brand', isCounted: true }, { field: 'inStock', isCounted: false }, { field: 'colours', isCounted: true }], sorts: [{ field: 'popularity', order: 'desc' }], copies: ['products_price_asc'], hidden: ['purchasePrice'], languages: ['en', 'de'], reach: 1_000 })
      expect(settings.others).toContainEqual({ setting: 'removeStopWords', value: 'true' })
      expect((await read('read-settings-of-index', { index: 'products_price_asc' })).sorts).toEqual([{ field: 'price', order: 'asc' }, { field: 'popularity', order: 'desc' }])
    })
    test('the numbers: how many searches, what people look for, and what they do not find', async () => {
      const numbers = await read('read-numbers-of-search', { index: 'products', from: '2027-03-24', until: '2027-03-30' })
      expect(numbers).toMatchObject({ searches: 878 * 7, withoutResult: 40 * 7, percentWithoutResult: '4.56', mostSearched: [{ words: 'chair', searches: 2_940, results: 3 }, { words: 'table' }, { words: '' }, { words: 'lamp' }, { words: 'sofa' }, { words: 'chair with whels' }], foundNothing: [{ words: 'sofa', searches: 217, withFilter: 14 }, { words: 'chair with whels' }] })
      expect(numbers.days).toHaveLength(7)
      const usual = await read('read-numbers-of-search', { index: 'products' })
      expect([usual.from, usual.until, usual.days.length]).toEqual(['2027-03-24', '2027-03-31', 8])
      await notRead('read-numbers-of-search', { index: 'products', from: '2027-03-31', until: '2027-03-01' }, /"from" is after "until"/)
    })
    test('the numbers wait as long as Algolia says when a hundred calls of a minute are used up', async () => {
      world.apps.limits(true)
      for (let nth = 0; nth < 40; nth++) if ((await tried('read-numbers-of-search', { index: 'products' })).kind !== 'done') break
      expect(await tried('read-numbers-of-search', { index: 'products' })).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
    }, 60_000)
  })

  describe('adding', () => {
    const SOFA = add('sofa-1', value('name', 'Sofa'), value('price', '990'), value('colours', '["grey","green"]'), value('inStock', 'true'))
    test('writes each value as the other records have it, and visitors find it', async () => {
      expect(await done('add-records', SOFA)).toEqual({ index: 'products', records: ['sofa-1'], isVisible: true })
      expect(rowOf('sofa-1')).toEqual({ objectID: 'sofa-1', name: 'Sofa', price: 990, colours: ['grey', 'green'], inStock: true })
      expect(await found({ words: 'sofa', where: [{ field: 'price', is: 'at_least', values: ['900'] }] })).toEqual(['sofa-1'])
    })
    test('a person sees every value and the index before', async () => {
      expect(await shown('add-records', { ...SOFA, records: [...(SOFA.records as JsonObject[]), { values: [value('name', 'Stool')] }] })).toMatchObject({ parts: [{ title: 'Sofa (sofa-1)', text: 'name: Sofa\nprice: 990\ncolours: ["grey","green"]\ninStock: true' }, { title: 'Stool', text: 'name: Stool' }], records: 2, facts: [{ kind: 'into', value: 'products' }] })
    })
    test('one without a number gets one, and it is the same however often it is tried', async () => {
      const { outcome } = await untilDone(call('add-records', add(null, value('name', 'Stool'))))
      expect([outcome.output.records[0], there().records]).toEqual([expect.stringMatching(/^[0-9a-f-]{36}-1$/), 7])
    })
    test('writes over nothing that is there, and takes a text for a number only when somebody says so', async () => {
      await notDone('add-records', add('chair-17', value('name', 'New')), /"chair-17" is there already.*"change-records"/)
      await notDone('add-records', add('x', value('price', 'cheap')), /"price" has a number there, and "cheap" is none\. Say in "as"/)
      await notDone('add-records', add('x', value('price', 'cheap', 'number')), /"cheap" in "price" is not a number/)
      await notDone('add-records', add('x', value('inStock', 'maybe')), /yes or no/)
      await notDone('add-records', add('x', value('colours', 'grey')), /a list or a value with parts/)
      await notDone('add-records', add('x', value('objectID', 'y')), /stands in "record"/)
      await notDone('add-records', add('x', value('name', 'a'), value('name', 'b')), /"name" stands in one record twice/)
      await notDone('add-records', { index: 'products', records: [...(SOFA.records as JsonObject[]), ...(SOFA.records as JsonObject[])] }, /"sofa-1" stands in the list twice/)
      expect(there().records).toBe(6)
      await done('add-records', add('x', value('price', 'on request', 'text')))
      expect(rowOf('x').price).toBe('on request')
    })
    test('makes no index by a slip of the pen, and one when somebody says so', async () => {
      const slip = { ...SOFA, index: 'prodcts' }
      expect(await tried('add-records', slip)).toMatchObject({ kind: 'refused', code: 'not_found' })
      expect(world.state().apps.fabrikam.indexes).not.toHaveProperty('prodcts')
      const wanted = { ...SOFA, index: 'sofas', isNewIndex: true }
      expect(await shown('add-records', wanted)).toMatchObject({ facts: [{ kind: 'makes', value: 'sofas' }] })
      await done('add-records', wanted)
      expect(there('sofas').records).toBe(1)
      // the first try has made it, and the second one finds it
      expect((await untilDone(call('add-records', { ...SOFA, index: 'more-sofas', isNewIndex: true }))).outcome.output).toMatchObject({ index: 'more-sofas', isVisible: true })
      expect(there('more-sofas').records).toBe(1)
    })
    test('all of them are written or none: one record that is too large stops the whole call', async () => {
      const outcome = await tried('add-records', { index: 'products', records: [{ record: 'small', values: [value('name', 'S')] }, { record: 'big', values: [value('text', 'x'.repeat(100_000))] }] })
      expect(outcome).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('Record at the position 1 objectID=big is too big') })
      expect(there().records).toBe(6)
      expect(await tried('add-records', { ...SOFA, index: 'products_price_asc' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('replica') })
    })
    test('five hundred at once, in one call', async () => {
      const records = Array.from({ length: 500 }, (_, nth) => ({ record: `many-${nth}`, values: [value('name', `One of many ${nth}`), value('price', String(nth))] }))
      expect((await done('add-records', { index: 'products', records })).records).toHaveLength(500)
      expect([there().records, sent('POST', /\/batch/).length]).toEqual([506, 1])
    }, 30_000)
    test('says when searches do not show it yet, and does not wait without an end', async () => {
      await does('works_for', { ms: 60_000 })
      expect(await done('add-records', SOFA)).toMatchObject({ isVisible: false })
      expect(await found({ words: 'sofa' })).toEqual([])
      world.later(60_000)
      expect(await found({ words: 'sofa' })).toEqual(['sofa-1'])
    }, 30_000)
    test('a key that may not ask whether it is ready asks once, and nobody says that searches show it', async () => {
      let asked = 0
      world.onTheWay(async ([, { pathname }], send) => {
        if (!/\/task\//.test(pathname)) return send()
        asked++
        return Response.json({ message: 'Method not allowed with this API key', status: 403 }, { status: 403 })
      })
      expect([(await done('add-records', SOFA)).isVisible, asked]).toEqual([false, 1])
    })
    test('half an answer about what is there already is no "nothing is there": nothing is written over', async () => {
      world.instead(/\/indexes\/\*\/objects$/, () => ({ results: [] }))
      await notDone('add-records', add('chair-17', value('name', 'Another')), /./, 'bad_answer')
    })
    test('a new index whose first record never arrived is not there for whoever looks, and the same goes out once more', async () => {
      const wants = call('add-records', { index: 'drafts', isNewIndex: true, records: [{ record: 'one', values: [value('name', 'One')] }] })
      world.onTheWay(([, { pathname }], send) => (/\/batch$/.test(pathname) ? Promise.reject(new TypeError('The line broke.')) : send()))
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.onTheWay((_, send) => send())
      expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      expect([(await world.connector.write(wants)).kind, rowOf('one', 'drafts')]).toMatchObject(['done', { name: 'One' }])
    })
    test('half an answer to a change is no good end, and whoever looks finds the change', async () => {
      const wants = call('add-records', SOFA)
      world.instead(/\/batch$/, () => ({}))
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known', code: 'bad_answer' })
      expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'found', output: { records: ['sofa-1'] } })
    })
  })

  describe('changing', () => {
    const PRICE = change('chair-17', value('price', '139.50'), value('colours', '["oak"]'))
    test('a number with more digits than one can hold is refused, and never another one is written', async () => {
      for (const one of [value('price', '1234567890123456789'), value('price', '1234567890123456.78'), value('colours', '[1234567890123456789]')]) {
        await notDone('change-records', change('chair-17', one), /digits than a number can hold/)
      }
      expect(rowOf('chair-17')).toMatchObject({ price: 149, colours: ['oak', 'black'] })
    })
    test('only what is named, and what stood there comes back so that it can be written again', async () => {
      const [before, outcome] = [structuredClone(rowOf('chair-17')), await done('change-records', PRICE)]
      expect(outcome).toEqual({ index: 'products', records: ['chair-17'], before: [{ record: 'chair-17', values: [{ field: 'price', value: '149', as: 'number' }, { field: 'colours', value: '["oak","black"]', as: 'json' }] }], isVisible: true })
      expect(rowOf('chair-17')).toEqual({ ...before, price: 139.5, colours: ['oak'] })
      await done('change-records', { index: 'products', records: outcome.before })
      expect(rowOf('chair-17')).toEqual(before)
    })
    test('a person sees before and now of each value that becomes another one, and no other', async () => {
      const picture = await shown('change-records', change('chair-17', value('price', '139.50'), value('brand', 'Fabrikam'), value('note', 'New')))
      expect(picture).toEqual({ parts: [{ to: 'Chair with arms (chair-17)', title: 'price', before: '149', text: '139.5' }, { to: 'Chair with arms (chair-17)', title: 'note', before: '', text: 'New' }], records: 1, facts: [{ kind: 'belongs_to', value: 'products' }] })
      expect(await tried('change-records', change('chair-17', value('brand', 'Fabrikam')))).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('All of this stands there already.') })
    })
    test('five hundred records at once, each with what stood there', async () => {
      const records = Array.from({ length: 500 }, (_, nth) => ({ record: `many-${nth}`, values: [value('name', `One of many ${nth}`), value('text', 'x'.repeat(100))] }))
      await done('add-records', { index: 'products', records })
      const outcome = await done('change-records', { index: 'products', records: records.map(({ record }) => ({ record, values: [value('text', 'short')] })) })
      expect([outcome.before.length, outcome.before[499]]).toEqual([500, { record: 'many-499', values: [{ field: 'text', value: 'x'.repeat(100), as: 'text' }] }])
      expect(rowOf('many-499')).toMatchObject({ name: 'One of many 499', text: 'short' })
    }, 30_000)
    test('makes no record that is not there, and takes no part of a value for the whole', async () => {
      await notDone('change-records', change('chair-99', value('price', '1')), /"chair-99" is not in the index "products"/)
      await notDone('change-records', { ...change('chair-17', value('price', '1')), index: 'productz' }, /^Algolia has no index "productz"\. "list-indexes" shows those that there are\.$/)
      await notDone('change-records', change('chair-17', value('maker.country', 'DE')), /"maker" is one value with parts.*"as: json"/)
      await done('change-records', change('chair-17', value('maker', '{"name":"Woodworks North","country":"DE"}')))
      expect(rowOf('chair-17').maker).toEqual({ name: 'Woodworks North', country: 'DE' })
      await done('change-records', change('chair-17', value('description', '', 'empty')))
      expect(rowOf('chair-17').description).toBeNull()
    })
    test('a value that stands there already is neither written again nor kept as one that was changed', async () => {
      let went: any = null
      world.onTheWay(([, { pathname }, { body }], send) => {
        if (/\/batch$/.test(pathname)) went = JSON.parse(String(body))
        return send()
      })
      const { before } = await done('change-records', change('chair-17', value('price', '139.50'), value('brand', 'Fabrikam')))
      expect(went.requests).toEqual([{ action: 'partialUpdateObjectNoCreate', body: { price: 139.5, objectID: 'chair-17' } }])
      expect(before).toEqual([{ record: 'chair-17', values: [{ field: 'price', value: '149', as: 'number' }] }])
    })
    test('a change that arrives late, before the second try, is seen and not written again', async () => {
      const wants = call('change-records', PRICE)
      let late: () => Promise<unknown> = async () => null
      let written = 0
      const between = (isLost: boolean) => world.onTheWay(([, { pathname }], send) => {
        if (!/\/batch$/.test(pathname)) return send()
        written++
        late = send
        return isLost ? Promise.reject(new TypeError('The line broke.')) : send()
      })
      between(true)
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      await late()
      between(false)
      written = 0
      const outcome: any = await world.connector.write(wants)
      expect([outcome.kind, outcome.output.before[0].values[0], written, rowOf('chair-17').price]).toEqual(['done', { field: 'price', value: '149', as: 'number' }, 0, 139.5])
    })
    test('whoever was faster stays: a second try writes nothing over what somebody has changed since', async () => {
      const wants = call('change-records', PRICE)
      world.apps.fault({ fault: 'error_500', service: 'algolia', path: '/batch', times: 100 })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.apps.clearFaults()
      await does('put', { record: 'chair-17', values: { price: 120 } })
      expect(await world.connector.findWrite!(wants)).not.toMatchObject({ kind: 'found' })
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'refused', code: 'version_changed' })
      expect(rowOf('chair-17').price).toBe(120)
    })
    test('names with every sign, right to left and markup go over as they are', async () => {
      const odd = `${'ä'.repeat(100)} 💡 <b>שלום</b> "quoted"\n${'z'.repeat(80)}`
      await done('change-records', change('chair-17', value('name', odd)))
      expect(rowOf('chair-17').name).toBe(odd)
      expect((await shown('change-records', change('chair-17', value('price', '1')))).parts[0].to).toStartWith('ä')
    })
  })

  describe('deleting', () => {
    const TWO = { index: 'products', records: ['chair-17', 'table-9', 'chair-17'] }
    test('shows what stands in them, keeps it, and adding them again brings back what was there', async () => {
      const before = structuredClone(rowOf('chair-17'))
      expect(await shown('delete-records', TWO)).toMatchObject({ parts: [{ title: 'Chair with arms (chair-17)', text: expect.stringContaining('price: 149\n') }], records: 1, leftOut: [{ name: 'table-9', why: 'not_there' }] })
      expect((await shown('delete-records', TWO)).parts[0].text).not.toContain('objectID')
      const gone = await done('delete-records', TWO)
      expect(gone).toMatchObject({ records: [{ record: 'chair-17' }], notThere: ['table-9'], isVisible: true })
      expect([await found({ words: 'arms' }), there().records]).toEqual([['chair-18'], 5])
      await done('add-records', { index: 'products', records: gone.records })
      // what the settings hide from the key cannot be brought back
      const { purchasePrice: _, ...known } = before
      expect(rowOf('chair-17')).toEqual(known)
    })
    test('of nothing that is there is no order, and too much at once is not either', async () => {
      await notDone('delete-records', { index: 'products', records: ['nothing'] }, /None of these records is in the index/)
      for (let nth = 0; nth < 12; nth++) await does('put', { record: `big-${nth}`, values: { text: 'x'.repeat(95_000) } })
      await notDone('delete-records', { index: 'products', records: Array.from({ length: 12 }, (_, nth) => `big-${nth}`) }, /too large to be deleted in one go/)
    })
  })

  describe('when no answer comes', () => {
    const CASES: ReadonlyArray<readonly [string, JsonObject, (row: any) => unknown]> = [
      ['add-records', add('sofa-1', value('name', 'Sofa')), () => rowOf('sofa-1')?.name === 'Sofa'],
      ['change-records', change('chair-17', value('price', '1')), () => rowOf('chair-17').price === 1],
      ['delete-records', { index: 'products', records: ['chair-17'] }, () => rowOf('chair-17') === undefined],
    ]
    for (const [action, input, isDone] of CASES) {
      test(`${action} is there once, whether the answer was lost or the call never arrived`, async () => {
        for (const fault of ['lost_answer', 'error_500'] as const) {
          world.apps.reset()
          await does('works_for', { ms: 0 })
          world.apps.fault({ fault, service: 'algolia', path: '/batch', times: 1 })
          const { outcome } = await untilDone(call(action, input))
          expect([isDone(null), outcome.output.index, there().records]).toEqual([true, 'products', action === 'add-records' ? 7 : action === 'delete-records' ? 5 : 6])
        }
      })
    }
    test('one call too many waits as long as Algolia says and goes on, and too many end with words for it', async () => {
      world.apps.fault({ fault: 'limit_429', service: 'algolia', path: '/batch', times: 1, retry_after: 1 })
      const start = performance.now()
      await done('change-records', change('chair-17', value('price', '1')))
      expect(performance.now() - start).toBeGreaterThan(990)
      world.apps.fault({ fault: 'limit_429', service: 'algolia', path: '/batch', times: 100, retry_after: 40 })
      expect(await write('change-records', change('chair-17', value('price', '2')))).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
      expect(rowOf('chair-17').price).toBe(1)
    }, 30_000)
  })
})
