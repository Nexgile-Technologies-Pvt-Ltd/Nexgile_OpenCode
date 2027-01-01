/**
 * ACR-3 (#2458) with a match of ONE-3: Support has no customer number for every third client, and an approved match knows by name and address which firm of the CRM each of them is. Their tickets
 * count for the region of that firm. What is right is worked out here from the same lists, and the match never hears of it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { matchEnv } from '../../matches/env.ts'
import { matchHandlers } from '../../matches/handlers.ts'
import { MADE_MS } from '@nexgile/data-across/match'
import { madePairs } from '../../matches/made.ts'
import { type MatchEnv, workOnMatch } from '../../matches/work.ts'
import { type AcrossWorld, acrossWorld } from './across-world.ts'

const FIRMS = 300
const [NAMES, KINDS, STREETS, TOWNS] = [
  ['Aurich', 'Bergmann', 'Calder', 'Dornbach', 'Eilers', 'Falkner', 'Grothe', 'Hartung', 'Immel', 'Jessen', 'Kolbe', 'Lammers', 'Marquardt', 'Nissen', 'Oberle', 'Pohlmann', 'Quandt', 'Rademacher', 'Siebert', 'Tiedemann'],
  ['Leuchten', 'Elektrik', 'Bau', 'Technik', 'Handel', 'Werkzeuge', 'Druck', 'Logistik', 'Garten', 'Metall', 'Glas', 'Holz', 'Papier', 'Textil', 'Chemie'],
  ['Hauptstr.', 'Lindenweg', 'Am Markt', 'Bahnhofstr.', 'Gartenweg', 'Ringstr.', 'Talstr.'], ['Berlin', 'Hamburg', 'Kassel', 'Ulm', 'Trier'],
] as const
interface Firm { no: number; name: string; street: string; zip: string; town: string; phone: string; region: string }
const firm = (n: number): Firm => ({
  no: n, name: `${NAMES[n % 20]} ${KINDS[Math.floor(n / 20) % 15]} GmbH`, street: `${STREETS[n % 7]} ${1 + (n % 90)}`, zip: String(10_000 + n * 131), town: TOWNS[n % 5]!, phone: `+49 30 ${String(5_000_000 + n * 7_919)}`, region: n % 2 === 0 ? 'North' : 'South',
})
const ALL = Array.from({ length: FIRMS }, (_, at) => firm(at + 1))
const firmNo = (n: number): string => `C-${String(n).padStart(6, '0')}`
/** Two each: of every third firm without a number, of some with the number of somebody else, and a few of nobody whom the CRM knows. */
const CLIENTS = [...ALL.map((of) => ({ of, ref: of.no % 3 === 0 ? null : of.no % 50 === 1 ? `c${of.no + 1}` : `c${of.no}` })), ...[301, 302, 303].map((n) => ({ of: { ...firm(n), name: `Zweifel ${n}`, street: `Nirgendwo ${n}`, zip: '99999', phone: `+33 1 ${n}00200`, region: 'nobody' }, ref: null }))]
const ticketsOf = (at: number): number => 1 + (at % 3)
const byRegion = (counts: (client: (typeof CLIENTS)[number]) => string | null): string[][] => {
  const all = new Map<string, number>()
  for (const [at, client] of CLIENTS.entries()) { const region = counts(client); if (region !== null) all.set(region, (all.get(region) ?? 0) + ticketsOf(at)) }
  return [...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([region, many]) => [region, String(many)])
}
const RIGHT = byRegion(({ of }) => (of.region === 'nobody' ? null : of.region))
/** What the numbers alone say: the third without one is not there, and the wrong numbers count for somebody else. */
const BY_NUMBER = byRegion(({ ref }) => (ref === null ? null : firm(Number(ref.slice(1))).region))
const TICKETS = 'select f.region, count(t.id) as tickets from ticket t join firm f on f.id = t.client_id group by f.region order by f.region'

