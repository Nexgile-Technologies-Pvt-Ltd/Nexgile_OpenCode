/** The runs of `nexgile-agents dev` (ADK-3): what stands in the terminal, and what a person types there. With the refund example, a made-up model and a made-up finance system. */
import { keyOfSecret, signatureOf } from '@nexgile/agent-runtime/triggers'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CTRL_C, CTRL_D } from '../../../../infra/dev/terminal.ts'
import { comeIn, devFolders, type DevFolders } from './dev-command.ts'
import { change, openShop, type Shop } from './dev-shop.ts'

const LINK = /^Open (http:\/\/\S+)$/
const READY = /^A saved file is in use for the next run\. Ctrl\+C ends everything\.$/
/** The place where the person types, with nothing after it. */
const IDLE = /^> $/

let folders: DevFolders
let finance: Shop

beforeAll(async () => {
  folders = await devFolders()
  finance = await openShop()
}, 30_000)
afterAll(async () => {
  await finance?.close()
  await folders?.remove()
})

// an answer that nobody asked for is not for the next test
beforeEach(() => finance.vendors.reset())

const shop = (name: string): string => finance.fill(join(folders.root, name))
const reads = (amount: string): void => finance.reads(amount)

describe.skipIf(process.platform === 'win32')('at a terminal', () => {
  test('a person starts a run with a test, says no and why, fills in a form, starts the same again and says yes', async () => {
    const dev = folders.atTerminal(shop('shop'))
    await dev.line(READY)
    await dev.line(IDLE)
    dev.type('run')
    await dev.line(/^Which one\? Type run large-refund-refused, or run small-refund\.$/)
    dev.type('run large')
    await dev.line(/^There is no test large\. Those of workflows are the tests large-refund-refused, small-refund\.$/)

    reads('900.00')
    dev.type('run large-refund-refused')
    await dev.line(/^INV-2: refund begins with \{"invoiceId":"INV-2","letter":"The sofa .*\}$/)
    await dev.line(/^INV-2 read-letter: made-up answered, 1,000 tokens in and 25 out, 0\.001125 USD$/)
    await dev.line(/^INV-2 read-letter: done: \{"amount":"900\.00","reason":"late"\}$/)
    await dev.line(/^INV-2 invoice: read get-invoice with \{"invoiceId":"INV-2"\}$/)
    await dev.line(/^INV-2 invoice: done: \{.*"status":"paid"\}$/)
    await dev.line(/^INV-2 decide: the rule refund-allowed says with the row paid: \{"allowed":true,.*\}$/)
    await dev.line(/^INV-2 book: action book-refund with \{.*"amount":"900\.00".*\}$/)
    await dev.line(/^INV-2 book: waits for a yes of finance-lead: Book a refund$/)
    await dev.line(/^ {2}invoiceId: INV-2\n {2}amount: 900\.00\n {2}A person decides, because .* > 500\n {2}It takes 900(?:\.00)? of 5000(?:\.00)? EUR for each day, and 5000(?:\.00)? is left$/)
    // whoever started it may not say yes
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('perhaps')
    await dev.line(/^Type yes, or no and why\. An empty line leaves it open\.$/)
    dev.type('no')
    await dev.line(/^Say why after the no, such as: no the delay was agreed$/)
    dev.type('no, the delay was agreed')
    await dev.line(/^INV-2 book: Colleague said no: the delay was agreed$/)
    await dev.line(/^INV-2 ask-finance: The refund for invoice INV-2 was not booked\. What happens now\?$/)
    await dev.line(/^Developer, note\? $/)
    dev.type('We told the customer why.')
    await dev.line(/^INV-2 ask-finance: Developer answered \{"note":"We told the customer why\."\}$/)
    await dev.line(/^INV-2: failed, after \d+\.\d s, 0\.001125 USD: A person said no: "the delay was agreed"\.$/)
    expect(finance.booked.size).toBe(0)

    // the same case again, and "run" alone is the one of before
    reads('900.00')
    await dev.line(IDLE)
    dev.type('run')
    await dev.line(/^Colleague, yes or no\? $/)
    // left open, and asked again
    dev.type('')
    await dev.line(/^It stays open\. "answer" asks again, and the Console has it too\.$/)
    await dev.line(IDLE)
    dev.type('answer')
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('yes')
    await dev.line(/^INV-2 book: Colleague said yes$/)
    await dev.line(/^INV-2 book: done: \{"refundId":"R-1"\}$/)
    await dev.line(/^INV-2: done, after \d+\.\d s, 0\.001125 USD: \{"refundId":"R-1"\}$/)
    expect([...finance.booked.values()]).toEqual([{ refundId: 'R-1', invoiceId: 'INV-2', amount: '900.00', status: 'booked' }])
    dev.type('answer')
    await dev.line(/^Nothing waits for a person\.$/)
    dev.type('what?')
    await dev.line(/^Type "run <test>" to start a run/)

    dev.press(CTRL_C)
    await dev.line(/^Stopping \.\.\.$/)
    await dev.line(/^Everything is stopped\./)
    expect(await dev.ended).toBe(0)
  }, 60_000)

  test('an action that needs two people: the first yes is told with what is missing, and the second one is told once', async () => {
    const folder = shop('two-people')
    change(join(folder, 'ontology/actions/book-refund.yaml'), 'approval: {', 'approval: { people: 2,')
    reads('900.00')
    const dev = folders.atTerminal(folder, ['--run', 'large-refund-refused'])
    await dev.line(/^ {2}It needs the yes of 2 people$/)
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('yes')
    await dev.line(/^INV-2 book: Colleague said yes, and one more person has to$/)
    await dev.line(/^Second colleague, yes or no\? $/)
    dev.type('yes')
    await dev.line(/^INV-2 book: Colleague and Second colleague said yes$/)
    await dev.line(/^INV-2: done, after /)
    expect(dev.read().match(/said yes/g)).toHaveLength(2)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)
  }, 60_000)

  test('a file is given by its path, and one that the form does not take is asked for again', async () => {
    const folder = shop('with-a-file')
    change(join(folder, 'workflows/refund.yaml'), 'form:\n', 'form:\n                    - { id: letter, label: The letter, kind: file, required: true, types: [application/pdf] }\n')
    change(join(folder, 'tests/large-refund-refused.yaml'), 'value: { ', 'value: { letter: { name: letter.pdf }, ')
    const letter = join(folders.root, 'The letter.pdf')
    writeFileSync(letter, 'The sofa came late.')
    reads('900.00')
    const dev = folders.atTerminal(folder, ['--run', 'large-refund-refused'])
    const link = (await dev.line(LINK))[1]!
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('no: the delay was agreed')
    await dev.line(/^Developer, letter\? Type the path of a file, such as \.\/letter\.pdf\. $/)
    dev.type(join(folder, 'agent-package.yaml'))
    await dev.line(/^This question does not take such a file, only application\/pdf\.$/)
    dev.type(letter.replace(' ', '\\ '))
    await dev.line(/^Developer, note\? $/)
    dev.type('It is here.')
    const [, id] = await dev.line(/^INV-2 ask-finance: Developer answered \{"letter":"(file-[\da-f-]+)","note":"It is here\."\}$/)
    await dev.line(/^INV-2: failed, after /)
    const developer = await comeIn(link, 'developer@localhost')
    expect((await developer.call('GET', `/files/${id}`)).body).toMatchObject({ name: 'The letter.pdf', type: 'application/pdf', size: 19 })
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)
  }, 60_000)

  test('what somebody answers in the Console is not asked any more; a run of before goes on, and what was typed so far stays', async () => {
    const folder = shop('two-doors')
    const options = ['--run', 'large-refund-refused']
    reads('900.00')
    const dev = folders.atTerminal(folder, options)
    const link = (await dev.line(LINK))[1]!
    await dev.line(/^Colleague, yes or no\? $/)
    dev.press('ye')
    await dev.line(/^Colleague, yes or no\? ye$/)
    const colleague = await comeIn(link, 'colleague@localhost')
    const [entry] = (await colleague.call('GET', '/inbox')).body.entries
    expect((await colleague.call('POST', `/approvals/${entry.id}/decide`, { answer: 'no', reason: 'From the page' })).body.outcome).toBe('taken')
    await dev.line(/^INV-2 book: Colleague said no: From the page$/)
    await dev.line(/^Developer, note\? ye$/)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)

    const again = folders.atTerminal(folder)
    await again.line(/^One run of before goes on: INV-2$/)
    // what happened before is no news
    await again.line(/^Developer, note\? $/)
    expect(again.read()).not.toContain('refund begins with')
    again.type('Done.')
    // for how long it ran, this command does not know
    await again.line(/^INV-2: failed, [\d.]+ USD: /)
    await again.line(IDLE)
    again.press(CTRL_D)
    expect(await again.ended).toBe(0)
  }, 60_000)
})

