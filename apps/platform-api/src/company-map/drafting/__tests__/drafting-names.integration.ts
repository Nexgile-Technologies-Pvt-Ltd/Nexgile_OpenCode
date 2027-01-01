/**
 * DRF-1, DRF-2 (#2446, #2447): what a table and a thing are called when a person had to say first which one of two tables counts. With a model that says what the test says, and a world of its own, because
 * the program keeps what an entry says by its id and its revision.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { type DraftWorld, draftWorld, MODEL, steps } from './draft-world.ts'
import { askedFor } from './papers-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld() }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

test('a table that waited for a person gets its words after the answer, and the thing keeps the name that was given to it, also when it came into the map before its second table', async () => {
  const { admin } = w.crmShop
  // an account with a new number names it: that is found with the numbers, and it makes the thing while its table in the ERP still waits
  await admin.query('alter table sales.accounts add column now_id text references sales.accounts(id)')
  await admin.query("comment on column sales.accounts.now_id is 'The number that this company has now'; update sales.accounts set now_id = (select min(id) from sales.accounts) where id in (select id from sales.accounts order by id desc limit 9)")
  // its columns are read again
  expect((await w.app.call(w.P.admin, 'POST', w.x.at(`${w.crm.id}/check`))).status).toBe(202)
  await w.x.work()
  const ofAgent = (agent: ReturnType<typeof steps>) => { let n = 0; return (got: GotByModel): ModelSays => {
    const what = askedFor(got)
    return what === 'rows' ? { text: JSON.stringify({ moved: [{ table: 'account', column: 'now_id', sentences: [] }], first: [] }) } : what === 'numbers' ? { text: JSON.stringify({ rates: null, numbers: [] }) } : agent(got, ++n)
  } }
  const write = ['write_things', { things: [{ thing: 'crm sales.accounts', title: 'Customer' }] }] as const
  w.model.says = ofAgent(steps([[...write]], (got) => { expect(got.talk.at(-1)).toContain('one of its tables waits for a person. Your words are kept'); return [['write_tables', { source: 'crm', tables: [{ table: 'sales.accounts', title: 'Company account', meaning: 'A company that buys from us.' }] }]] }))
  const run = await w.start({ model: MODEL })
  expect(await w.work(run.id)).toBe('asking')
  const thing = async () => (await w.entries()).find(({ key }) => key.startsWith('thing/cust'))?.content as { title: string; in: object } | undefined
  expect(await thing()).toMatchObject({ title: 'Customer', in: { crm: { object: 'account', moved_to: 'now_id' } } })

  let isTold = false
  w.model.says = ofAgent(steps(
    (got) => { expect(got.talk.at(-1)).toContain('Write it now with write_tables'); return [[...write]] },
    (got) => { isTold = got.talk.at(-1)!.includes('nobody has said yet what erp sales.KNA1 holds'); return [['write_tables', { source: 'erp', tables: [{ table: 'sales.KNA1', title: 'Customer in the ERP', meaning: 'A company with its address for invoices.' }] }]] },
  ))
  await w.answer(run.id, (await w.get(run.id)).questions[0]!.id, '1')
  expect(await w.work(run.id)).toBe('done')
  expect(isTold).toBe(true)
  expect(await thing()).toMatchObject({ title: 'Customer', in: { crm: { object: 'account', moved_to: 'now_id' }, erp: { object: 'kna1' } } })
  expect((await w.entries()).find(({ key }) => key === 'object/kna1')?.content).toMatchObject({ title: 'Customer in the ERP', description: 'A company with its address for invoices.' })
  expect((await w.get(run.id)).groups[0]).toMatchObject({ kind: 'thing', title: 'Customer' })
}, 110_000)