const TEXT = (title: string, ...may: string[]) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join', ...may] })
const NUMBER = (title: string) => ({ type: 'integer', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })
const from = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const ADDRESS = { name: TEXT('Name'), street: TEXT('Street'), zip: TEXT('Postal code'), town: TEXT('Town'), phone: TEXT('Phone') }
const same = ['name', 'street', 'town', 'phone'].map((as) => ({ as, from: [as], to: [as] }))
const MATCH = { title: 'Clients and firms', from: { object: 'client' }, to: { object: 'crm-firm' }, compare: [...same, { as: 'postalCode', from: ['zip'], to: ['zip'] }] }
/** Every third client has no number, which is the point of this file, so an answer without them is one too. */
const FEW = { missing: { beside: 5, no_number: 60 } }
const IN = { crm: { object: 'crm-firm', key: 'no', strip: 'C-', zeros: 'none', moved_to: 'merged_into' }, support: { object: 'client', key: 'ref', only: 'digits', zeros: 'none', ...FEW } }
const MAP: Record<string, Record<string, unknown>> = {
  'object/crm-firm': { title: 'Firm of the CRM', table: 'sales.firms', key: ['no'], questions: from('crm'), fields: { no: TEXT('Number'), ...ADDRESS, region: TEXT('Region'), merged_into: TEXT('The one that counts') } },
  'object/client': { title: 'Client', table: 'sales.clients', key: ['id'], questions: from('support'), fields: { id: NUMBER('Number of the client'), ref: TEXT('Customer number'), ...ADDRESS } },
  'object/ticket': { title: 'Ticket', table: 'sales.tickets', key: ['id'], questions: from('support'), fields: { id: NUMBER('Number'), client_id: NUMBER('Client') } },
  'link/ticket-client': { title: 'is from', from: { object: 'ticket', fields: ['client_id'] }, to: { object: 'client', fields: ['id'] }, many: 'from' },
  'thing/firm': { title: 'Firm', in: IN, leading: 'crm', leads: { name: 'crm', street: 'crm', zip: 'crm', town: 'crm', phone: 'crm' } },
}

let a: AcrossWorld
let matches: MatchEnv
let supportShop: Awaited<ReturnType<typeof openShop>>
let support: Awaited<ReturnType<AcrossWorld['source']>>
beforeAll(async () => {
  supportShop = await openShop()
  await supportShop.admin.query(`
    create table sales.clients (id int primary key, ref text, name text, street text, zip text, town text, phone text);
    create table sales.tickets (id int primary key, client_id int);
    grant select on sales.clients, sales.tickets to ${supportShop.reader}`)
  for (const [at, { of, ref }] of CLIENTS.entries()) await supportShop.admin.query('insert into sales.clients values ($1, $2, $3, $4, $5, $6, $7)', [1_000 + at, ref, of.name.replace('GmbH', 'Gesellschaft mbH'), of.street.replace('str.', 'straße'), of.zip, of.town, of.phone.replace('+49 ', '0')])
  await supportShop.admin.query('insert into sales.tickets select row_number() over (), id from (select unnest($1::int[]) as id) t', [CLIENTS.flatMap((_, at) => Array.from({ length: ticketsOf(at) }, () => 1_000 + at))])
  a = await acrossWorld(async ({ crmShop }) => {
    await crmShop.admin.query(`create table sales.firms (no text primary key, name text, street text, zip text, town text, phone text, region text, merged_into text); grant select on sales.firms to ${crmShop.reader}`)
    for (const { no, name, street, zip, town, phone, region } of ALL) await crmShop.admin.query('insert into sales.firms values ($1, $2, $3, $4, $5, $6, $7, null)', [firmNo(no), name, street, zip, town, phone, region])
  }, (given, env) => { matches = { ...matchEnv(given), ...env }; return matchHandlers(given, matches) })
  support = await a.source(supportShop, 'Support')
  for (const [key, content] of Object.entries(MAP)) { await a.write(key, content); await a.approve(key) }
}, 180_000)
afterAll(async () => { await a?.close(); await supportShop?.close() }, 60_000)
beforeEach(async () => { await a.reset(); madePairs(a.x.env.db).forget() })