test('--run starts a run at once and after each change, but not with a mistake; without a terminal nobody is asked, and runs of others are shown too', async () => {
  const folder = shop('pipe')
  // an invoice is paid back once, however many runs there are. Here each run does it anew, and the package is warned of that
  change(join(folder, 'ontology/actions/book-refund.yaml'), 'key: ["${input.invoiceId}"]', 'key: ["${run.caseId}", "${input.invoiceId}"]')
  reads('120.00')
  const dev = folders.start(folder, ['--run', 'small-refund'])
  const link = (await dev.line(LINK))[1]!
  await dev.line(/^INV-1: done, after /)
  const agent = join(folder, 'agents/letter-reader.yaml')
  reads('121.00')
  change(agent, 'max_tool_calls: 5', 'max_tool_calls: 4')
  await dev.line(/^refund 1\.0\.0-dev\.\d+ is active, after /)
  await dev.line(/^INV-1 book: action book-refund with \{.*"amount":"121\.00".*\}$/)
  await dev.line(/^INV-1: done, after /)
  const asked = finance.vendors.seen.length
  change(agent, 'max_tool_calls: 4', 'most_tool_calls: 4')
  await dev.line(/^1 error, 1 warning\. New runs still take refund /)

  reads('950.00')
  const developer = await comeIn(link, 'developer@localhost')
  expect((await developer.call('POST', '/workflows/refund/runs', { input: { invoiceId: 'INV-9', letter: 'Late.' } })).status).toBe(201)
  await dev.line(/^INV-9 book: waits for a yes of finance-lead: Book a refund$/)
  // the run with the mistake would have asked the model too
  expect(finance.vendors.seen.length).toBe(asked + 1)
  expect(dev.read()).not.toContain('yes or no?')
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
}, 60_000)

