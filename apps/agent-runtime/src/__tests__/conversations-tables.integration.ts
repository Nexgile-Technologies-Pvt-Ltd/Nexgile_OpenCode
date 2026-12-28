/**
 * People ask an agent about tables (DAT-5), over HTTP: the example "figures" in the whole program, with the real gateway, record and engine, and a real
 * PostgreSQL behind it. Its model is made up. What a query may say is tested in packages/agent-spec/src/asked, and what becomes of it in the packages of the
 * gateway and of the connectors; here stands what only the program can show: which rows somebody sees, and how they see it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { asker, asks, figuresClock, figuresIn, FiguresWorld } from './figures-world.ts'
import type { Says, Talker } from './helpdesk.ts'
import { TalkWindow } from './talk-window.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let world: FiguresWorld
let t: TestInstallation
let program: Program
/** They see all rows, those of Germany, those of Austria, their own, and complaints alone. */
let lena: Talker
let dora: Talker
let anton: Talker
let mia: Talker
let carl: Talker
let olga: Talker

beforeAll(async () => {
  world = await FiguresWorld.open()
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
  await figuresIn(program)
  const all = () => program
  ;[lena, dora, anton, mia, carl, olga] = await Promise.all([
    asker(all, 'Lena', ['finance-lead']), asker(all, 'Dora', ['sales-de']), asker(all, 'Anton', ['sales-at']), asker(all, 'Mia', ['sales-person'], { email: 'Mia@Acme.test' }), asker(all, 'Carl', ['care']), asker(all, 'Olga', ['operator']),
  ])
})
afterAll(async () => {
  await t?.drop()
  await world?.stop()
})
beforeEach(() => {
  world.desk.script = () => 'Good morning.'
  world.desk.heard.length = 0
})

const toolsOf = (answer: any): any[] => answer.parts.filter(({ kind }: { kind: string }) => kind === 'tool')
const textOf = (answer: any): string => answer.parts.find(({ kind }: { kind: string }) => kind === 'text')?.text
/** Asks, and gives the answer with what stands behind its tool. */
async function askedBy(who: Talker, script: typeof world.desk.script, text = 'How did it go?') {
  world.desk.script = script
  const talk = await who.begin(text)
  const answer = await who.answer(talk)
  const views = await Promise.all(toolsOf(answer).filter(({ id }) => id !== null).map(async ({ id }) => (await who.ask('GET', `/conversations/${talk.conversation}/tools/${id}`)).body))
  return { talk, answer, views, view: views.at(-1) }
}
const cents = (rows: ReadonlyArray<Record<string, unknown>>): string => {
  const sum = rows.reduce((all, { net_amount }) => all + Math.round(Number(net_amount) * 100), 0)
  return `${Math.floor(sum / 100)}.${String(sum % 100).padStart(2, '0')}`.replace(/\.?0+$/, (zeros) => (zeros.startsWith('.') ? '' : zeros.replace(/0+$/, '')))
}

