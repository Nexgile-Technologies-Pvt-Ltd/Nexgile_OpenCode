/** A model that the company has in another program comes into the company map (DRF-4): where its tables are, what it would change, taking it in, and trying its numbers in the shop itself. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyModelCompared } from '@nexgile/platform-client'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { DBT, files, modelsWorld, type ModelsWorld } from './models-world.ts'

let w: ModelsWorld
let erp: Awaited<ReturnType<ModelsWorld['connect']>>
beforeAll(async () => {
  w = await modelsWorld()
  erp = await w.connect('erp')
}, 120_000)
afterAll(() => w?.close(), 60_000)
beforeEach(() => w.empty())

const TURNOVER = { title: 'Turnover', description: 'What we bill, without the small ones.', object: 'order', formula: 'sum(total)', where: 'total > 10', unit: 'EUR' }
/** A newer file, in which two numbers are worked out in another way. */
const AVERAGE = DBT.replace('agg: sum, expr: total', 'agg: average, expr: total')

describe('where the tables are', () => {
  test('a table is found by its name, whatever its letters, in the sources of this person alone', async () => {
    const { found, sources, isCut } = await w.tablesFor([{ name: 'ORDERS' }, { schema: 'Sales', name: 'Customers' }, { name: 'nobody_has_it' }])
    expect([found.map(({ source, table }) => `${source.key} ${table.schema}.${table.name}`).sort(), sources, isCut]).toEqual([['erp sales.customers', 'erp sales.orders'], 1, false])
    const orders = found.find(({ table }) => table.name === 'orders')!.table
    expect(orders).toMatchObject({ primaryKey: ['id'], kind: 'table', about: 'One row for each order. Paid ones have a date.' })
    expect(orders.columns.slice(0, 3)).toEqual([expect.objectContaining({ name: 'id', type: 'integer', shown: 'all' }), expect.objectContaining({ name: 'customer_id' }), expect.objectContaining({ name: 'total', about: 'In euros, with tax.' })])
    // what may not be seen is not there, as what nobody has
    expect((await w.tablesFor([{ schema: 'hr', name: 'people' }])).found).toEqual([])
  })

  test('a source that somebody may not ask is as one that nobody has', async () => {
    const secret = await w.connect('secret books')
    await w.change(secret.id, { audience: { of: 'people', people: [w.P.admin.userId] } })
    expect((await w.tablesFor([{ name: 'orders' }])).found.map(({ source }) => source.key)).toEqual(['erp'])
    expect((await w.tablesFor([{ name: 'orders' }])).sources).toBe(1)
    expect((await w.tablesFor([{ name: 'orders' }], w.P.admin)).found.map(({ source }) => source.key).sort()).toEqual(['erp', 'secret-books'])
    // and then the model that an admin took in from both is not in the list of somebody who may ask only one
    const both = await w.look(files(DBT), { who: w.P.admin, which: new Map([['orders', { source: 'secret-books', schema: 'sales', name: 'orders' }], ['customers', { source: 'erp', schema: 'sales', name: 'customers' }]]) })
    await w.take(both, {}, w.P.admin)
    expect((await w.models(w.P.admin)).map(({ name }) => name)).toEqual(['Shop model'])
    expect(await w.models()).toEqual([])
    // nobody learns from what comes in either: for the editor these entries would be new
    const mine = await w.look(files(DBT))
    expect(mine.compared.entries.filter(({ becomes }) => becomes !== 'added').map(({ kind, id }) => `${kind}/${id}`)).toEqual(['number/customers'])
    await w.call(w.P.admin, 'DELETE', w.x.at(secret.id), undefined, 200).catch(() => w.call(w.P.admin, 'DELETE', w.x.at(secret.id), undefined, 204))
    await takeInWhatIsNew(sourcesEnv(w.w.deps))
  })
})

