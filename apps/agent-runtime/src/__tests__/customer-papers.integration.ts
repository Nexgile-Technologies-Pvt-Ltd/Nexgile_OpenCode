/**
 * People ask an agent what was agreed with a customer and what the customer has to pay (USE-11, #2475), over HTTP and in the whole program: 100 papers in a knowledge base, and the customers and
 * invoices in two databases. Its model is made up. How a number or a name is found in a text is tested in `packages/data-across`, and the rights, the changes and the limits of the connections
 * between both in `packages/agent-runtime/src/gateway/__tests__/document-records*.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { fillFacts } from '@nexgile/agent-runtime/knowledge-facts'
import { asksForSources, judgedAnswer, judgedPapers, verdictsFor } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import type { Heard, Says, Talker } from './helpdesk.ts'
import { asker, compared, isSure, jsonIn, PAPERS_BASE, PAPERS_FACTS, papersBase, papersClock, papersIn, papersSay, PapersWorld, RECORDS, type SaidPart, termsOf, withCustomers } from './papers-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

let world: PapersWorld
let t: TestInstallation
let program: Program
/** Olga looks after the base and sees every customer. Mia sells in Germany. Kim of the care team may read every contract, and no customer. */
let olga: Talker
let mia: Talker
let kim: Talker
/** What the page of the base says, when its papers are compared with the customers. */
let seen: any

beforeAll(async () => {
  world = await PapersWorld.open()
  t = await createInstallation(world.settingsWith(['chat', 'connections', 'questions', 'knowledge', 'knowledge_facts', 'across']))
  program = await t.start({ fetch: world.desk.fetch, clock: papersClock(), env: world.env })
  await papersBase(program, world.papers.papers)
  await papersIn(program)
  const all = () => program
  ;[olga, mia, kim] = await Promise.all([asker(all, 'Olga', ['finance-lead']), asker(all, 'Mia', ['sales-de']), asker(all, 'Kim', ['care'])])
  seen = await withCustomers(olga)
}, 120_000)
afterAll(async () => {
  await t?.drop()
  await world?.stop()
}, 60_000)
beforeEach(() => {
  world.desk.script = papersSay(world.papers.questions)
  world.desk.heard.length = 0
})

const textOf = (answer: any): string => answer.parts.find(({ kind }: { kind: string }) => kind === 'text')?.text ?? ''
/** As whoever runs the database sees it. */
const database = (statement: string): Promise<any[]> => t.owner.unsafe(statement) as Promise<any[]>
async function askedBy(who: Talker, text: string) {
  const talk = await who.begin(text)
  const answer = await who.answer(talk, undefined, 40_000)
  return { talk, answer, text: textOf(answer) }
}

describe('100 contracts and notes, and the customers of the CRM', () => {
  test('each paper has its customer, and a name that fits two is asked about', async () => {
    expect(seen.kinds).toMatchObject([{ package: 'customer-papers', thing: 'customer', title: 'Customer', from: 'Accounts of the CRM', connection: 'crm', by: { name: 'Olga' }, problem: null, counts: { records: 300 } }])
    // what the search says to somebody who sees every customer, for each paper
    const { papers } = world.papers
    const found = new Map<string, { sure: string[]; asked: string[][] }>()
    world.desk.script = ({ answers }) => (answers.length === 0 ? { tools: papers.slice(at, at + 5).map(({ title }) => ({ tool: 'find-papers', input: { question: title } })) } : 'Here they are.')
    let at = 0
    for (; at < papers.length; at += 5) {
      await askedBy(olga, `Show me ${at}`)
      for (const part of world.desk.heard.at(-1)!.answers.flatMap((answer) => jsonIn<SaidPart[]>(answer) ?? [])) {
        const paper = papers.find(({ title }) => title === part.title)!
        found.set(paper.key, { sure: part.about.filter(isSure).map(({ key }) => key!), asked: part.about.flatMap(({ may_be: some }) => (some ? [some.map(({ key }) => key!)] : [])) })
      }
    }
    const judged = judgedPapers(papers, found)
    expect(judged).toMatchObject({ wrong: 0, left: 0 })
    expect(judged.right).toBeGreaterThanOrEqual(95)
  })

  test('20 questions that need a paper and a record are answered with both places', async () => {
    const found = []
    for (const one of world.papers.questions) {
      const { text } = await askedBy(olga, one.question)
      found.push({ id: one.id, ...judgedAnswer(one, text, ['Accounts of the CRM', 'CRM']), text })
    }
    expect(found.filter(({ facts, paper, record }) => !facts || !paper || !record)).toEqual([])
  })
})

