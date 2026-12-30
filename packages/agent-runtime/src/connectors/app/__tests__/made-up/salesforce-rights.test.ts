/** Every action of Salesforce with an account that may read everything and change nothing: it says so, and nothing is changed. */
import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { readExamples } from '@nexgile/agent-connectors/files'
import type { JsonObject, SentFile } from '../../../../contracts/index.ts'
import { salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const ID = /(?<=")[A-Za-z0-9]{15}[A-Z0-5]{3}(?=")/g
/** As the examples have them: a price in the standard price book. */
const PRICES = { product: '01t000000000001AAA', priceBook: '01s000000000001AAA' }
const make = async (kind: string, fields: object): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields } as never)) as { id: string }).id

/** One of each kind of record, and what is not one of the first of its kind. By the beginning of its number, or by the name of the action. */
async function oneOfEach(): Promise<{ of: Record<string, string>; inputs: Record<string, JsonObject> }> {
  const { mia, eddie } = world.state().users
  const [company, other] = [await make('Account', { Name: 'Vogel & Co', OwnerId: mia }), await make('Account', { Name: 'Kunde GmbH', OwnerId: mia })]
  const contact = await make('Contact', { LastName: 'Vogel', Email: 'vera@vogel.test', AccountId: company, OwnerId: mia })
  const [lead, second] = [await make('Lead', { LastName: 'Neu', Company: 'Neu GmbH', Email: 'nele@neu.test', Status: 'Open - Not Contacted', OwnerId: mia }), await make('Lead', { LastName: 'Alt', Company: 'Alt GmbH', Status: 'Open - Not Contacted', OwnerId: mia })]
  const { opportunity } = await world.done('make-opportunity', { name: 'Ten printers', company, stage: 'Prospecting', closesOn: '2027-06-30' })
  const { case: one } = await world.done('make-case', { subject: 'Printer', customer: contact })
  const { campaign } = await world.done('make-campaign', { name: 'Fair' })
  await world.done('add-to-campaign', { campaign, people: [contact] })
  const { product, priceBook } = PRICES
  const { item } = await world.done('add-line-item', { opportunity, product, priceBook, quantity: '2' })
  const { task } = await world.done('make-task', { title: 'Call' })
  const { event } = await world.done('make-event', { title: 'Visit', startsAt: '2027-04-05T09:00:00Z', endsAt: '2027-04-05T10:00:00Z' })
  const { note } = await world.done('make-note', { about: opportunity, title: 'Visit', text: 'Ten printers.' })
  const { mail } = await world.done('write-down-email', { people: [contact], subject: 'Offer', text: 'Ten.', at: '2027-03-30T14:05:00Z', cameIn: true })
  const { relation } = await world.done('join-contact-and-company', { contact, company: other })
  const [{ template }] = await world.read('list-email-templates', {})
  const { record } = await world.done('make-record', { object: 'Machine__c', more: { Name: 'X-1' } })
  const ids = [company, contact, lead, opportunity, one, campaign, item, task, event, note, mail, relation, template, record, product, priceBook, world.state().queues.Support ?? Object.values(world.state().queues)[0]]
  const handedOver = [{ record: company, kind: 'Account', name: 'Vogel & Co', from: eddie, to: mia, toName: 'Mia Member' }]
  return { of: Object.fromEntries([...ids, eddie].map((id: string) => [id.slice(0, 3), id])), inputs: {
    'add-to-campaign': { campaign, people: [second] }, 'join-contact-and-company': { contact, company: await make('Account', { Name: 'Drei AG' }) },
    'give-records-back': { handedOver }, 'hand-over-records': { records: [{ record: company, owner: eddie }, { record: opportunity, owner: eddie }] },
    'turn-lead-into-customer': { lead }, 'add-file': { record: one, content: 'f-1' },
  } }
}

async function* inOne(bytes: Uint8Array): AsyncGenerator<Uint8Array> { yield bytes }
const TWO_LINES = Buffer.from('Two\nlines')
const FILES = new Map<string, SentFile>([['f-1', { id: 'f-1', name: 'two.txt', mediaType: 'text/plain', size: TWO_LINES.length, digest: createHash('sha256').update(TWO_LINES).digest('hex'), read: () => inOne(TWO_LINES) }]])

test('no action changes anything for an account that may only read, and each says that it is a matter of its rights', async () => {
  const examples = readExamples('salesforce')
  const { of, inputs } = await oneOfEach()
  const counted = ({ calls_today: _, ...rest }: Record<string, unknown>) => rest
  const before = JSON.stringify(counted(world.state()))
  const changes = Object.entries(APPS.salesforce!.actions).filter(([, { changes }]) => changes).map(([action]) => action)
  expect(changes.length).toBeGreaterThan(45)
  const others: unknown[] = []
  for (const action of changes) {
    const input = inputs[action] ?? (JSON.parse(JSON.stringify(examples.actions[action]![0]!.input).replace(ID, (id) => of[id.slice(0, 3)] ?? id)) as JsonObject)
    // what a person has seen and agreed to, they saw while somebody with the rights was signed in
    world.as('mia')
    const agreed = APPS.salesforce!.actions[action]!.shows ? await world.shown(action, input) : null
    world.as('victor')
    const outcome = (await world.write(action, input, { memory: { known: null, write: async () => {} }, ...(agreed && { agreed }), ...(action === 'add-file' && { files: FILES }) } as never)) as { kind: string; code?: string; message?: string }
    if (outcome.kind !== 'refused' || outcome.code !== 'not_allowed') others.push([action, outcome])
    expect([action, JSON.stringify(counted(world.state())) === before]).toEqual([action, true])
  }
  expect(others).toEqual([])
})