describe('a question about tables', () => {
  test('is answered with a sentence, the lines, the query that ran, whose rows it read and what the database read', async () => {
    const query = "select region, turnover from order where region in ('DE', 'AT') group by region order by region"
    const { answer, view, talk } = await askedBy(lena, asks(query, 'Germany is ahead [source 1].'), 'Who is ahead, Germany or Austria?')
    expect(textOf(answer)).toBe('Germany is ahead [source 1].')
    expect(toolsOf(answer)).toMatchObject([{ tool: { kind: 'read', id: 'ask-figures' }, state: 'read', ofTables: true, ms: expect.any(Number) }])
    const of = (region: string) => cents(world.rows.order.filter((row) => row.region === region && row.state !== 'cancelled'))
    expect(view).toMatchObject({
      values: 'shown', question: { query },
      data: { columns: [{ title: 'Region', kind: 'text' }, { title: 'Turnover', kind: 'number', unit: 'EUR' }], rows: [['AT', of('AT')], ['DE', of('DE')]], facts: [expect.stringMatching(/^Turnover of all 2 lines together: [\d.]+ EUR\.$/)] },
      query: {
        system: 'postgresql', tables: [{ id: 'order', title: 'Orders' }], numbers: [{ id: 'turnover', title: 'Turnover' }], person: { id: lena.who.id, name: 'Lena' }, today: '2027-06-01',
        ms: expect.any(Number), readBytes: expect.any(Number), statedBytes: expect.any(Number), most: { rows: 1000, bytes: 500_000_000 },
      },
    })
    // the text of the program with a sign for each value, and not that of the model
    expect(view.query.sql).toContain('"trade"."orders"')
    expect(view.query.sql).not.toContain("'DE'")
    expect(view.query.values).toEqual(expect.arrayContaining(['DE', 'AT', 'cancelled']))
    // the same stands in the record, and it is what ran: put into the database by hand it gives the same lines
    const [event] = (await t.owner`select details from run_events where type = 'database.asked' and run_id = ${answer.run ?? talk.run}`) as Array<{ details: { system: string } }>
    expect(event!.details).toMatchObject({ system: 'postgresql', tables: ['order'], numbers: ['turnover'] })
    const literal = view.query.values.reduceRight((sql: string, value: string, at: number) => sql.replaceAll(`$${at + 1}`, `'${value}'`), view.query.sql) as string
    expect((await world.admin.unsafe(literal)).map((row: object) => Object.values(row).map((cell) => cell?.toString()).filter((cell) => cell === 'DE' || cell === 'AT'))).toEqual([['AT'], ['DE']])
  })

  test('reads the rows of the person who asks, and of nobody else', async () => {
    const query = 'select region, count(*) from order group by region order by region'
    const rows = async (who: Talker) => (await askedBy(who, asks(query))).view.data.rows as string[][]
    const counted = (keeps: (row: Record<string, unknown>) => boolean) => {
      const by = new Map<string, number>()
      for (const row of world.rows.order.filter(keeps)) by.set(row.region as string, (by.get(row.region as string) ?? 0) + 1)
      return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([region, n]) => [region, String(n)])
    }
    expect(await rows(lena)).toEqual(counted(() => true))
    expect(await rows(dora)).toEqual(counted(({ region }) => region === 'DE'))
    expect(await rows(anton)).toEqual(counted(({ region }) => region === 'AT'))
    expect(await rows(mia)).toEqual(counted(({ sales_person }) => sales_person === 'mia@acme.test'))
    // whoever asks for rows of another region gets none of them, whatever the model writes
    expect((await askedBy(dora, asks("select order_no, region from order where region = 'AT' or 1 = 1"))).view?.data.rows.filter(([, region]: string[]) => region !== 'DE') ?? []).toEqual([])
    // the address of a person is not in the record: it says that it was theirs
    expect((await askedBy(mia, asks(query))).view.query.values).toContain('person.email')
  })

  test('of a table that is not for the person is no question: they hear that nobody can answer it, and the database is not asked', async () => {
    const heard: string[] = []
    const { answer, views } = await askedBy(carl, ({ answers }): Says => {
      heard.push(...answers.slice(-1))
      return answers.length === 0 ? { tool: 'ask-figures', input: { query: 'select turnover from order' } } : 'I cannot answer this from these tables.'
    })
    expect(toolsOf(answer)).toMatchObject([{ state: 'not_done', ofTables: false }])
    expect(views).toEqual([])
    expect(heard.join()).not.toContain('trade')
    expect(await t.owner`select 1 from run_events where type = 'database.asked' and run_id = ${answer.run}`).toHaveLength(0)
  })

  test('is only theirs: another person does not find it, and an operator sees neither the lines nor the query', async () => {
    const { talk, answer } = await askedBy(dora, asks('select region, turnover from order group by region'))
    const [{ id }] = toolsOf(answer)
    for (const who of [lena, anton, olga]) expect((await who.ask('GET', `/conversations/${talk.conversation}/tools/${id}`)).status).toBe(404)
    const { status, body } = await olga.ask('GET', `/runs/${answer.run}/events`)
    expect(status).toBe(200)
    const asked = body.events.filter(({ event }: any) => event.type === 'database.asked' || event.type === 'action.done')
    expect(asked.map(({ event }: any) => event.type)).toEqual(['database.asked', 'action.done'])
    expect(JSON.stringify(asked)).not.toMatch(/trade|"DE"|\d+\.\d\d"/)
  })

  test('whoever may see only their own runs finds the lines and the query in the record of theirs, because the rows were read for them', async () => {
    const { answer } = await askedBy(dora, asks('select region, turnover from order group by region'))
    const { status, body } = await dora.ask('GET', `/runs/${answer.run}/events`)
    expect(status).toBe(200)
    const [asked, done] = ['database.asked', 'action.done'].map((type) => body.events.find(({ event }: any) => event.type === type)?.event)
    expect([asked.sql, asked.values, done.output.rows]).toEqual([expect.stringContaining('"trade"."orders"'), expect.arrayContaining(['DE']), [['DE', expect.any(String)]]])
    expect((await carl.ask('GET', `/runs/${answer.run}/events`)).status).toBe(404)
  })

  test('is told to a page while the answer is written, so that the lines can stand there before the last word', async () => {
    world.desk.script = ({ answers }) => (answers.length === 0 ? { tool: 'ask-figures', input: { query: 'select region, turnover from order group by region' } } : { pieces: ['Germany', ' is', ' ahead.'], everyMs: 20 })
    const took = await lena.begin('Who is ahead?')
    const page = new TalkWindow(() => program, lena.who, `/api/v1/areas/finance/conversations/${took.conversation}/events`)
    await page.open()
    await until('it is over', async () => page.types().includes('turn.ended answered'))
    page.close()
    expect(page.events.find(({ type }) => type === 'tool.ended')).toMatchObject({ state: 'done', ofTables: true, id: expect.any(String) })
    expect(page.events.find(({ type }) => type === 'tool.began')).not.toHaveProperty('ofTables')
  })

  test('that the model has put wrongly it may put right twice, and the page shows the one that worked', async () => {
    const queries = ['select turnovr from order', 'select turnover from sales', 'select turnover from order']
    const heard: string[] = []
    const { answer, views } = await askedBy(lena, ({ answers }) => {
      heard.push(...answers.slice(-1))
      return answers.length < 3 ? { tool: 'ask-figures', input: { query: queries[answers.length]! } } : 'It is this [source 1].'
    })
    expect(heard[0]).toContain('turnovr')
    expect(toolsOf(answer).filter(({ ofTables }) => ofTables)).toHaveLength(1)
    expect(views).toHaveLength(1)
    expect(views[0].data.rows).toEqual([[cents(world.rows.order.filter(({ state }) => state !== 'cancelled'))]])
  })

  test('goes on from the one before: "and without Austria?"', async () => {
    const all = "select date_trunc('month', order_day) as month, turnover from order where region = 'DACH' and during('this year', 'last year') group by 1 order by 1"
    const { talk, view } = await askedBy(lena, asks(all), 'Turnover in DACH by month, this year and last year?')
    // seventeen months: twelve of last year, and five of this one
    expect(view.data.rows.map(([month]: string[]) => month)).toEqual([...Array.from({ length: 12 }, (_, at) => `2026-${String(at + 1).padStart(2, '0')}`), '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'])
    world.desk.script = asks(all.replace("region = 'DACH'", "region = 'DACH' and region <> 'AT'"))
    const next = await lena.send(talk, 'and without Austria?')
    const [{ id }] = toolsOf(await lena.answer(next))
    const { body } = await lena.ask('GET', `/conversations/${talk.conversation}/tools/${id}`)
    const sum = (rows: string[][]) => rows.reduce((of, [, amount]) => of + Number(amount), 0)
    expect(sum(body.data.rows)).toBeLessThan(sum(view.data.rows))
    expect(body.query.values).toContain('AT')
    // the model has heard the first question, and which tables fit both
    expect(world.desk.heard.at(-1)!.asked).toHaveLength(2)
  })
})
