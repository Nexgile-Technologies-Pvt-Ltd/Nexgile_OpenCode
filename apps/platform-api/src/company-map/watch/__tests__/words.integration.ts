/**
 * CMP-8: a source that writes its words in another way. "Open complaints" counts where the state is `open`; once the CRM writes `offen`, the number is 0 and looks right. Here the nights go by over
 * two real databases, with the questions, the looks and the answers of people as in the product.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type AcrossWorld, acrossWorld, COMPLAINTS } from '../../across/__tests__/across-world.ts'
import { countWords, WORDS_TITLE } from '../count-words.ts'
import { watchEnv } from '../env.ts'
import { COUNT_JOB, lookAfterRead, lookAtWhatIsDue, orderCounts } from '../jobs.ts'

const DAY = 86_400_000
const OPEN = COMPLAINTS.filter(({ state }) => state === 'open').length
const NAMES = ['number/open-complaints', 'number/others', 'number/open-of-customers', 'number/all']
let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld()
  await a.write(NAMES[0]!, { title: 'Open complaints', object: 'complaint', formula: 'count()', where: 'state == "open"' })
  await a.write(NAMES[1]!, { title: 'Not closed', object: 'complaint', formula: 'count(state != "closed") / count()' })
  await a.write(NAMES[2]!, { title: 'Open complaints of customers', thing: 'customer', formula: 'open_complaints' })
  await a.write(NAMES[3]!, { title: 'All complaints', object: 'complaint', formula: 'count()' })
  for (const name of NAMES) await a.approve(name)
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)

const env = () => watchEnv(a.deps)
const pass = async (ms: number) => {
  a.x.w.clock.now += ms
  const until = new Date(a.x.w.clock.now + 400 * DAY)
  await a.sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
}
const states = async () => Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name.slice(7), (await a.map(a.admin, 'GET', `/entries/${name}`)).state])))
const changesOf = async (who: Person = a.admin) => (await a.map(who, 'GET', '/source-changes')).items.flatMap((one: any) => one.changes.map((change: any) => ({ ...change, source: one.source, mark: one.mark })))
const short = async (who?: Person) => (await changesOf(who)).map(({ code, table, column, was, is, state, hits, answers }: any) => [code, table.name, column, was, is, state, hits.entries.map(({ id }: any) => id).toSorted(), answers])
const answer = async (is: string) => { for (const { source, mark, id } of await changesOf()) await a.map(a.admin, 'POST', `/source-changes/${source}`, { mark, answers: [{ id, is }] }) }
/** The clock of a minute: what is due is looked at, and the objects that are due are counted. */
async function minute(): Promise<string[]> {
  await lookAtWhatIsDue(env())
  // a source of which somebody is asked is read again when the time for an answer is over
  await a.x.work()
  await lookAtWhatIsDue(env())
  await orderCounts(env())
  const jobs = (await a.sql`update jobs set status = 'done', finished_at = now() where kind = ${COUNT_JOB} and status = 'queued' returning payload`) as unknown as Array<{ payload: { kind: string; id: string } }>
  const outcomes: string[] = []
  for (const { payload } of jobs) if (payload.kind === 'object') outcomes.push(`${payload.id}: ${await countWords(env(), a.x.A, payload.id, AbortSignal.timeout(30_000))}`)
  return outcomes
}
const night = async () => { await pass(DAY); return minute() }
const say = (word: string, as: string) => a.crmShop.admin.query('update sales.complaints set state = $2 where state = $1', [word, as])
const kept = async () => (await a.sql`select words, why, next_at as "nextAt" from company_map_key_counts where org_id = ${a.x.A} and kind = 'object' and entry_id = 'complaint'`)[0] as any
const CHANGED = (word: string, state: string, hits: string[], answers: string[]) => ['word', 'complaints', 'state', word, null, state, hits, answers]
const ALL_OPEN = ['open-complaints', 'open-of-customers']