const rows = async (question = TICKETS, more: Parameters<AcrossWorld['ask']>[1] = {}) => { const { question: { message }, answer } = await a.ask(question, more); return answer?.rows ?? message }

describe('clients without the number of the firm', () => {
  test('count for nobody as long as nobody has approved a match, and for the right firm afterwards', async () => {
    expect([RIGHT, BY_NUMBER].map((all) => JSON.stringify(all)).every((one, at, [, other]) => at === 1 || one !== other)).toBe(true)
    expect(await rows()).toEqual(BY_NUMBER)
    await a.write('match/client-firm', MATCH)
    // what somebody has written counts for nobody
    expect(await rows()).toEqual(BY_NUMBER)
    await a.approve('match/client-firm')
    const { question, answer } = await a.ask(TICKETS)
    expect([question.message, answer?.rows]).toEqual([null, RIGHT])
    expect(answer!.notes.join('\n')).toMatch(/^For 104 records without a number in common, or with a wrong one, the match "Clients and firms" says which one of the other source it is\.$/m)
    expect(answer!.plan[0]).toBe('The match "Clients and firms" says which records are the same where a number is missing or wrong.')
    // the answer rests on the match too, and whoever reads it can look at it
    expect(question.uses.filter(({ kind }) => kind === 'match')).toEqual([expect.objectContaining({ id: 'client-firm', title: 'Clients and firms', on: expect.arrayContaining([a.crm.id, support.id]), approvedAt: expect.any(String) })])
    // each list was read as every question is: in the name of this person, and in the record
    const read = (await a.sql`select connection_name as name, user_id as "userId", state from data_questions where across_id is null`) as unknown as Array<{ name: string; userId: string; state: string }>
    expect([...new Set(read.map(({ name }) => name))].sort()).toEqual(['CRM', 'Support'])
    expect(read.every(({ userId, state }) => userId === a.editor.userId && state === 'ok')).toBe(true)
  }, 60_000)

  test('who has no partner has none by the match either, and no client is there twice', async () => {
    const all = CLIENTS.reduce((sum, _, at) => sum + ticketsOf(at), 0)
    const ofNobody = [300, 301, 302].reduce((sum, at) => sum + ticketsOf(at), 0)
    expect(await rows('select count(*) as n from ticket t left join firm f on f.id = t.client_id where f.no is null')).toEqual([[String(ofNobody)]])
    expect(await rows('select count(distinct t.client_id) as clients, count(distinct f.no) as firms, count(*) as tickets from ticket t join firm f on f.id = t.client_id')).toEqual([['300', '300', String(all - ofNobody)]])
    // asked from the other side: the firms from which Support has heard nothing
    expect(await rows('select count(*) as n from firm f where not exists (select 1 from ticket t where t.client_id = f.id)')).toEqual([['0']])
  }, 60_000)

  test('keys of the firm go on to their clients: one firm is asked for its own client alone, whatever number stands there', async () => {
    const { question, answer } = await a.ask(`select f.name, count(t.id) as tickets from firm f join ticket t on t.client_id = f.id where f.no = '${firmNo(101)}' group by f.name`)
    expect(answer?.rows).toEqual([[firm(101).name, String(ticketsOf(100))]])
    // for the client of 101 somebody typed 102. Nobody else is counted for 102 than the client without a number whom the match knows
    expect(question.parts.find(({ name }) => name === 'Support')).toMatchObject({ state: 'ok' })
    expect(await rows(`select count(t.id) as tickets from firm f join ticket t on t.client_id = f.id where f.no = '${firmNo(102)}'`)).toEqual([[String(ticketsOf(101))]])
  }, 60_000)

  test('a firm that was typed in twice: the clients of both rows are those of the one that counts', async () => {
    const twice = firm(6)
    await a.crmShop.admin.query('update sales.firms set merged_into = $1, phone = null, street = null where no = $2', [firmNo(7), firmNo(8)])
    try {
      expect(await rows(`select count(t.id) as tickets from firm f join ticket t on t.client_id = f.id where f.no = '${firmNo(7)}'`)).toEqual([[String(ticketsOf(6) + ticketsOf(7))]])
      expect(twice.no).toBe(6)
    } finally {
      await a.crmShop.admin.query('update sales.firms set merged_into = null, phone = $1, street = $2 where no = $3', [firm(8).phone, firm(8).street, firmNo(8)])
    }
  }, 60_000)

  test('the next question of the same person reads no list again, for ten minutes, and nobody else has anything of it', async () => {
    const lists = async () => { const [{ n }] = (await a.sql`select count(*)::int as n from data_questions where across_id is null`) as unknown as [{ n: number }]; await a.sql`delete from data_questions`; return n }
    expect([await rows(), await lists() > 0]).toEqual([RIGHT, true])
    expect([await rows(), await lists()]).toEqual([RIGHT, 0])
    expect([await rows('select count(distinct t.client_id) as clients from ticket t join firm f on f.id = t.client_id'), await lists()]).toEqual([[['300']], 0])
    // who asks for the first time has pairs of their own
    expect([await rows(TICKETS, { who: a.admin }), await lists() > 0]).toEqual([RIGHT, true])
    // somebody changed the connection, and perhaps another database stands behind it now
    await a.set(support, { about: 'Clients and their tickets, moved.' } as never)
    expect([await rows(), await lists() > 0]).toEqual([RIGHT, true])
    a.x.w.clock.now += MADE_MS
    expect([await rows(), await lists() > 0]).toEqual([RIGHT, true])
  }, 90_000)

  test('the same with kept pairs, and then no list is read', async () => {
    await a.map(a.admin, 'PUT', '/matches/client-firm/kept', { keep: true })
    for (const { id } of await a.sql`select id from company_match_runs where state = 'waiting'`) expect(await workOnMatch(matches, a.x.A, id, new AbortController().signal)).toBe('done')
    await a.sql`delete from data_questions`
    expect(await rows()).toEqual(RIGHT)
    expect((await a.sql`select count(*)::int as n from data_questions where across_id is null`)[0]!.n).toBe(0)
    await a.map(a.admin, 'PUT', '/matches/client-firm/kept', { keep: false })
  }, 90_000)
})