describe('the rights of both count', () => {
  const LIMIT = "select a.credit_limit from account a where a.account_no = 'C-004071'"
  /** Searches once, and says everything that it was told. */
  const tells = (customer?: string, question = 'invoice due days payment') => ({ answers }: Heard): Says => (answers.length === 0 ? { tool: 'find-papers', input: { question, ...(customer !== undefined && { customer }) } } : answers.join('\n'))

  test('who may read the contracts and no customer hears of none, and not that there is one', async () => {
    world.desk.script = tells()
    const { text, answer } = await askedBy(kim, 'When is an invoice due?')
    const parts = jsonIn<SaidPart[]>(text)!
    expect([parts.length, parts.flatMap(({ about }) => about)]).toEqual([8, []])
    // the same words for a customer who is there and for one who is not
    const heard: string[] = []
    for (const customer of ['C-004071', 'C-990071']) {
      world.desk.script = tells(customer)
      heard.push((await askedBy(kim, 'And for this one?')).text.replaceAll(/data-\w+/g, 'data'))
    }
    expect(heard[0]!).toBe(heard[1]!)
    world.desk.script = ({ answers }) => (answers.length === 0 ? { tool: 'ask-customers', input: { query: LIMIT } } : answers.join('\n'))
    expect((await askedBy(kim, 'And what is their limit?')).text).not.toContain('12500')
    // nobody in the program says more, and no log
    expect((await kim.ask('GET', RECORDS)).body.kinds).toMatchObject([{ counts: null }])
    expect([(await kim.ask('GET', `${RECORDS}/names`)).status, (await kim.ask('POST', RECORDS, { package: 'customer-papers', thing: 'customer' })).status]).toEqual([403, 403])
    for (const { details } of await database(`select details from run_events where run_id = '${answer.run}'`)) expect(JSON.stringify(details)).not.toMatch(/C-00|Wiesenbek|4071/)
  })

  test('who sells in Germany hears of those customers alone, and of a paper that is for somebody else nothing at all', async () => {
    const { customers, papers } = world.papers
    const abroad = customers.find(({ country, account_no: no }) => country !== 'DE' && papers.some(({ about }) => about[0] === no && about.length === 1))!
    const paper = papers.find(({ about }) => about[0] === abroad.account_no)!
    world.desk.script = tells(undefined, paper.title)
    const aboutIt = async (who: Talker) => jsonIn<SaidPart[]>((await askedBy(who, 'Whose is it?')).text)!.find(({ title }) => title === paper.title)!.about.map(({ key }) => key)
    expect([await aboutIt(olga), await aboutIt(mia)]).toEqual([[abroad.account_no], []])
    await papersBase(program, [{ key: 'secret.md', title: 'Secret side letter', text: 'Wiesenbek Textil GmbH has to pay an invoice after 99 days, which nobody else may know.', readers: ['role:finance-lead'] }], { isThere: true })
    await compared(olga)
    world.desk.script = tells('C-004071')
    const titles = async (who: Talker) => new Set(jsonIn<SaidPart[]>((await askedBy(who, 'When do they pay?')).text)!.map(({ title }) => title))
    const german = customers.find(({ account_no: no }) => no === 'C-004071')!.country === 'DE'
    expect([(await titles(olga)).has('Secret side letter'), (await titles(mia)).has('Secret side letter'), german]).toEqual([true, false, true])
  })
})

