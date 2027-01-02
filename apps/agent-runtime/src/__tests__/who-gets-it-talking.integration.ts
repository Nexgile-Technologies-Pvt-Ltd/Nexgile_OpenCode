/**
 * An address that the agent has read nowhere, in a conversation with the whole program (docs/agents/who-gets-it.md): the agent hears it once, whoever decides
 * reads it when the agent stays with it, and an address that the person has written before is none of these.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, filesOfArea, helpdeskIn, HelpdeskWorld, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
/** To whom the agent tells it, one after the other, and what it has heard. */
let tells: string[] = []
let heard: readonly string[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text))
  program = await t.start({ fetch: world.fetch })
  const files = filesOfArea()
  const path = 'ontology/actions/book-refund.yaml'
  const action = new TextDecoder().decode(files.get(path)!).replace('  required: [invoiceId, amount]', '    tell: { type: string, title: Whom to tell, format: email }\n  required: [invoiceId, amount]')
  await helpdeskIn(program, { files: new Map([...files, [path, new TextEncoder().encode(action)]]) })
  emma = new Talker(() => program, await addPerson(program, 'Emma', { finance: ['employee'] }))
  world.script = ({ answers }) => {
    heard = answers
    return answers.length < tells.length ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '5.00', tell: tells[answers.length]! } } : 'It is done.'
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
const asked = async (text: string, ...all: string[]): Promise<JsonObject> => {
  tells = all
  return (await emma.ask('GET', `/approvals/${await asksFor(emma, await emma.begin(text))}`)).body
}

test('the agent hears it once, and the person who decides reads it when it stays with it', async () => {
  expect(await asked('Please pay 5.00 back for INV-1 and tell mara@hill.test.', 'mara@hil.test', 'mara@hil.test')).toMatchObject({
    askedBy: 'action:book-refund', input: { tell: 'mara@hil.test' }, unread: [{ path: ['tell'], address: 'mara@hil.test', near: ['mara@hill.test'] }],
  })
  expect(heard).toEqual([expect.stringContaining('You have read "mara@hill.test".')])
})

test('with the right one the person is asked as always', async () => {
  expect(await asked('Please pay 5.00 back for INV-1 and tell mara@hill.test.', 'mara@hil.test', 'mara@hill.test')).toMatchObject({ input: { tell: 'mara@hill.test' }, unread: [] })
  expect(await asked('Please pay 5.00 back for INV-1 and tell Bo Berg <bo@harbour.test>.', 'bo@harbour.test')).toMatchObject({ unread: [] })
  expect(heard).toEqual([])
})