describe('when the pairs are not there', () => {
  test('because the map does not let the two lists be compared any more: the answer is that of the numbers alone, and says so', async () => {
    const content = MAP['object/crm-firm']! as { fields: object }
    await a.change('object/crm-firm', { fields: { ...content.fields, phone: { ...ADDRESS.phone, agents_may: ['show'] } } })
    try {
      const { question, answer } = await a.ask(TICKETS)
      expect([question.state, answer?.rows]).toEqual(['ok', BY_NUMBER])
      expect(answer!.notes.join('\n')).toContain('The match "Clients and firms" finds records that have no number in common with the others, and it gives no pairs now. Two lists may not be joined by the field “phone”')
    } finally {
      await a.change('object/crm-firm', { fields: content.fields })
    }
  }, 60_000)

  test('only at this moment, because the machine has no room: there is no answer, and not another number than a moment later (PRV-4)', async () => {
    const { question, answer } = await a.ask(TICKETS, { env: { matching: { room: async () => 1 } } as object })
    expect([answer, question.state, question.reason]).toEqual([null, 'failed', 'no_room'])
    expect(question.message).toMatch(/^There is not enough memory at the moment for a match of 603 records\. .* The question needs this match, so there is no answer\.$/)
    expect(await rows()).toEqual(RIGHT)
  }, 60_000)

  test('only at this moment, because the CRM stopped while its list was read: no number, and a sentence that names it (PRV-4)', async () => {
    const { admin } = a.crmShop
    let cut: Promise<unknown> = Promise.resolve()
    // whoever reads the list of firms waits for the table then, and the line is cut: once, so that the question itself would get its answer from the CRM a moment later
    const room = async (): Promise<null> => {
      await admin.query('begin; lock table sales.firms in access exclusive mode')
      cut = (async () => {
        const until = Date.now() + 15_000
        for (let many = 0; many === 0 && Date.now() < until; await Bun.sleep(10)) {
          await admin.query('select pg_stat_clear_snapshot()')
          many = (await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rows.length
        }
        await admin.query('rollback')
      })()
      return null
    }
    const { question, answer } = await a.ask(TICKETS, { env: { matching: { room } } as object }).finally(() => cut)
    expect([answer, question.state, question.reason]).toEqual([null, 'failed', 'part'])
    expect(question.message).toBe('"CRM" gave no answer, so there is none to the whole question. The connection to the database ended before the answer came. Without it can be asked: "Ticket and Client" in "Support".')
    // the source that gave nothing is named in the record of the question too, and nobody else
    expect(question.parts.filter(({ reason }) => reason !== null).map(({ name, state, reason }) => [name, state, reason])).toEqual([['CRM', 'failed', 'connection_lost']])
    await a.sql`update data_source_load set away_since = null, tried_at = null`
    expect(await rows()).toEqual(RIGHT)
  }, 60_000)

  test('in the hours that the CRM keeps for people somebody gets them all the same, and a program hears that it has to wait (PRV-4)', async () => {
    const budget = a.crm.budget!
    await a.set(a.crm, { budget: { ...budget, peopleOnly: { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:59', timeZone: 'UTC' } } })
    try {
      expect(await rows()).toEqual(RIGHT)
      madePairs(a.x.env.db).forget()
      const { question, answer } = await a.ask(TICKETS, { isProgram: true })
      expect([answer, question.reason]).toEqual([null, 'part'])
    } finally {
      await a.set(a.crm, { budget })
    }
  }, 60_000)

  test('whoever sees only some of the firms gets pairs of those alone', async () => {
    await a.set(a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'firms', sees: 'own', column: 'region', is: 'field', field: 'region' }, ...['accounts', 'complaints'].map((name) => ({ schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null }))] } })
    await a.fields(a.editor, { region: ['North'] })
    // whose own firm they do not see stays with the number that somebody typed
    expect(await rows()).toEqual(byRegion(({ of, ref }) => (of.region === 'North' || (ref !== null && firm(Number(ref.slice(1))).region === 'North') ? 'North' : null)))
  }, 60_000)

  test('somebody who may not ask Support hears neither of its clients nor of the match', async () => {
    await a.set(support, { audience: { of: 'people', people: [a.admin.userId] } } as never)
    try {
      const { question } = await a.ask(TICKETS)
      expect(question.message).not.toContain('match')
      expect(question.uses).toEqual([])
      // and the firms have their answer as before
      expect(await rows('select count(*) as n from firm')).toEqual([[String(FIRMS)]])
    } finally {
      await a.set(support, { audience: { of: 'everyone', people: [] } } as never)
    }
  }, 60_000)

  test('a match that is approved with another text while the question runs: there is no answer', async () => {
    const asked = a.ask(TICKETS, { env: { matching: { room: async () => { await a.change('match/client-firm', { title: 'Clients with firms' }); return null } } } as object })
    const { answer, question } = await asked
    expect([answer, question.state, question.reason]).toEqual([null, 'stopped', 'map_changed'])
    await a.change('match/client-firm', { title: 'Clients and firms' })
  }, 60_000)
})

describe('a source that has no number of the others at all', () => {
  test('names the match in place of a rule, and is a part of the thing all the same', async () => {
    await a.change('thing/firm', { in: { ...IN, support: { object: 'client', key: 'id', match: 'client-firm' } } })
    expect(await rows()).toEqual(RIGHT)
    expect(await rows(`select count(t.id) as tickets from firm f join ticket t on t.client_id = f.id where f.no = '${firmNo(102)}'`)).toEqual([[String(ticketsOf(101))]])
  }, 60_000)
})
