/**
 * A sales team works in HubSpot (ACT-7), through a whole program with the made-up HubSpot: a deal that was won becomes a product, a shared quote, a call and a
 * new stage; a table brings a thousand contacts up to date; a newsletter goes to exactly those whom somebody has seen; and a person is forgotten.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import { type AskedRuns, askedRuns, asksOperators } from './asked-runs.ts'
import type { TestBrowser } from './browser.ts'
import { back, CHANGED, doing, free, HAS_LEVEL, hub, HUB_KEY, hubFiles, hubLine, IS_OUT, NAME, NUMBER, READS, step, workflow } from './hubspot-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const NUMBER_IN_TEXT = { type: 'string', format: 'decimal' }
const SALE = { product: NAME, number: NAME, price: NUMBER_IN_TEXT, quantity: NUMBER_IN_TEXT, discount: NUMBER_IN_TEXT }
const FILES = hubFiles(
  ...READS,
  hub('deal', 'deal', 'read-deal', 'One deal', { takes: ['deal'] }),
  hub('product', 'make-product', 'make-product', 'Make a product', { takes: ['name', 'number', 'price'], undo: 'product-away', decides: back(['${run.caseId}'], { read: 'products', with: { number: '${input.number}' }, expect: 'len(${output}) > 0' }) }),
  hub('product', 'product-away', 'archive-product', 'Take the product away', { decides: free(['${input.product}'], { read: 'one-product', with: { product: '${input.product}' }, expect: 'false' }) }),
  hub('product', 'one-product', 'read-product', 'One product', { takes: ['product'] }),
  hub('quote', 'make-quote', 'make-quote-for-deal', 'Make a quote', { takes: ['deal', 'title', 'expiresOn', 'lines'], undo: 'quote-away', decides: back(['${run.caseId}'], { read: 'quotes', with: { deal: '${input.deal}' }, expect: 'len(${output}) > 0' }) }),
  hub('quote', 'quote-away', 'archive-quote', 'Take the quote away', { decides: free(['${input.quote}'], { read: 'one-quote', with: { quote: '${input.quote}' }, expect: 'false' }) }),
  hub('quote', 'one-quote', 'read-quote', 'One quote', { takes: ['quote'] }),
  hub('quote', 'share', 'share-quote', 'Share the quote', { takes: ['quote'], undo: 'take-back', decides: back(['${input.quote}'], { read: 'one-quote', with: { quote: '${input.quote}' }, expect: '${output.state} != "draft"' }) }),
  hub('quote', 'take-back', 'take-quote-back', 'Take the quote back', { decides: free(['${input.quote}'], { read: 'one-quote', with: { quote: '${input.quote}' }, expect: '${output.state} == "draft"' }) }),
  hub('call', 'call', 'write-down-call', 'Write a call down', { takes: ['contact', 'title', 'minutes'], undo: 'call-away', decides: back(['${run.caseId}'], { read: 'calls', with: { contact: '${input.contact}' }, expect: 'len(${output}) > 0' }) }),
  hub('call', 'one-call', 'read-event', 'One call', { takes: ['event'], values: { kind: 'call' } }),
  hub('call', 'call-away', 'delete-event', 'Take the call away', { takes: ['event'], values: { kind: 'call' }, decides: free(['${input.event}'], { read: 'one-call', with: { event: '${input.event}' }, expect: 'false' }) }),
  hub('deal', 'move', 'change-deal', 'Move the deal', { takes: ['deal', 'stage'], decides: free(['${run.caseId}'], { read: 'deal', with: { deal: '${input.deal}' }, expect: '${output.stage} == ${input.stage}' }) }),
  hub('contact', 'level', 'change-many', 'Bring contacts up to date', { takes: ['records'], values: { object: 'contacts' }, decides: free(['${run.caseId}'], HAS_LEVEL) }),
  hub('contact', 'level-again', 'change-many', 'The same once more', { takes: ['records'], values: { object: 'contacts' }, decides: free(['${run.caseId}', 'again'], HAS_LEVEL) }),
  hub('email', 'letter', 'send-marketing-email', 'Send the newsletter', { takes: ['email'], decides: free(['${run.caseId}'], IS_OUT) }),
  hub('contact', 'forget', 'forget-person', 'Forget somebody', { decides: free(['${input.contact}'], { read: 'last-changed', expect: 'false' }) }),
  workflow('won', 'A deal was won', '${input.number}', { deal: NUMBER, contact: NUMBER, ...SALE }, [
    doing('make-product', 'Make the product', { name: '${input.product}', number: '${input.number}', price: '${input.price}' }),
    doing('make-quote', 'Make the quote', { deal: '${input.deal}', title: 'Offer for ${input.product}', expiresOn: '2030-04-30', lines: [{ product: '${steps.make-product.output.product}', quantity: '${input.quantity}', discountPercent: '${input.discount}', taxRate: '101' }, { name: 'Setting up', quantity: '1.5', price: '80', taxRate: '101' }] }),
    doing('share', 'Share it', { quote: '${steps.make-quote.output.quote}' }),
    doing('call', 'Write the call down', { contact: '${input.contact}', title: 'Told them about the offer', minutes: 5 }),
    doing('move', 'Move the deal', { deal: '${input.deal}', stage: 'closedwon' }),
  ], { output: { quote: '${steps.make-quote.output.quote}', link: '${steps.share.output.link}', total: '${steps.share.output.total}' } }),
  workflow('up-to-date', 'Bring contacts up to date', '${input.name}', { name: NAME, records: CHANGED }, [
    doing('level', 'Change them', { records: '${input.records}' }),
    step('seen', 'Somebody looks', { kind: 'ask', to: 'role:operator', question: '${steps.level.output.refused} were refused. Once more?', form: [{ id: 'why', label: 'Why', kind: 'text', required: true, max_length: 200 }], deadline: '2d', stand_in: 'role:administrator' }),
    doing('level-again', 'And once more', { records: '${input.records}' }),
  ], { output: { first: '${steps.level.output}', again: '${steps.level-again.output}' } }),
  workflow('letter', 'Send a newsletter', '${input.name}', { name: NAME, email: NUMBER }, [doing('letter', 'Send it', { email: '${input.email}' })], { output: { sent: '${steps.letter.output}' } }),
  workflow('forget', 'Forget somebody', '${input.contact}', { contact: NUMBER }, [doing('forget', 'Forget them', { contact: '${input.contact}' })], { output: { did: '${steps.forget.output}' } }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A newsletter goes out', workflow: 'letter', input: { name: 'one', email: '1' }, must: true, expect: { actions: [{ action: 'letter', times: 1 }] } })],
)

let world: AccountsWorld
let otto: TestBrowser
let olivia: TestBrowser
let runs: AskedRuns
const there = () => world.apps.state('hubspot') as any
const order = async (command: string, input: object = {}): Promise<any> => world.apps.do('hubspot', command, input as never)
const contact = (mail: string): string => String(there().contacts.find((one: any) => one.email === mail).id)

beforeAll(async () => {
  // what is as private as forgetting somebody has to be named, so the area names what it allows
  const actions = ['read-deal', 'make-product', 'find-products', 'read-product', 'archive-product', 'make-quote-for-deal', 'find-quotes', 'read-quote', 'archive-quote', 'share-quote', 'take-quote-back', 'write-down-call', 'find-events', 'read-event', 'delete-event', 'change-deal', 'change-many', 'find-objects', 'send-marketing-email', 'read-marketing-email', 'forget-person']
  world = await AccountsWorld.open((_, apps) => hubLine(apps, { actions }), HUB_KEY)
  otto = (await world.openAs('otto', '/sign-in')).browser
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  runs = askedRuns(world, { otto, olivia })
  const release = await installedRelease(world.program, { files: packageOf(asksOperators(FILES)) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['won', 'up-to-date', 'letter', 'forget']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { hubspot: 'hubspot' } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

test('a deal that was won: the product, a quote whose link opens what somebody said yes to, a call, and the new stage', async () => {
  const deal = String(there().deals[0].id)
  // 7 × 249.50 = 1746.50, less 12.5 % = 1528.19, and 1.5 × 80 = 120.00: 1648.19 without tax, and 19 % on each line: 290.36 + 22.80
  const product = 'Zoë’s <b>Printer</b> 🖨'
  const run = await runs.start('won', { deal, contact: contact('kim@kunde.test'), product, number: 'Z-1', price: '249.50', quantity: '7', discount: '12.5' })
  const asked = await runs.waiting(run)
  expect(asked).toMatchObject({ state: 'open', action: 'share' })
  const facts = Object.fromEntries(asked.shows.facts.map(({ kind, value }: any) => [kind, value]))
  expect(facts).toMatchObject({ net: '1648.19 EUR', tax: '313.16 EUR', total: '1961.35 EUR' })
  expect(JSON.stringify(asked.shows)).toContain(product.replaceAll('"', '\\"'))
  // nobody outside sees it before the yes
  expect(there().quotes.map((one: any) => one.hs_status)).toEqual(['DRAFT'])
  expect(there().deals[0].dealstage).not.toBe('closedwon')
  await runs.decide(asked.id, 'yes')
  const { quote, link, total } = await runs.over(run)

  expect(total).toBe('1961.35')
  const page = await (await fetch(link.replace(/^https:\/\//, `${world.apps.url}/`))).text()
  for (const words of ['1961.35 EUR', '1648.19 EUR', '313.16 EUR', 'Setting up', 'Zoë’s &lt;b>Printer&lt;/b> 🖨']) expect(page).toContain(words)
  expect(there().quotes.map((one: any) => [String(one.id), one.hs_status])).toEqual([[quote, 'APPROVAL_NOT_NEEDED']])
  expect(there().calls.map((one: any) => one.hs_call_title)).toEqual(['Told them about the offer'])
  expect(there().deals[0].dealstage).toBe('closedwon')
}, 60_000)

test('a thousand contacts from a table: seven are wrong and are named with their field, and the same step once more sends only those', async () => {
  const { contacts } = await order('people', { count: 1_000, list: '11', wantsMail: true })
  // four want a level that there is not, and three are nobody in HubSpot
  const [odd, lost] = [new Set([3, 77, 555, 999]), new Set([140, 556, 780])]
  const records = contacts.map((record: string, at: number) => ({ record: lost.has(at) ? `9000000${at}` : record, values: [{ field: 'contract_level', value: odd.has(at) ? 'platinum' : 'gold' }] }))
  await order('requests', { again: true })
  const run = await runs.start('up-to-date', { name: 'table 7', records })
  const question = await runs.waiting(run, 'question')
  expect(question.text).toContain('4 were refused')
  expect((await world.ask(otto, 'POST', `${AREA}/questions/${question.id}/answer`, { answer: { why: 'To see that only these go out' } })).status).toBe(200)
  const { first, again } = await runs.over(run)
  for (const answer of [first, again]) {
    expect([answer.changed, answer.refused, answer.notFound, answer.notSent]).toEqual([993, 4, 3, 0])
    expect(answer.left.map(({ place, state, field }: any) => [place - 1, state, field])).toEqual([[3, 'refused', 'contract_level'], [77, 'refused', 'contract_level'], [140, 'not_found', null], [555, 'refused', 'contract_level'], [556, 'not_found', null], [780, 'not_found', null], [999, 'refused', 'contract_level']])
  }
  const { requests, twice } = await order('requests')
  const updates = Object.entries<number>(requests).filter(([path]) => path.includes('batch/update')).reduce((all, [, count]) => all + count, 0)
  // ten for the thousand, and one more for the three that HubSpot itself did not find. What the program sees by itself is not sent at all
  expect([updates, twice]).toEqual([11, 0])
  expect(there().contacts.filter((one: any) => one.contract_level === 'gold').length).toBeGreaterThanOrEqual(993)
}, 60_000)

test('a newsletter goes to exactly those whom somebody has seen: when one says no in between, a person is asked again', async () => {
  // the thousand of the test before read it too, and the approval names all of them
  const email = '60000000001'
  const run = await runs.start('letter', { name: 'April', email })
  const asked = await runs.waiting(run)
  const before = asked.shows.people as number
  expect(before).toBeGreaterThan(900)
  await order('consent', { email: 'person-5@many.test', says: 'no' })
  await runs.decide(asked.id, 'yes')
  const anew = await runs.waiting(run, 'approval', asked.id)
  expect(anew.shows.people).toBe(before - 1)
  expect(there().sent).toEqual([])
  await runs.decide(anew.id, 'yes')
  const { sent } = await runs.over(run)
  expect(sent.people).toBe(before - 1)
  const to = there().sent.map((one: any) => one.to)
  expect([to.length, new Set(to).size, to.includes('person-5@many.test')]).toEqual([before - 1, before - 1, false])
}, 60_000)

test('a person is forgotten only when a second person says yes, and nothing here says who it was', async () => {
  const mail = 'otto@northwind.test'
  const id = contact(mail)
  const run = await runs.start('forget', { contact: id })
  const asked = await runs.waiting(run)
  expect(asked).toMatchObject({ state: 'open', action: 'forget' })
  // whoever has started it cannot say yes, although the package asks nobody
  const own = await world.ask(otto, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })
  expect(own.body.outcome).not.toBe('taken')
  expect(contact(mail)).toBe(id)
  await runs.decide(asked.id, 'yes')
  await runs.over(run)
  expect(JSON.stringify(there())).not.toContain(mail)
  // the approval, the record of the run and the attempt know the number, and nothing else about the person
  const told = JSON.stringify([asked, await runs.runOf(run), (await world.ask(otto, 'GET', `${AREA}/runs/${run}/events?after=0&limit=200`)).body, (await world.ask(olivia, 'GET', `${AREA}/approvals/${asked.id}`)).body, await world.t.owner`select * from action_attempts where run_id = ${run}`])
  expect(told).toContain(id)
  for (const known of [mail, 'Northwind', 'northwind']) expect(told).not.toContain(known)
}, 60_000)

test('somebody presses Stop while a quote waits for the yes: the customer sees nothing until it goes on', async () => {
  const { id: deal } = there().deals[0]
  const run = await runs.start('won', { deal: String(deal), contact: contact('kim@kunde.test'), product: 'Toner', number: 'Z-2', price: '10', quantity: '1', discount: '0' })
  const asked = await runs.waiting(run)
  const stop = (await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at it' })).body.stop.stopId as string
  expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })).body.outcome).toBe('refused')
  await Bun.sleep(1_000)
  const shared = () => there().quotes.filter((one: any) => one.hs_status !== 'DRAFT').length
  const before = shared()
  expect((await world.ask(otto, 'DELETE', `${AREA}/stops/${stop}`, { reason: 'It is well' })).status).toBe(204)
  await runs.decide(asked.id, 'yes')
  await runs.over(run)
  await until('the second quote is shared', async () => shared() === before + 1, 10_000)
}, 60_000)