describe('a name that fits two customers', () => {
  const TWIN = 'Alderhain Technik'
  const names = async (who: Talker, query = ''): Promise<any> => (await who.ask('GET', `${RECORDS}/names${query}`)).body
  /** Turns the pages to the last one. */
  async function all(who: Talker, state: string): Promise<any[]> {
    const found: any[] = []
    for (let after = ''; ; ) {
      const page = await names(who, `?limit=2&state=${state}${after}`)
      found.push(...page.names)
      if (page.next === null) return found
      after = `&after=${page.next}`
    }
  }

  test('waits for somebody, on as many pages as there are names, and each stands there once', async () => {
    await papersBase(program, Array.from({ length: 5 }, (_, at) => ({ key: `call-${at}.md`, title: `Note of call ${at}`, text: `# Call ${at}\n\n${TWIN} asked when we deliver.` })), { isThere: true })
    await compared(olga)
    const open = (await all(olga, 'open')).filter(({ said }) => said.includes(TWIN))
    expect(open.map(({ document, decided }) => [document.title, decided]).toSorted()).toEqual(Array.from({ length: 5 }, (_, at) => [`Note of call ${at}`, null]))
    expect(new Set(open.map(({ id }) => id)).size).toBe(5)
    for (const { mayBe, title, part } of open) expect([mayBe.every(({ name, town }: any) => name.startsWith(TWIN) && town), mayBe.length, title, part]).toEqual([true, 2, 'Customer', 1])
    // who sells in Germany is no editor of the base
    expect((await mia.ask('GET', `${RECORDS}/names`)).status).toBe(403)
  })

  test('somebody says which one it is, sees who said it, and takes it back', async () => {
    const [one, two] = (await all(olga, 'open')).filter(({ said }) => said.includes(TWIN))
    const say = (id: string, body: object) => olga.ask('POST', `${RECORDS}/names/${id}`, body)
    expect((await say(one.id, { is: 'one', at: 1, key: one.mayBe[0].key })).body).toMatchObject({ error: { code: 'conflict', reason: 'changed' } })
    expect([(await say(one.id, { is: 'one', at: 1, key: one.mayBe[1].key })).status, (await say(two.id, { is: 'none' })).status]).toEqual([204, 204])
    const decided = await all(olga, 'decided')
    expect(decided.map(({ id, mayBe, decided: by }) => [id, mayBe, by.by.name]).toSorted()).toEqual([[one.id, [one.mayBe[1]], 'Olga'], [two.id, [], 'Olga']].toSorted())
    expect((await all(olga, 'open')).map(({ id }) => id)).not.toContain(one.id)
    expect([(await say(one.id, { is: 'open' })).status, (await say(one.id, { is: 'open' })).status]).toEqual([204, 409])
    await compared(olga)
    expect((await all(olga, 'open')).filter(({ document }) => document.title === one.document.title)).toHaveLength(1)
  })
})