test('an event of another system starts a run, signed with the secret that the settings of the folder name', async () => {
  const folder = shop('event')
  change(join(folder, 'workflows/refund.yaml'), 'triggers:\n', 'triggers:\n  - { id: letter-came, kind: event, proof: signature }\n')
  change(join(folder, '.nexgile-dev.yaml'), 'connections:', 'events: { refund.refund.letter-came: { secret: { env: SHOP_EVENTS } } }\nconnections:')
  reads('120.00')
  const secret = `whsec_${randomBytes(32).toString('base64')}`
  const dev = folders.start(folder, [], { SHOP_EVENTS: secret })
  const link = (await dev.line(LINK))[1]!
  const body = JSON.stringify({ invoiceId: 'INV-1', letter: 'Please.', shop: 'not asked for' })
  const send = (key: string) => {
    const [id, timestamp] = ['event-1', String(Math.floor(Date.now() / 1000))]
    const signature = signatureOf(keyOfSecret(key)!, { id, timestamp, body: Buffer.from(body) })
    return Bun.fetch(new URL('/api/v1/events/development.refund.refund.letter-came', link), { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature }, body })
  }
  expect((await send(`whsec_${randomBytes(32).toString('base64')}`)).status).toBe(401)
  expect((await send(secret)).status).toBe(202)
  await dev.line(/^INV-1: refund begins with \{"invoiceId":"INV-1","letter":"Please\."\}$/)
  await dev.line(/^INV-1: done, after /)
  expect(dev.read()).not.toContain(secret)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
}, 60_000)

test('a run that cannot begin says why, with the field of the test', async () => {
  const folder = shop('wrong')
  // the check of a package does not compare the input of a test with the workflow
  change(join(folder, 'tests/small-refund.yaml'), 'invoiceId: INV-1\n  letter', 'invoice: INV-1\n  letter')
  const dev = folders.start(folder, ['--run', 'small-refund'])
  const [line] = await dev.line(/^(?:Nothing was started\..*|.*tests\/small-refund\.yaml.*)$/)
  expect(line).toContain('tests/small-refund.yaml')
  dev.process.kill('SIGINT')
  await dev.ended
}, 60_000)
