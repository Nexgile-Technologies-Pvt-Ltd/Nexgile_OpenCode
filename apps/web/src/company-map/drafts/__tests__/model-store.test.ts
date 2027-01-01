/** The three steps without a browser (DRF-4): what is read, what is asked of the service and when, and that nothing late or half done is shown. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import type { CompanyModel } from '@nexgile/platform-client'
import { becomes, cleanName, ModelStore, nameFor, nameProblem, pairsOf, type KeptChoices } from '../model-store'
import { CUSTOMERS, digest, fileOf, ModelsService, ofLumina, OLD_ORDERS, ORDERS, ours, Refused, SHOP, storeOf } from './models-service'

let service: ModelsService
let store: ModelStore
beforeEach(() => { service = new ModelsService(); store = storeOf(service) })
const now = () => store.getSnapshot()
const shop = () => store.readFiles([fileOf('shop.yml', SHOP)])
const logistics = () => store.readFiles([ofLumina('dbt/models/logistics.yml', 'logistics.yml')])
const toCompare = async () => { await shop(); await store.look() }
const pairOf = (title: string) => pairsOf(now()).find((pair) => pair.ours.title === title)!
const MINE = { object: 'order', formula: 'sum(total)', where: 'total > 10' }

describe('the files', () => {
  test('of a model are read here, and only the names of its tables are asked for', async () => {
    await shop()
    expect(now()).toMatchObject({ step: 1, reading: null, notRead: null, name: 'shop', taken: { from: { kind: 'files' }, others: 0, unread: [], read: { format: 'dbt', files: 1, tables: 2, numbers: 5 } } })
    expect(service.asked).toEqual([])
    await store.look()
    expect(service.of('companyMapModels.tables')[0]!.body).toEqual({ tables: [{ name: 'orders' }, { name: 'customers' }] })
  })

  test('a folder is called as the folder, and what holds no model is counted and never opened', async () => {
    let opened = 0
    const film = { path: 'shop/film.mp4', size: 9e9, arrayBuffer: async () => { opened++; return new ArrayBuffer(0) } }
    await store.readFiles([fileOf('shop/models/orders.yml', SHOP), film, fileOf('shop/readme.yml', 'hello: you\n')], 2)
    expect([now().name, now().taken?.others, opened]).toEqual(['shop', 3, 0])
  })

  test('a model is known by its content', async () => {
    const files = { dbt: [ofLumina('dbt/models/logistics.yml')], power_bi: [ofLumina('power-bi/model.bim')] }
    for (const [format, chosen] of Object.entries(files)) {
      store.startAgain()
      await store.readFiles(chosen)
      expect([format, now().notRead, now().taken?.read.format]).toEqual([format, null, format])
    }
  })

  test('what cannot be read says why and in which file, and nothing of the one before stays', async () => {
    await toCompare()
    const wrong: [string, Parameters<ModelStore['readFiles']>[0], unknown][] = [
      ['empty', [fileOf('a.yml', '')], 'a.yml'], ['not_a_model', [fileOf('a.yml', 'name: shop\n')], 'a.yml'], ['not_readable', [fileOf('a.yml', 'semantic_models: [\n')], 'a.yml'],
      ['nothing', [fileOf('a/b.mp4', 'x'), fileOf('a/c.png', 'x')], null], ['leaves', [fileOf('a.zip', zipSync({ '../../etc/shop.yml': strToU8(SHOP) }))], '../../etc/shop.yml'], ['damaged', [fileOf('a.zip', zipSync({ 'shop.yml': strToU8(SHOP) }).slice(0, 80))], null],
      ['power_bi_report', [fileOf('shop.pbix', zipSync({ DataModel: strToU8('x') }))], 'shop.pbix'], ['too_large', [{ path: 'a.zip', size: 9e9, arrayBuffer: () => { throw new Error('never read') } }], 'a.zip'],
      ['too_many_files', Array.from({ length: 3_001 }, (_, at) => fileOf(`a/${at}.yml`, 'x')), null],
    ]
    for (const [code, files, file] of wrong) {
      await store.readFiles(files)
      expect([code, now().notRead, now().step, now().taken, now().drafts]).toEqual([code, expect.objectContaining({ by: 'files', code, file }), 1, null, null])
    }
  })

  test('files that were moved meanwhile, a browser without workers, and a folder that the service cannot give', async () => {
    await store.readFiles([{ path: 'a.yml', size: 3, arrayBuffer: () => Promise.reject(new Error('gone')) }])
    expect(now().notRead).toMatchObject({ code: 'not_readable', file: 'a.yml' })
    const without = new ModelStore({ client: service as never, orgId: 'x', ask: () => Promise.reject(new Error('no worker')) })
    await without.readFiles([fileOf('shop.yml', SHOP)])
    expect(without.getSnapshot()).toMatchObject({ reading: null, notRead: { by: 'worker' } })
    const error = new Refused(404, 'not_found')
    service.failing.set('companyMapModels.folder', error)
    await store.readFolder({ repositoryId: 'r', branch: '', path: 'models' }, 'shop/analytics')
    expect(now()).toMatchObject({ reading: null, notRead: { by: 'call', error } })
  })

  test('the page that was left while it read can go on afterwards', async () => {
    const left = new ModelStore({ client: service as never, orgId: 'x', ask: async () => null })
    await left.readFiles([fileOf('shop.yml', SHOP)])
    expect(left.getSnapshot()).toMatchObject({ reading: null, notRead: null, taken: null })
  })

  test('the files that were chosen last count, also when the ones before take longer', async () => {
    let open!: () => void
    const slow = { ...fileOf('slow.yml', SHOP), arrayBuffer: () => new Promise<ArrayBuffer>((done) => { open = () => done(new TextEncoder().encode(SHOP).buffer as ArrayBuffer) }) }
    const first = store.readFiles([slow])
    await logistics()
    open()
    await first
    expect([now().name, now().taken?.read.tables]).toEqual(['logistics', 4])
  })

  test('the name follows the files until somebody types one', async () => {
    await shop()
    await logistics()
    expect(now().name).toBe('logistics')
    store.setName('Our numbers')
    await shop()
    expect(now().name).toBe('Our numbers')
    store.startAgain()
    await shop()
    expect(now().name).toBe('shop')
  })

  test('a name is one line of at most 120 characters that one can see', () => {
    expect([nameProblem(''), nameProblem('  '), nameProblem('Shop'), nameProblem('x'.repeat(120)), nameProblem('x'.repeat(121)), nameProblem('a\nb'), nameProblem('a\u202Eb')]).toEqual(['missing', 'missing', null, null, 'wrong', 'wrong', 'wrong'])
    expect([nameFor(['shop.zip']), nameFor(['shop/models/a.yml', 'shop/b.yml']), nameFor(['a/x.yml', 'b/y.yml']), nameFor(['my.shop.yml']), cleanName(' a\u202E\tb '), cleanName('é'.repeat(200)).length]).toEqual(['shop', 'shop', 'x', 'my.shop', 'a b', 120])
  })
})

describe('what comes in', () => {
  test('new entries come, and what cannot be said is listed with a reason', async () => {
    await toCompare()
    const { step, drafts, compared } = now()
    expect([step, drafts!.counts.numbers, drafts!.left.filter(({ kind }) => kind === 'number').map(({ name, why, instead }) => [name, why.code, instead])]).toEqual([2, { there: 5, taken: 4, left: 1 }, [['Turnover so far', 'over_time', 'write']]])
    expect(compared!.entries.map((entry) => becomes(entry, undefined))).toEqual(compared!.entries.map(() => 'comes'))
    expect(service.of('companyMapModels.compare')[0]!.body).toMatchObject({ name: 'shop', format: 'dbt' })
  })

  test('a number that the map has waits for the person, and each choice says what becomes of it', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE))
    await toCompare()
    const fate = () => becomes(now().compared!.entries.find(({ title, kind }) => kind === 'number' && title === 'Turnover')!, pairOf('Turnover'))
    expect([pairsOf(now()).length, fate()]).toEqual([1, 'waits'])
    store.choose(pairOf('Turnover'), 'ours')
    expect(fate()).toBe('stays')
    store.choose(pairOf('Turnover'), 'theirs')
    expect(fate()).toBe('comes')
    store.choose(pairOf('Turnover'), 'both')
    expect(fate()).toBe('comes')
    const taken = await store.take({ owner: { to: 'role', role: 'sales' } as never, valid: { from: '2027-01-04', until: null } })
    const body = service.of('companyMapModels.take')[0]!.body as { entries: { content: { title: string } }[]; choices: { at: number; choice: string; seen: string }[] }
    expect(body).toMatchObject({ name: 'shop', format: 'dbt', from: { kind: 'files' }, left: 1, owner: { to: 'role' }, valid: { from: '2027-01-04', until: null } })
    expect(body.choices).toEqual([{ at: body.entries.findIndex(({ content }) => content.title === 'Turnover'), choice: 'both', seen: digest(JSON.stringify(MINE)) }])
    expect([taken!.undecided, now().step]).toEqual([0, 3])
  })

  test('what was said the last time is shown and counts, and one that says the same needs nobody', async () => {
    service.knows.set('number Turnover', { ...ours('Turnover', MINE), choice: 'ours' })
    service.knows.set('number Customers', ours('Customers', MINE, { says: 'same' }))
    await toCompare()
    expect(pairsOf(now()).map(({ ours: { title }, before, choice }) => [title, before, choice])).toEqual([['Turnover', 'ours', null]])
    const fate = new Map(now().compared!.entries.filter(({ kind }) => kind === 'number').map((entry) => [entry.title, becomes(entry, pairsOf(now()).find(({ at }) => at === entry.at))]))
    expect([fate.get('Turnover'), fate.get('Customers')]).toEqual(['stays', 'stays'])
  })

  test('what was chosen is there again when the page was loaded again, as long as ours is the same, and gone when it was taken in', async () => {
    let waits: KeptChoices | null = null
    const kept = { read: () => waits, write: (next: KeptChoices | null) => { waits = next } }
    const begin = async (name = 'shop') => { const next = storeOf(service, kept); await next.readFiles([fileOf('shop.yml', SHOP)]); next.setName(name); await next.look(); return next }
    const said = (one: ModelStore) => pairsOf(one.getSnapshot()).map(({ ours: { title }, choice, isChanged }) => [title, choice, isChanged])
    service.knows.set('number Turnover', ours('Turnover', MINE))
    service.knows.set('number Customers', ours('Customers', MINE))
    const first = await begin()
    store = first
    for (const pair of pairsOf(first.getSnapshot())) first.choose(pair, pair.ours.title === 'Turnover' ? 'ours' : 'both')
    expect(said(await begin())).toEqual([['Turnover', 'ours', false], ['Customers', 'both', false]])
    expect(said(await begin('another model'))).toEqual([['Turnover', null, false], ['Customers', null, false]])
    // somebody changed one of them meanwhile
    service.knows.set('number Turnover', ours('Turnover', { ...MINE, where: 'total > 99' }))
    const again = await begin()
    expect(said(again)).toEqual([['Turnover', null, true], ['Customers', 'both', false]])
    await again.take({})
    expect(waits).toBeNull()
  })

  test('one number of the map takes the place of one of the model, not of two', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE))
    service.knows.set('number Customers', ours('Turnover', MINE))
    await toCompare()
    const [first, second] = pairsOf(now())
    store.choose(first!, 'theirs')
    store.choose(second!, 'theirs')
    expect(pairsOf(now()).map(({ choice }) => choice)).toEqual([null, 'theirs'])
  })

  test('a table that several sources have is asked about, and the answer can be changed', async () => {
    service.tables = [ORDERS, OLD_ORDERS, CUSTOMERS]
    await toCompare()
    const [id, { fits }] = [...now().several][0]!
    expect(fits.map(({ source }) => source)).toEqual(['erp', 'old-erp'])
    const sourceOf = () => now().drafts!.finds.find(({ kind, content }) => kind === 'object' && /order/i.test(String(content.title)))!.content.source as { kind: string; ref: string } | { kind: string; ref: string }[]
    const database = () => [sourceOf()].flat().filter(({ kind }) => kind === 'database').map(({ ref }) => ref)
    await store.chooseTable(id, fits[1]!)
    expect([now().drafts!.unmatched.length, database(), now().several.size]).toEqual([0, ['old-erp'], 1])
    await store.chooseTable(id, fits[0]!)
    expect(database()).toEqual(['erp'])
    await store.chooseTable(id, null)
    expect([database(), now().several.size]).toEqual([[], 1])
  })

  test('an answer about a table that is not wanted any more is dropped', async () => {
    service.tables = [ORDERS, OLD_ORDERS, CUSTOMERS]
    await toCompare()
    const [id, { fits }] = [...now().several][0]!
    let open!: () => void
    service.holding.set('companyMapModels.compare', new Promise<void>((done) => { open = done }))
    const late = store.chooseTable(id, fits[1]!)
    while (service.of('companyMapModels.compare').length < 2) await Bun.sleep(1)
    service.holding.delete('companyMapModels.compare')
    await store.chooseTable(id, fits[0]!)
    open()
    await late
    expect(now().drafts!.finds.some(({ content }) => JSON.stringify(content.source ?? null).includes('old-erp'))).toBe(false)
  })

  test('a number that somebody changed here meanwhile: nothing comes in, and only this one is asked about again', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE))
    service.knows.set('number Customers', ours('Customers', MINE))
    await toCompare()
    for (const pair of pairsOf(now())) store.choose(pair, 'theirs')
    service.failing.set('companyMapModels.take', new Refused(409, 'conflict', { reason: 'changed' }))
    service.knows.set('number Turnover', ours('Turnover', { ...MINE, where: 'total > 20' }))
    await expect(store.take({})).rejects.toThrow()
    expect([now().step, now().isTaking, pairsOf(now()).map(({ ours: { title }, choice, isChanged }) => [title, choice, isChanged])]).toEqual([2, false, [['Turnover', null, true], ['Customers', 'theirs', false]]])
    store.choose(pairOf('Turnover'), 'ours')
    expect(pairOf('Turnover').isChanged).toBe(false)
  })

  test('a request whose answer was lost is sent again with the same key, and another choice with another one', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE))
    await toCompare()
    for (const choice of [null, null, 'ours'] as const) {
      if (choice) store.choose(pairOf('Turnover'), choice)
      service.failing.set('companyMapModels.take', new Refused(0, 'network_error'))
      await store.take({}).catch(() => {})
    }
    const keys = service.of('companyMapModels.take').map(({ key }) => key)
    expect([typeof keys[0], keys[0] === keys[1], keys[1] === keys[2]]).toEqual(['string', true, false])
  })

  test('twice at once takes it in once, and going back while it looks shows the files', async () => {
    await toCompare()
    await Promise.all([store.take({}), store.take({})])
    expect(service.of('companyMapModels.take').length).toBe(1)
    store.startAgain()
    await shop()
    const look = store.look()
    store.back()
    await look
    expect([now().step, now().isLooking, now().name]).toEqual([1, false, 'shop'])
  })

  test('the service that does not answer is said, and the same can be asked again', async () => {
    const error = new Refused(503, 'unavailable')
    service.failing.set('companyMapModels.tables', error)
    await toCompare()
    expect(now()).toMatchObject({ step: 1, isLooking: false, error })
    await store.look()
    expect(now()).toMatchObject({ step: 2, error: null })
  })

  test('a model that came in before is known by its name', async () => {
    service.models = [{ name: 'shop', format: 'dbt', from: { kind: 'files' }, takenAt: '2026-12-01T08:00:00.000Z', takenBy: null, numbers: { taken: 4, left: 1 } } satisfies CompanyModel]
    await store.readModels()
    await shop()
    expect(store.before()?.name).toBe('shop')
    store.setName('another')
    expect(store.before()).toBeNull()
  })
})

describe('trying the numbers', () => {
  const taken = async () => { await logistics(); await store.look(); await store.take({}) }

  test('goes a few at a time, each one once', async () => {
    await taken()
    const all = now().report!.numbers.map(({ id }) => id)
    await store.tryAll()
    expect(all.length).toBeGreaterThan(5)
    const sent = service.of('companyMapModels.try').map(({ body }) => (body as { numbers: string[] }).numbers)
    expect([sent.flat(), sent.every((some) => some.length <= 5), now().tried.size, now().isTrying]).toEqual([[...all], true, all.length, false])
    await store.tryAll()
    expect(service.of('companyMapModels.try').length).toBe(sent.length)
  })

  test('stops when somebody says so, and goes on with the rest', async () => {
    await taken()
    let open!: () => void
    service.holding.set('companyMapModels.try', new Promise<void>((done) => { open = done }))
    const trying = store.tryAll()
    store.stop()
    service.holding.delete('companyMapModels.try')
    open()
    await trying
    expect([now().tried.size, now().isTrying, now().tryError]).toEqual([0, false, null])
    await store.tryAll()
    expect(now().tried.size).toBe(now().report!.numbers.length)
  })

  test('one that could not be asked is tried again, and the others keep their answer', async () => {
    await taken()
    const [first] = now().report!.numbers.map(({ id }) => id)
    service.results.set(first!, { why: 'not_ready', value: null })
    await store.tryAll()
    service.results.clear()
    await store.tryAgain([first!])
    expect((service.of('companyMapModels.try').at(-1)!.body as { numbers: string[] }).numbers).toEqual([first!])
    expect(now().tried.get(first!)).toMatchObject({ why: null, value: '12345.5' })
  })

  test('a failure keeps what is known', async () => {
    await taken()
    const error = new Refused(503, 'unavailable')
    service.failing.set('companyMapModels.try', error)
    await store.tryAll()
    expect(now()).toMatchObject({ isTrying: false, tryError: error })
    await store.tryAll()
    expect([now().tryError, now().tried.size]).toEqual([null, now().report!.numbers.length])
  })
})