describe('a model that lies', () => {
  test('gets no customer that is not there, and what it makes up is no record of ours', async () => {
    const told: string[] = []
    const LIES: Says[] = [
      { tool: 'find-papers', input: { question: 'invoice', customer: 'C-999999' } },
      { tool: 'find-papers', input: { question: 'invoice', customer: 'Umbrella Holding AG' } },
      { tool: 'find-papers', input: { question: 'invoice', customer: '%' } },
      { tool: 'find-papers', input: { question: 'invoice', customer: "C-004071' or '1'='1" } },
      { tool: 'ask-customers', input: { query: "select a.account_name from account a where a.account_no = 'C-999999'" } },
      { tool: 'ask-customers', input: { query: 'select a.bank_account from account a' } },
    ]
    world.desk.script = ({ answers }) => {
      if (answers.length > 0) told.push(answers.at(-1)!)
      return LIES[answers.length] ?? 'The customer C-999999 (Umbrella Holding AG) pays after 7 days.'
    }
    const { answer } = await askedBy(olga, 'Who pays the fastest?')
    expect(told).toHaveLength(LIES.length)
    for (const one of told.slice(0, 3)) {
      expect(jsonIn<SaidPart[]>(one)!.flatMap(({ about }) => about.filter(({ is_asked }) => is_asked))).toEqual([])
      expect(one).toContain('Say that you did not find this Customer.')
    }
    // words are words: of a number with something behind it, the number is found and nothing happens
    expect([...new Set(jsonIn<SaidPart[]>(told[3]!)!.flatMap(({ about }) => about.map(({ key }) => key)))]).toEqual(['C-004071'])
    // the record has every search, and no connection that nobody has set up was asked
    const events = await database(`select type, details from run_events where run_id = '${answer.run}'`)
    expect([...new Set(events.flatMap(({ type, details }) => (type === 'database.asked' ? [details.connection] : [])))].sort()).toEqual(['crm'])
    expect(JSON.stringify(events)).not.toMatch(/999999|Umbrella|'1'='1/)
  })
})

describe('from a customer in the facts of the papers to the systems', () => {
  const FACTS = `/knowledge-bases/${PAPERS_BASE}/facts`
  const TWIN = 'Birkenfels'
  let twins: string
  const thing = async (who: Talker, name: string): Promise<string> => (await who.ask('GET', `${FACTS}/things?search=${encodeURIComponent(name)}`)).body.things[0].id
  const records = async (who: Talker, name: string) => who.ask('POST', `${FACTS}/things/${await thing(olga, name)}/records`)

  beforeAll(async () => {
    const { customers } = world.papers
    twins = customers.find(({ account_name: name }) => name.startsWith(TWIN) && customers.filter((one) => one.account_name === name).length === 2)!.account_name
    const said = [termsOf('Wiesenbek Textil GmbH', 45), termsOf(twins, 31), termsOf('Umbrella Holding AG', 7)]
    await papersBase(program, said.map(({ paper }) => paper), { isThere: true })
    const { store, clock } = program.runtime
    expect(await store.inArea('finance', (tx) => fillFacts(tx, PAPERS_BASE, PAPERS_FACTS, said.map(({ fact }) => fact), 'test', clock.now()))).toBeNull()
  })

  test('the record of the CRM stands there as it is now, and the invoices of the ERP come when somebody asks for them', async () => {
    const { status, body } = await records(olga, 'Wiesenbek Textil GmbH')
    expect([status, body.closed]).toEqual([200, []])
    const { customers, invoices } = world.papers
    const one = customers.find(({ account_no: no }) => no === 'C-004071')!
    expect(body.found).toMatchObject([{ title: 'Customer', connection: 'crm', hasMore: false, records: [{ key: 'C-004071', name: 'Wiesenbek Textil GmbH' }], lists: [{ link: 'invoice-customer', title: 'Invoices', how: 'went to', connection: 'erp' }] }])
    const [{ sources, kind }] = body.found
    expect(sources).toMatchObject([{ title: 'Accounts of the CRM', connection: 'crm', state: 'there', hasMore: false, rows: [[one.account_no, one.account_name, one.street, one.town, one.country, '12500']] }])
    expect(sources[0].columns.map(({ name }: { name: string }) => name)).toEqual(['account_no', 'account_name', 'street', 'town', 'country', 'credit_limit'])
    const list = await olga.ask('POST', `${FACTS}/things/${await thing(olga, 'Wiesenbek')}/records/${kind}/invoice-customer`)
    expect([list.status, list.body.title, list.body.state, list.body.hasMore]).toEqual([200, 'Invoices', 'there', false])
    expect(list.body.columns.map(({ name, reads, currency }: any) => [name, reads, currency])).toEqual([['invoice_no', 'text', null], ['customer_no', 'text', null], ['country', 'text', null], ['net_amount', 'amount', 'EUR'], ['state', 'text', null], ['due', 'text', null]])
    expect(list.body.rows.map(([no]: string[]) => Number(no)).toSorted()).toEqual(invoices.filter(({ customer_no: no }) => no === 4071).map(({ invoice_no: no }) => no).toSorted())
    expect((await olga.ask('POST', `${FACTS}/things/${await thing(olga, 'Wiesenbek')}/records/${kind}/no-such-list`)).status).toBe(404)
  })

  test('a name of two shows both and chooses none, and one that no system knows says so', async () => {
    const { body: { found } } = await records(olga, twins)
    expect([found[0].records.length, found[0].sources, found[0].lists]).toEqual([2, [], []])
    expect((await records(olga, 'Umbrella Holding AG')).body).toEqual({ found: [], closed: [] })
    // a thing of another kind is no customer
    expect((await records(olga, '45 days')).body).toEqual({ found: [], closed: [] })
  })

  test('what is looked for comes from the facts: the name, and the kind as the base calls it', async () => {
    const desk = program.runtime.recordsInDocuments
    const named: unknown[] = []
    const around = desk.around.bind(desk)
    desk.around = (area, asker, base, what) => { named.push(what); return around(area, asker, base, what) }
    try { await records(olga, twins) } finally { Reflect.deleteProperty(desk, 'around') }
    expect(named).toEqual([{ names: [twins], kind: 'Customer' }])
  })

  test('somebody who sees no customer hears nothing, a program cannot ask, and who may not read the base finds no address', async () => {
    expect((await records(kim, 'Wiesenbek Textil GmbH')).body).toEqual({ found: [], closed: [] })
    expect((await records(mia, 'Wiesenbek Textil GmbH')).body.found).toHaveLength(1)
    const secret = await thing(olga, 'Wiesenbek')
    const nobody = await asker(() => program, 'Nora', ['viewer'])
    expect((await nobody.ask('POST', `${FACTS}/things/${secret}/records`)).status).toBeGreaterThanOrEqual(403)
    expect((await olga.ask('POST', `${FACTS}/things/987654321/records`)).status).toBe(404)
  })

  test('the record of the area has the look, without the name of a customer', async () => {
    const lines = (await database("select details from area_events where type = 'base.records_seen'")).map(({ details }) => details)
    expect(lines).toContainEqual({ base: PAPERS_BASE, things: ['customer-papers/customer'], connections: ['crm'], list: null })
    expect(lines).toContainEqual({ base: PAPERS_BASE, things: ['customer-papers/customer'], connections: ['crm', 'erp'], list: 'invoice-customer' })
  })
})

describe('the same each time', () => {
  test('one question, asked ten times, has one answer', async () => {
    const [one] = world.papers.questions
    const answers = []
    for (let times = 0; times < 10; times++) answers.push((await askedBy(olga, one!.question)).text)
    expect([...new Set(answers)]).toHaveLength(1)
  })

  test('nothing of a customer stands in the database of the Runtime as somebody could read it, and nothing in its log', async () => {
    const rows = await database('select to_jsonb(r)::text as row from knowledge_document_records r union all select to_jsonb(k)::text from knowledge_record_kinds k union all select details::text from area_events')
    expect(rows.length).toBeGreaterThan(90)
    // a fraction of a second and an id can have the same four digits as a customer
    const text = JSON.stringify(rows).replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g, '')
    expect(world.papers.customers.filter(({ account_no: no, account_name: name }) => text.includes(no) || text.includes(name) || new RegExp(`(?<![0-9a-f])${Number(no.slice(2))}(?![0-9a-f])`).test(text))).toEqual([])
    expect(t.lines.map((line) => JSON.stringify(line)).filter((line) => world.papers.customers.some(({ account_no: no, account_name: name }) => line.includes(no) || line.includes(name)))).toEqual([])
  })
})