/** As it was in the beginning. */
beforeEach(async () => {
  // noon of the next day, whenever this runs: no night comes in between
  await pass(2 * DAY - ((a.x.w.clock.now + DAY / 2) % DAY))
  await a.reset()
  await a.crmShop.admin.query('truncate sales.complaints')
  await a.crmShop.admin.query('insert into sales.complaints select * from jsonb_to_recordset($1::jsonb) as r(id int, account_no text, state text)', [JSON.stringify(COMPLAINTS.map(({ customer, state }, at) => ({ id: at + 1, account_no: `C-${String(customer).padStart(6, '0')}`, state })))])
  await a.sql`delete from company_map_watched`
  await a.sql`delete from company_map_looks`
  await a.sql`delete from company_map_key_counts`
  for (const { id } of [a.crm, a.erp]) { await a.x.call(a.admin, 'POST', `${a.x.at(id)}/check`, undefined, 202); await a.x.work(); await lookAfterRead(env(), a.x.A, id) }
  for (const name of NAMES) if ((await a.map(a.admin, 'GET', `/entries/${name}`)).state !== 'approved') await a.change(name, { description: `Again ${a.x.w.clock.now}` })
  expect(await minute()).toEqual(['complaint: counted'])
})

test('a new release writes other words: the next morning somebody is asked, and it says which numbers choose by the word', async () => {
  expect(await short()).toEqual([])
  const first = await kept()
  expect(first.words.found).toEqual([{ field: 'state', table: { schema: 'sales', name: 'complaints' }, column: 'state', words: ['closed', 'open'], rows: [COMPLAINTS.length - OPEN, OPEN], others: 0 }])
  await say('open', 'offen')
  expect(await night()).toEqual(['complaint: counted'])
  expect(await short()).toEqual([CHANGED('open', 'asked', ALL_OPEN, ['right'])])
  expect(await states()).toEqual({ 'open-complaints': 'approved', others: 'approved', 'open-of-customers': 'approved', all: 'approved' })
  // what the source writes now is kept nowhere
  expect(JSON.stringify([await a.sql`select * from company_map_key_counts`, await a.sql`select * from company_map_watched`, await a.sql`select * from company_map_looks`, await changesOf()])).not.toContain('offen')
  // one question for all words, in the name of who approved the object, with its title in the record
  const asked = (await a.sql`select title, user_id as "userId", statement, state from data_questions where title = ${WORDS_TITLE} order by asked_at`) as any[]
  expect(asked.map(({ userId, state }) => [userId, state])).toEqual([[a.admin.userId, 'ok'], [a.admin.userId, 'ok']])
  expect(asked[1]!.statement.match(/select/gi)).toHaveLength(1)

  // the other word goes too, which is for the other number
  await say('closed', 'geschlossen')
  await night()
  expect(await short()).toEqual([CHANGED('closed', 'asked', ['others'], ['right']), CHANGED('open', 'asked', ALL_OPEN, ['right'])])
}, 60_000)

test('nobody answers for seven days: the numbers give no answer and say why, and the word that is there again brings them back with one press', async () => {
  await say('open', 'offen')
  await night()
  for (let day = 0; day < 6; day++) await night()
  expect((await states())['open-complaints']).toBe('approved')
  await night(); await pass(3_600_000); await a.x.call(a.admin, 'POST', `${a.x.at(a.crm.id)}/check`, undefined, 202); await a.x.work(); await minute()
  expect(await states()).toEqual({ 'open-complaints': 'outdated', others: 'approved', 'open-of-customers': 'outdated', all: 'approved' })
  expect((await a.map(a.admin, 'GET', `/entries/${NAMES[0]}`)).outdated.reason).toBe('No row of the table "sales.complaints" has "open" in the column "state" any more. The source may write it in another way now.')
  expect(await short()).toEqual([CHANGED('open', 'stopped', ALL_OPEN, ['right'])])
  await say('offen', 'open')
  await night()
  expect(await short()).toEqual([CHANGED('open', 'back', ALL_OPEN, ['again'])])
  await answer('again')
  expect([await short(), (await states())['open-complaints']]).toEqual([[], 'approved'])
  await night()
  expect(await short()).toEqual([])
}, 60_000)

test('"It is right as it is" is the end of it, and so is a number that says the new word', async () => {
  await say('open', 'offen')
  await night()
  await answer('right')
  expect(await short()).toEqual([])
  for (let day = 0; day < 9; day++) await night()
  expect([await short(), (await states())['open-complaints']]).toEqual([[], 'approved'])

  await say('offen', 'open'); await night(); await say('open', 'offen'); await a.crmShop.admin.query(`update sales.complaints set state = 'neu' where id = (select min(id) from sales.complaints)`); await night()
  expect(await short()).toEqual([CHANGED('open', 'asked', ALL_OPEN, ['right'])])
  await a.change(NAMES[0]!, { where: 'state == "offen"' })
  // the map was looked at a moment ago, and whoever has answered the question sees at the next minute that it is over. The new word is counted then too, and not in the next night
  await pass(60_000)
  expect(await minute()).toEqual(['complaint: counted'])
  expect((await kept()).words.wanted).toEqual([{ field: 'state', words: ['closed', 'offen'] }])
  // the other number is made of this one, and is right with it
  expect(await short()).toEqual([])
  // without an open question a change of the map waits until it has settled
  await a.change(NAMES[0]!, { where: 'state == "open"' })
  await pass(60_000)
  expect(await minute()).toEqual([])
}, 60_000)

