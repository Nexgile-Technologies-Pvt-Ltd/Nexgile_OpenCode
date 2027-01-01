/**
 * A long conversation in the whole program (#1987), over HTTP, with the real gateway, approvals, ledger, record and engine: what the agent still
 * knows, who reads and corrects the summary, and what is left after the days of the area. What fits into the model and what happens when
 * something fails is tested in packages/agent-runtime/src/conversations.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, Talker, type Took, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(90_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let mia: Talker
let tom: Talker
let lena: Talker
let olga: Talker
let rita: Talker

beforeAll(async () => {
  const conversations = (rest: string) => `    conversations: { textsFor: [builder]${rest} }\n`
  t = await createInstallation((text) => world.settings(text).replace('  finance:\n', `  finance:\n${conversations(', messageDays: 30, summaryDays: 60')}`).replace('  sales:\n', `  sales:\n${conversations('')}`))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[mia, tom, lena, olga, rita] = await Promise.all([talker('Mia', 'employee'), talker('Tom', 'employee'), talker('Lena', 'finance-lead'), talker('Olga', 'operator'), talker('Rita', 'builder')])
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  says(() => 'Noted.')
})

/** What the agent says, and beside it the model that writes the summary: one line for each message that begins with "Keep". */
function says(answers: (heard: Heard) => Says, writes = (heard: Heard): Says => [...heard.asked[0]!.matchAll(/source="message (\d+) of the person">\n(Keep [^\n]*)/g)].map(([, number, line]) => `- ${line} (message ${number})`).join('\n') || 'NOTHING'): void {
  world.heard.length = 0
  world.script = (heard) => (heard.isSummary ? writes(heard) : answers(heard))
}
/** What the agent has heard before the last message. */
const before = (): string => world.heard.findLast(({ isSummary }) => !isSummary)!.asked[0]!
async function talk(talker: Talker, first: Took, texts: readonly string[]): Promise<Took> {
  let last = first
  for (const text of texts) {
    last = await talker.send(first, text)
    expect((await talker.answer(last)).state).toBe('answered')
  }
  return last
}
const some = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, index) => `Go on with number ${from + index}`)
/** As if everything until now had happened so many days ago. */
const daysAgo = async (days: number, { conversation }: Took): Promise<void> => {
  // an answer is there a moment before its run is over
  await until('the runs are over', async () => (await t.owner`select 1 from runs where ended_at is null and id in (select run_id from conversation_turns where conversation_id = ${conversation})`).length === 0)
  const ago = `interval '${days} days'`
  await t.owner.unsafe(`update runs set created_at = created_at - ${ago}, started_at = started_at - ${ago}, ended_at = ended_at - ${ago} where id in (select run_id from conversation_turns where conversation_id = '${conversation}')`)
  await t.owner.unsafe(`update conversation_turns set said_at = said_at - ${ago}, answered_at = answered_at - ${ago} where conversation_id = '${conversation}'`)
  await t.owner.unsafe(`update conversations set created_at = created_at - ${ago}, last_at = last_at - ${ago} where id = '${conversation}'`)
}
const allTables = async (words: string): Promise<string[]> => {
  const tables = (await t.owner`select table_schema || '"."' || table_name as name from information_schema.tables where table_schema in ('public', 'agent_engine', 'agent_engine_dbos') and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  const found: string[] = []
  for (const { name } of tables) if (((await t.owner.unsafe(`select count(*)::int as n from "${name}" t where t::text ilike '%${words}%'`)) as [{ n: number }])[0].n > 0) found.push(name)
  return found
}
const areaEvents = async (type: string) => [...((await t.owner`select details, actor_kind as "actorKind", actor_id as "actorId" from area_events where area_id = 'finance' and type = ${type} order by number`) as Array<{ details: Record<string, any>; actorKind: string; actorId: string | null }>)]

describe('thirty messages about three invoices', () => {
  test('and the agent still knows what was decided about the first one: from the record, not from a model', async () => {
    const book = (invoiceId: string, amount: string, tool = 'book-refund'): Says => ({ tool, input: { invoiceId, amount } })
    says(({ answers }) => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'INV-1 is paid [source 1].'))
    const first = await mia.begin('Keep in mind: INV-1 is about 120.00 EUR')
    await mia.answer(first)
    // the finance lead says no to the large one, and Mia agrees to a small one herself
    says(({ answers }) => (answers.length === 0 ? book('INV-2', '900.00', 'book-large-refund') : 'It was refused.'))
    const large = await mia.send(first, 'Pay back 900 for INV-2')
    const ofLarge = (await mia.answer(large, ['waits'])).parts.find(({ kind }: { kind: string }) => kind === 'approval').id
    expect((await lena.ask('POST', `/approvals/${ofLarge}/decide`, { answer: 'no', reason: 'Nobody has agreed to this.' })).body.outcome).toBe('taken')
    await mia.answer(large)
    says(({ answers }) => (answers.length === 0 ? book('INV-1', '120.00') : 'It is booked.'))
    const small = await mia.send(first, 'Pay back INV-1')
    const ofSmall = (await mia.answer(small, ['waits'])).parts.find(({ kind }: { kind: string }) => kind === 'approval').id
    expect((await mia.ask('POST', `/approvals/${ofSmall}/decide`, { answer: 'yes' })).body.outcome).toBe('taken')
    await mia.answer(small)

    says(() => 'Noted.')
    const last = await talk(mia, first, [...some(4, 30), 'What did we decide about the first one?'])
    const heard = before()
    expect(heard).toContain('- Keep in mind: INV-1 is about 120.00 EUR (message 1)')
    expect(heard).toMatch(/\n- 2: book-large-refund \([^\n]*900\.00[^\n]*INV-2\): a person has refused it\.\n/)
    expect(heard).toMatch(/\n- 3: book-refund \([^\n]*120\.00[^\n]*INV-1\): it was done\.\n/)
    expect(world.refunds).toHaveLength(1)

    // the person reads the same
    const { body: summary } = await mia.ask('GET', `/conversations/${first.conversation}/summary`)
    expect(summary).toMatchObject({ by: 'agent', isReadable: true, isNewest: true, text: '- Keep in mind: INV-1 is about 120.00 EUR (message 1)', acts: expect.arrayContaining([expect.objectContaining({ turn: 2, action: 'book-large-refund', state: 'refused' }), expect.objectContaining({ turn: 3, action: 'book-refund', title: 'Book a refund', state: 'done' })]) })
    expect(summary.earlier.length).toBe(summary.number - 1)
    const { body: page } = await mia.ask('GET', `/conversations/${first.conversation}/messages?limit=2`)
    expect(page).toMatchObject({ deleted: 0, summary: { number: summary.number, messages: summary.messages, upTo: summary.upTo, by: 'agent', isCorrected: false } })
    // the event of the run names it, and holds none of its words
    const { body: told } = await olga.ask('GET', `/runs/${last.run}/events`)
    expect(told.events.map(({ event }: any) => event).filter(({ type }: { type: string }) => type === 'conversation.heard')).toMatchObject([{ turn: 31, summary: { number: summary.number }, leftOut: null, noSummary: null }])
    expect(JSON.stringify([told, (await olga.ask('GET', `/runs/${last.run}/export`)).body])).not.toContain('Keep in mind')
  })
})

describe('the summary', () => {
  const SECRET = 'MARKER-minutes'
  let first: Took

  beforeAll(async () => {
    says(() => 'Noted.')
    first = await tom.begin(`Keep ${SECRET} with 4111 1111 1111 1111`)
    await tom.answer(first)
    await talk(tom, first, some(2, 13))
  })

  test('is read and corrected by the person alone, and the next message goes on from it', async () => {
    const path = `/conversations/${first.conversation}/summary`
    for (const [method, body] of [['GET', undefined], ['PUT', { text: '- Mine', instead: 1 }]] as const) {
      for (const other of [mia, lena, olga, rita]) {
        const [theirs, none] = [await other.ask(method, path, body), await other.ask(method, `/conversations/${crypto.randomUUID()}/summary`, body)]
        expect([method, theirs.status, theirs.body.error.message]).toEqual([method, 404, none.body.error.message])
      }
    }
    const { body: summary } = await tom.ask('GET', path)
    expect(summary).toMatchObject({ number: 1, messages: 4, upTo: 4, text: expect.stringContaining(`Keep ${SECRET} with 4111111111111111`), earlier: [] })
    for (const wrong of [{}, { text: '- x' }, { text: 7, instead: 1 }, { text: '- x', instead: 0 }, { text: '- x', instead: 1, more: 1 }]) expect((await tom.ask('PUT', path, wrong)).status).toBe(400)
    expect((await tom.ask('PUT', path, { text: 'x'.repeat(30_000), instead: 1 })).body.error).toMatchObject({ code: 'bad_request', reason: 'too_long' })
    expect((await tom.ask('PUT', path, { text: '- x', instead: 7 })).body.error).toMatchObject({ code: 'not_found', reason: 'no_such_summary' })
    expect((await tom.ask('GET', `${path}?number=7`)).body.error).toMatchObject({ code: 'not_found', reason: 'no_such_summary' })

    const { status, body: corrected } = await tom.ask('PUT', path, { text: '- We speak only about the lamp (message 1)', instead: 1 })
    expect([status, corrected]).toEqual([200, { number: 2, messages: 4, upTo: 4, by: 'person', isCorrected: true, at: expect.any(String) }])
    expect((await tom.ask('PUT', path, { text: '- Another one', instead: 1 })).body.error).toMatchObject({ code: 'conflict', reason: 'summary_changed' })
    says(() => 'Noted.')
    const next = await talk(tom, first, ['And now?'])
    expect(before()).toContain('- We speak only about the lamp (message 1)')
    expect(before()).not.toContain(`Keep ${SECRET}`)
    // the record shows both, and the one before can still be read
    const [event] = await areaEvents('conversation.summary_corrected')
    expect(event).toMatchObject({ actorKind: 'person', actorId: tom.who.id, details: { conversation: first.conversation, summary: { number: 2 }, instead: { number: 1 } } })
    const { body: told } = await olga.ask('GET', `/runs/${next.run}/events`)
    expect(told.events.map(({ event: one }: any) => one).find(({ type }: { type: string }) => type === 'conversation.heard').summary).toMatchObject({ number: 2, digest: event!.details.summary.digest, isCorrected: true })
    expect((await tom.ask('GET', `${path}?number=1`)).body).toMatchObject({ number: 1, isNewest: false, by: 'agent' })
  })

  test('stands in the file that the person takes along', async () => {
    const { body: file } = await tom.ask('GET', `/conversations/${first.conversation}/export`)
    expect(file.summary).toMatchObject({ number: 2, by: 'person', text: '- We speak only about the lamp (message 1)' })
    expect(Object.keys(file)).not.toContain('deleted')
    expect((await tom.ask('GET', `/conversations/${first.conversation}/export?format=markdown&language=de`)).body).toContain('## Was der Agent von den Nachrichten bis Nummer 4 erfährt\n\n> - We speak only about the lamp (message 1)')
  })

  test('is read by others only where the settings name their role, without what the area hides, and each look stands in the record', async () => {
    const path = `/all-conversations/${first.conversation}/summary`
    for (const other of [olga, lena, mia]) expect((await other.ask('GET', path)).status).toBe(403)
    const looks = (await areaEvents('conversation.read')).length
    const { body } = await rita.ask('GET', `${path}?number=1`)
    expect(body.text).toMatch(new RegExp(`Keep ${SECRET} with \\[card 1 [a-z]{5}\\]`))
    expect(withoutIds(body)).not.toContain('4111')
    expect((await areaEvents('conversation.read')).slice(looks)).toMatchObject([{ actorId: rita.who.id, details: { conversation: first.conversation, person: tom.who.id, summary: 1 } }])
    expect((await rita.ask('GET', `${path}?number=9`)).body.error.reason).toBe('no_such_summary')
    expect((await rita.ask('GET', `/all-conversations/${crypto.randomUUID()}/summary`)).status).toBe(404)
    const elsewhere = new Talker(() => program, await addPerson(program, 'Sam', { sales: ['builder'] }), 'sales')
    expect((await elsewhere.ask('GET', path)).status).toBe(404)
  })

  test('stands in no table, no line of the log and no address in the clear', async () => {
    expect((await allTables(SECRET)).filter((name) => !name.startsWith('agent_engine'))).toEqual([])
    for (const card of ['4111111111111111', '4111 1111']) expect(await allTables(card)).toEqual([])
    expect(JSON.stringify(t.lines)).not.toMatch(new RegExp(`${SECRET}|4111 ?1111|the lamp`))
  })

  test('of a conversation that is deleted is gone too', async () => {
    expect((await tom.ask('DELETE', `/conversations/${first.conversation}`)).status).toBe(204)
    expect((await tom.ask('GET', `/conversations/${first.conversation}/summary`)).status).toBe(404)
    expect((await rita.ask('GET', `/all-conversations/${first.conversation}/summary`)).status).toBe(404)
    expect(await t.owner`select 1 from conversation_summaries where conversation_id = ${first.conversation}`).toHaveLength(0)
    expect(await allTables(SECRET)).toEqual([])
  })
})

describe('after the days of the area', () => {
  test('the messages go within an hour, the summary stays, and what rests on them can still be done', async () => {
    says(({ answers }) => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-2' } } : 'MARKER-old: INV-2 is open [source 1].'))
    const first = await mia.begin('Keep MARKER-new: we look at INV-2')
    await mia.answer(first)
    says(() => 'Noted.')
    const eight = await talk(mia, first, some(2, 8))
    await daysAgo(40, first)
    const last = await talk(mia, first, some(9, 14))
    const { deleteOldMessages } = program.runtime.conversations
    // the answer is there a moment before its run is over, and nothing of a conversation goes while somebody works on it
    let gone = { messages: 0, summaries: 0 }
    await until('nobody works on it', async () => (gone = await deleteOldMessages.call(program.runtime.conversations, 'finance')).messages > 0)
    expect(gone).toEqual({ messages: 8, summaries: 0 })
    expect(await allTables('MARKER-old')).toEqual([])
    expect(await areaEvents('conversation.messages_deleted')).toMatchObject([{ actorKind: 'system', details: { conversation: first.conversation, person: mia.who.id, messages: 8, first: 1, last: 8 } }])
    const { body: page } = await mia.ask('GET', `/conversations/${first.conversation}/messages`)
    expect(page).toMatchObject({ deleted: 8, hasEarlier: false, summary: { number: 1 } })
    expect(page.messages[0]).toMatchObject({ turn: 9, role: 'person' })
    expect((await mia.ask('GET', `/conversations/${first.conversation}/export`)).body).toMatchObject({ deleted: 8, conversation: { title: null } })

    // its run says that its data is deleted, and its record still holds
    expect((await olga.ask('GET', `/runs/${first.run}`)).body).toMatchObject({ values: 'deleted', state: 'done' })
    expect((await olga.ask('GET', `/runs/${first.run}/check`)).body).toMatchObject({ problem: null, isDeleted: false })
    expect((await olga.ask('GET', `/runs/${eight.run}`)).body).toMatchObject({ values: 'deleted' })
    expect((await olga.ask('GET', `/runs/${last.run}`)).body).toMatchObject({ values: 'conversation' })

    // the agent goes on from the summary. What was read for a deleted answer holds back no action
    const refunds = world.refunds.length
    says(({ answers }) => (answers.length === 0 ? { tool: 'book-refund', input: { invoiceId: 'INV-2', amount: '80.00' } } : 'It is booked.'))
    const pay = await mia.send(first, 'Then pay it back')
    const approval = (await mia.answer(pay, ['waits'])).parts.find(({ kind }: { kind: string }) => kind === 'approval').id
    expect(before()).toContain('Keep MARKER-new: we look at INV-2 (message 1)')
    // nothing goes while an answer waits for a person
    await t.owner`update conversation_turns set said_at = said_at - interval '40 days', answered_at = answered_at - interval '40 days' where conversation_id = ${first.conversation}`
    expect(await deleteOldMessages.call(program.runtime.conversations, 'finance')).toEqual({ messages: 0, summaries: 0 })
    expect((await mia.ask('POST', `/approvals/${approval}/decide`, { answer: 'yes' })).body.outcome).toBe('taken')
    expect(wordsOf(await mia.answer(pay))).toBe('It is booked.')
    expect(world.refunds).toHaveLength(refunds + 1)
  })

  test('they go in the same way when nobody needs the area any more and the settings do not name it', async () => {
    says(() => 'MARKER-closed: noted.')
    const said = await mia.begin('We look at INV-3')
    await mia.answer(said)
    await daysAgo(40, said)
    await t.owner`update runs set ended_at = now() where area_id = 'finance' and ended_at is null`
    await program.stop()
    program = await t.start({ fetch: world.fetch }, t.settings((text) => text.replace(/^ {2}finance:\n[\s\S]*?(?=^ {2}sales:)/m, '').replace('    finance: { main:', '    sales: { main:')))
    expect(await t.owner`select settings ->> 'messageDays' as days, closed_at is not null as "isClosed" from areas where id = 'finance'`).toEqual([{ days: '30', isClosed: true }] as never)
    const left = () => t.owner`select 1 from conversation_turns where conversation_id = ${said.conversation}`
    expect(await left()).toHaveLength(1)
    await until('they are gone', async () => (await program.runtime.conversations.deleteOldMessages('finance'), (await left()).length === 0))
    expect(await allTables('MARKER-closed')).toEqual([])
  })
})