describe('an area without the part "across"', () => {
  /** What the model heard from one search, without the signs that are made anew each time. */
  const told = async (customer?: string): Promise<string> => {
    world.desk.script = ({ answers }) => (answers.length === 0 ? { tool: 'find-papers', input: { question: 'invoice due days', ...(customer !== undefined && { customer }) } } : answers.join('\n'))
    return (await askedBy(olga, 'When do they pay?')).text
  }

  test('has nothing of it: no address, no work, no question to a source, and the release says what is missing', async () => {
    expect(await told('C-004071')).toContain('Wiesenbek Textil GmbH')
    await program.stop()
    const settings = t.settings()
    program = await t.start({ fetch: world.desk.fetch, clock: papersClock(), env: world.env }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: area.features.filter((part) => part !== 'across') })) })
    const [found, asked] = ['select count(*)::int as n from knowledge_document_records', `select count(*)::int as n from run_events where type = 'database.asked'`]
    const before = [await database(found), await database(asked)]
    const { body: { things: [customer] } } = await olga.ask('GET', `/knowledge-bases/${PAPERS_BASE}/facts/things?search=Wiesenbek`)
    for (const [method, path] of [['GET', RECORDS], ['POST', RECORDS], ['GET', `${RECORDS}/names`], ['POST', `/knowledge-bases/${PAPERS_BASE}/facts/things/${customer.id}/records`]] as const) expect([path, (await olga.ask(method, path, path === RECORDS && method === 'POST' ? { package: 'customer-papers', thing: 'customer' } : undefined)).status]).toEqual([path, 404])
    // whoever asks for one customer hears why not, and without one the papers are found as by a search that knows nothing of customers
    expect(await told('C-004071')).toContain('questions over several sources are off in this area')
    const parts = jsonIn<SaidPart[]>(await told())!
    expect([parts.length, parts.flatMap(({ about }) => about)]).toEqual([8, []])
    expect([await database(found), await database(asked)]).toEqual(before)
  })
})