test('the last complaint is closed: nothing is said, and the day after either', async () => {
  await say('open', 'closed')
  await night(); await night()
  expect(await short()).toEqual([])
  await a.crmShop.admin.query('truncate sales.complaints')
  await night()
  expect(await short()).toEqual([])
}, 60_000)

test('it is asked in the name of whoever is responsible and gets every row, and who may not ask the source hears of nothing', async () => {
  const before = (await a.sql`select content, owner, about from company_map_texts where org_id = ${a.x.A} and entry_id = 'complaint'`)[0] as any
  // the admin who approved it looks after the databases, so they may always. An editor is responsible now, and nobody has approved
  await a.sql`update company_map_texts set owner = ${`person:${a.editor.userId}`}, content = jsonb_set(content::jsonb, '{owner}', to_jsonb(${`person:${a.editor.userId}`}::text))::json, about = jsonb_set(about::jsonb, '{approvers}', '[]')::json where org_id = ${a.x.A} and entry_id = 'complaint'`
  try {
    await a.set(a.crm, { audience: { of: 'people', people: [a.owner.userId] } })
    await say('open', 'offen')
    expect(await night()).toEqual(['complaint: nobody'])
    expect([(await kept()).why, await short()]).toEqual(['nobody', []])
    // they may ask it, and get only some of its rows
    await a.set(a.crm, { audience: { of: 'everyone', people: [] }, rows: { by: 'column', tables: [{ schema: 'sales', name: 'complaints', sees: 'own', column: 'account_no', is: 'address', field: null }, { schema: 'sales', name: 'accounts', sees: 'all', column: null, is: null, field: null }] } } as never)
    expect([await night(), await short()]).toEqual([['complaint: nobody'], []])
    await a.set(a.crm, { rows: { by: 'everyone', tables: [] } } as never)
    expect(await night()).toEqual(['complaint: counted'])
    expect(((await a.sql`select user_id as id from data_questions where title = ${WORDS_TITLE} order by asked_at desc limit 1`) as any[])[0].id).toBe(a.editor.userId)
    expect(await short(a.editor)).toEqual([CHANGED('open', 'asked', ALL_OPEN, [])])
    await a.set(a.crm, { audience: { of: 'people', people: [a.owner.userId] } })
    expect([(await short()).length, await short(a.editor)]).toEqual([1, []])
  } finally { await a.sql`update company_map_texts set owner = ${before.owner}, content = ${JSON.stringify(before.content)}::text::json, about = ${JSON.stringify(before.about)}::text::json where org_id = ${a.x.A} and entry_id = 'complaint'` }
}, 60_000)

test('a source that is away is no change, and the words are counted when it is there again', async () => {
  await say('open', 'offen')
  const reader = a.crmShop.reader
  await a.crmShop.admin.query(`alter role ${reader} nologin`)
  await a.crmShop.admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${reader}'`)
  try {
    // whoever asks a source that lets nobody in has it checked, and what is to be counted waits for that
    expect(await night()).toEqual(['complaint: too_early'])
    expect(await short()).toEqual([])
  } finally { await a.crmShop.admin.query(`alter role ${reader} login`) }
  // nobody waits here for the half minute after which a source that was away is tried again (ACR-9)
  await a.sql`delete from data_source_load`
  expect(await night()).toEqual(['complaint: counted'])
  expect(await short()).toEqual([CHANGED('open', 'asked', ALL_OPEN, ['right'])])
}, 60_000)

test('no number looks for a word any more: nothing is counted', async () => {
  for (const name of NAMES.slice(0, 3)) { const { revision } = await a.map(a.admin, 'GET', `/entries/${name}`); await a.map(a.admin, 'POST', `/entries/${name}`, { decision: 'stop', revision, note: 'Not used.' }) }
  await pass(6 * 60_000)
  await minute()
  expect(await kept()).toBeUndefined()
}, 60_000)