describe('taking it in', () => {
  test('everything is a draft, and names the model and the source that it is from', async () => {
    const { compared, taken, drafts } = await w.bring(DBT)
    expect(compared.entries.map(({ kind, id, becomes, ours }) => [kind, id, becomes, ours])).toEqual([
      ['object', 'order', 'added', null], ['object', 'customer', 'added', null], ['link', 'order-customer', 'added', null], ['number', 'turnover', 'added', null], ['number', 'number-of-orders', 'added', null], ['number', 'average-order', 'added', null], ['number', 'customers', 'added', null],
    ])
    expect(drafts.left.map(({ name }) => name)).toEqual(['Customers in Berlin'])
    expect(taken).toMatchObject({ drafted: { added: 7, updated: 0, proposed: 0, notReadable: 0, noSuchSource: 0 }, numbers: [{ id: 'turnover', title: 'Turnover' }, { id: 'number-of-orders', title: 'Number of orders' }, { id: 'average-order', title: 'Average order' }, { id: 'customers', title: 'Customers' }], undecided: 0 })
    for (const key of await w.keys()) expect([key, (await w.entry(key)).state]).toEqual([key, 'draft'])
    expect(await w.entry('number/turnover')).toMatchObject({ content: { title: 'Turnover', object: 'order', formula: 'sum(total)' }, origins: [{ kind: 'code', ref: 'Shop model', place: 'metrics.turnover' }] })
    expect(await w.entry('object/order')).toMatchObject({ content: { table: 'sales.orders', questions: { connection: 'erp' } }, origins: [{ kind: 'database', ref: 'erp' }, { kind: 'code', ref: 'Shop model' }] })
    expect(await w.models()).toEqual([{ name: 'Shop model', format: 'dbt', from: { kind: 'files' }, takenAt: expect.any(String), takenBy: { id: w.P.editor.userId, name: expect.any(String) }, numbers: { taken: 4, left: 1 } }])
  })

  test('a file that says it is approved is a draft, and the one who brought it in does not approve it', async () => {
    const brought = await w.look(files(DBT), { who: w.P.admin })
    for (const find of brought.drafts.finds) Object.assign(find.content, { state: 'approved', approved: { by: 'person:somebody', at: '2027-01-01', digest: `sha256:${'0'.repeat(64)}` } })
    await w.take(brought, {}, w.P.admin)
    const turnover = await w.entry('number/turnover')
    expect([turnover.state, turnover.blocks, JSON.stringify(turnover)]).toEqual(['draft', ['you_wrote'], expect.not.stringContaining('person:somebody')])
    expect((await w.app.call(w.P.admin, 'POST', w.at('/entries/number/turnover'), { decision: 'approve', seen: turnover.digest, revision: turnover.revision })).status).toBe(409)
  })

  test('a name with a sign that turns its letters round is left out and counted, and the others come in', async () => {
    const brought = await w.look(files(DBT))
    brought.drafts.finds.find(({ content }) => content.title === 'Customers')!.content.title = 'Night \u202Eload'
    const again = CompanyModelCompared.parse(await w.ok(w.post('/compare', { name: 'Shop model', format: 'dbt', entries: brought.drafts.finds })))
    expect(again.entries.map(({ at }) => at)).not.toContain(brought.drafts.finds.findIndex(({ content }) => String(content.title).startsWith('Night')))
    expect(again.entries).toHaveLength(6)
    const taken = await w.take({ ...brought, compared: again })
    expect([taken.drafted.added, taken.drafted.notReadable, taken.numbers.some(({ id }) => id === 'customers')]).toEqual([6, 1, false])
    expect((await w.keys('&kind=number'))).toHaveLength(3)
  })

  test('the same file again changes nothing, and a newer one only what is new in it', async () => {
    await w.bring(DBT)
    const before = await Promise.all((await w.keys()).map(async (key) => [key, (await w.entry(key)).revision]))
    const again = await w.bring(DBT)
    expect(again.compared.entries.map(({ becomes }) => becomes)).toEqual(Array(5).fill('unchanged'))
    // the two objects say the words of the model already, so there is nothing to send about them
    expect(again.taken.drafted).toMatchObject({ added: 0, updated: 0, proposed: 0, unchanged: 5 })
    expect(await Promise.all((await w.keys()).map(async (key) => [key, (await w.entry(key)).revision]))).toEqual(before)

    const newer = await w.bring(`${AVERAGE.replace('label: Customers,', 'label: Buyers,')}  - { name: biggest, label: Biggest order, type: simple, type_params: { measure: top } }\n`)
    // the new metric names a measure that the file does not have, so it is in the list of what stays out
    expect(newer.drafts.left.map(({ name, why }) => [name, why.code])).toContainEqual(['Biggest order', 'not_in_file'])
    const changed = newer.compared.entries.filter(({ becomes }) => becomes !== 'unchanged')
    expect(changed.map(({ kind, id, becomes, changes }) => [kind, id, becomes, changes.map(({ path }) => path.join('.'))])).toEqual([['number', 'turnover', 'updated', ['formula']], ['number', 'average-order', 'updated', ['formula']], ['number', 'customers', 'updated', ['title', 'also']]])
    expect((await w.entry('number/customers')).content.title).toBe('Buyers')
    expect((await w.entry('number/turnover')).content.formula).toBe('average(total)')
    expect(await w.keys()).toHaveLength(7)
  })

  test('what people approved stays: the newer number waits beside it, and take theirs makes it a draft that somebody approves', async () => {
    await w.bring(DBT)
    for (const key of ['object/order', 'number/turnover']) await w.approve(key)
    const newer = AVERAGE
    const { compared, taken } = await w.bring(newer)
    const one = compared.entries.find(({ id }) => id === 'turnover')!
    expect(one).toMatchObject({ becomes: 'proposed', ours: { id: 'turnover', state: 'approved', isSame: true, says: 'other' }, choice: null })
    expect([taken.drafted.proposed, taken.undecided, taken.numbers.some(({ id }) => id === 'turnover')]).toEqual([1, 0, false])
    const waits = await w.entry('number/turnover')
    expect([waits.state, waits.content.formula, waits.proposals.map(({ changes }) => changes.find(({ path }) => path[0] === 'formula')?.after)]).toEqual(['approved', 'sum(total)', ['average(total)']])

    const chosen = await w.bring(newer, { choices: { Turnover: 'theirs' } })
    expect(chosen.taken.numbers.map(({ id }) => id)).toContain('turnover')
    const mine = await w.entry('number/turnover')
    expect([mine.state, mine.content.formula, mine.proposals]).toEqual(['draft', 'average(total)', []])
    // what counts is the approved one until then, for everybody who only reads
    const counts = (await w.x.w.t.admin`select content ->> 'formula' as formula from company_map_texts where org_id = ${w.A} and entry_id = 'turnover' and to_version is null`) as unknown as { formula: string }[]
    expect(counts.map(({ formula }) => formula)).toEqual(['sum(total)'])
  })

  test('an object that came in before its table was connected is the same one afterwards', async () => {
    const text = DBT.replaceAll("ref('orders')", "ref('big')").replaceAll('expr: total', 'expr: n').replaceAll('expr: customer_id', 'expr: n').replaceAll('expr: id', 'expr: n').replaceAll('paid_at', 'seen_at')
    // nobody has this table yet
    await w.change(erp.id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
    const first = await w.bring(text.replace("ref('customers')", "ref('customers_of_ours')"))
    expect(first.drafts.unmatched.map(({ lies, fits }) => [lies, fits])).toEqual([['big', []], ['customers_of_ours', []]])
    const key = (await w.keys('&kind=object')).find((one) => one.includes('order') || one.includes('big'))!
    expect((await w.entry(key)).origins).toMatchObject([{ kind: 'code', ref: 'Shop model' }])

    await w.change(erp.id, { seen: { schemas: ['sales'], tables: [] } })
    const then = await w.bring(text.replace("ref('customers')", "ref('customers_of_ours')"))
    expect(then.taken.drafted.added).toBe(0)
    expect((await w.entry(key)).content).toMatchObject({ table: 'sales.big', questions: { connection: 'erp' } })
    // and when it goes away again the entry keeps what it says
    await w.change(erp.id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
    const gone = await w.bring(text.replace("ref('customers')", "ref('customers_of_ours')"))
    expect(gone.taken.drafted).toMatchObject({ added: 0, proposed: 0 })
    expect((await w.entry(key)).content).toMatchObject({ table: 'sales.big' })
    await w.change(erp.id, { seen: { schemas: ['sales'], tables: [] } })
  })
})

describe('a number that the map has already', () => {
  const ours = async () => {
    await w.bring(DBT.replace('name: turnover, label: Turnover', 'name: billed, label: Billed'), { name: 'Another model' })
    return w.write('number/turnover', TURNOVER)
  }

  test('it is shown beside the new one, and stays out until somebody chose', async () => {
    const mine = await ours()
    const { drafts, compared, taken } = await w.bring(DBT)
    const one = compared.entries.find(({ ours }) => ours !== null)!
    expect(one).toMatchObject({ kind: 'number', becomes: 'added', ours: { id: 'turnover', title: 'Turnover', digest: mine.digest, isSame: false, says: 'other', content: { formula: 'sum(total)', where: 'total > 10' } }, choice: null })
    expect([taken.undecided, taken.numbers]).toEqual([1, []])
    expect((await w.entry('number/turnover')).digest).toBe(mine.digest)
    // the link came in with the other model. It is in the map already, and nothing of this model is missing in the answer
    expect(compared.entries.filter(({ kind }) => kind === 'link').map(({ becomes, changes }) => [becomes, changes])).toEqual([['unchanged', []]])
    expect(compared.entries.length).toBe(drafts.finds.length)
    // the others say the same as those of the other model, so they are in the map already
    expect((await w.keys('&kind=number'))).toEqual(['number/average-order', 'number/billed', 'number/customers', 'number/number-of-orders', 'number/turnover'])
    expect((await w.models()).find(({ name }) => name === 'Shop model')!.numbers).toEqual({ taken: 3, left: 2 })
  })

  test('keep ours: it is not asked about again, until the model says something else there', async () => {
    const mine = await ours()
    const first = await w.bring(DBT, { choices: { Turnover: 'ours' } })
    expect(first.taken.undecided).toBe(0)
    expect((await w.entry('number/turnover')).digest).toBe(mine.digest)
    const again = await w.bring(DBT)
    expect([again.compared.entries.find(({ ours }) => ours !== null)!.choice, again.taken.undecided]).toEqual(['ours', 0])
    const other = await w.bring(AVERAGE)
    // and the average of an order, which the other model works out as before
    expect([other.compared.entries.filter(({ ours }) => ours?.says === 'other').map(({ ours, choice }) => [ours!.id, choice]), other.taken.undecided]).toEqual([[['turnover', null], ['average-order', null]], 2])
  })

  test('take theirs: ours says what the model says, as a draft', async () => {
    await ours()
    const { taken } = await w.bring(DBT, { choices: { Turnover: 'theirs' } })
    expect([taken.undecided, taken.numbers]).toEqual([0, [{ id: 'turnover', title: 'Turnover' }]])
    const now = await w.entry('number/turnover')
    expect([now.state, now.content.formula, now.content.where ?? null, now.content.description]).toEqual(['draft', 'sum(total)', null, 'All orders.'])
    // from then on it is the number of this model
    const again = await w.bring(DBT)
    expect(again.compared.entries.find(({ id }) => id === 'turnover')).toMatchObject({ becomes: 'unchanged', ours: null })
  })

  test('two numbers: the new one has the name of the model in its own, also when a newer file comes', async () => {
    const mine = await ours()
    const { taken } = await w.bring(DBT, { choices: { Turnover: 'both' } })
    const both = (await w.keys('&kind=number')).filter((key) => key.includes('turnover'))
    expect(both).toHaveLength(2)
    expect((await w.entry('number/turnover')).digest).toBe(mine.digest)
    const beside = await w.entry(both.find((key) => key !== 'number/turnover')!)
    expect([beside.content.title, beside.state]).toEqual(['Turnover (Shop model)', 'draft'])
    expect(taken.numbers).toContainEqual({ id: beside.content.id as string, title: 'Turnover (Shop model)' })
    const again = await w.bring(AVERAGE)
    expect([again.compared.entries.find(({ id }) => id === beside.content.id)!.becomes, (await w.entry(`number/${beside.content.id}`)).content]).toMatchObject(['updated', { title: 'Turnover (Shop model)', formula: 'average(total)' }])
    expect((await w.keys('&kind=number')).filter((key) => key.includes('turnover'))).toHaveLength(2)
  })

  test('ours was changed after somebody compared it: nothing comes in, and it says which', async () => {
    const mine = await ours()
    const brought = await w.look(files(DBT))
    await w.ok(w.app.call(w.P.editor, 'POST', w.at('/entries/number/turnover'), { decision: 'change', revision: mine.revision, content: { ...mine.content, formula: 'max(total)' } }))
    const answer = await w.post('/take', w.sent(brought, { choices: { Turnover: 'theirs' } }))
    expect([answer.status, answer.body.error.details]).toEqual([409, { reason: 'changed', changed: [brought.compared.entries.find(({ ours }) => ours?.id === 'turnover')!.at] }])
    expect((await w.models()).map(({ name }) => name)).toEqual(['Another model'])
    expect((await w.entry('number/turnover')).content.formula).toBe('max(total)')
  })

  test('two numbers of the model cannot both take the place of one, and one that came from here is no second one', async () => {
    await ours()
    const twice = DBT + '  - { name: turnover_again, label: Turnover, type: simple, type_params: { measure: order_count } }\n'
    const brought = await w.look(files(twice))
    const same = brought.compared.entries.filter(({ ours }) => ours?.id === 'turnover')
    expect(same).toHaveLength(2)
    const answer = await w.post('/take', { ...w.sent(brought), choices: same.map(({ at, ours }) => ({ at, choice: 'theirs', seen: ours!.digest })) })
    expect([answer.status, answer.text]).toEqual([400, expect.stringContaining('cannot both take the place')])
    expect((await w.models()).map(({ name }) => name)).toEqual(['Another model'])
  })
})