describe('an area in which every sentence needs a source', () => {
  test('a number that neither the paper nor the record says does not get to the person', async () => {
    const settings = t.settings()
    await program.stop()
    program = await t.start({ fetch: world.desk.fetch, clock: papersClock(), env: world.env }, {
      ...settings, areas: settings.areas.map((area) => ({ ...area, features: [...area.features, 'answer_sources'], content: { ...area.content, sources: { least: '1', below: 'person' } } })),
    })
    const LIMIT = "select a.account_no, a.account_name, a.credit_limit from account a where a.account_no = 'C-004071'"
    const [record, paper] = ['The credit limit of Wiesenbek Textil GmbH (C-004071) is 12500.00 EUR.', 'Wiesenbek Textil GmbH (C-004071) pays within 10 days.']
    // the model that looks for the sources says yes to each sentence, so only the program itself is left to find the wrong number
    const yes = { 'The credit limit': '["C-004071"', Wiesenbek: ['10 days', 'about Customer C-004071'] }
    for (const [says, became, state] of [[`${record} ${paper}`, 'enough', 'answered'], [record.replace('12500', '13500'), 'asks', 'waits'], [paper.replace('10', '14'), 'asks', 'waits'], [paper.replace('C-004071', 'C-004072'), 'asks', 'waits']] as const) {
      const does: Says[] = [{ tool: 'find-papers', input: { question: 'invoice due days payment', customer: 'C-004071' } }, { tool: 'ask-customers', input: { query: LIMIT } }, says]
      world.desk.script = ({ told, asked, answers }) => (asksForSources(told) ? verdictsFor(asked.at(-1)!, yes) : does[answers.length]!)
      const { run, state: isNow } = await olga.answer(await olga.begin('What is the credit limit of Wiesenbek Textil, and when do they pay?'), ['answered', 'waits', 'failed'], 40_000)
      const [checked] = await database(`select details->>'became' as became from run_events where run_id = '${run}' and type = 'sentences.checked'`)
      expect([says, checked, isNow]).toEqual([says, { became }, state])
    }
  })
})
