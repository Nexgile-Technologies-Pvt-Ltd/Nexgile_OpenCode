/** An agent reads 2 MB through the real gateway, and what it saw is kept on PostgreSQL and disk (RTM-4, KDL-4). Only the model and the business system are made up. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Counts } from '../../contracts/index.ts'
import { gatewayWorld, type GatewayWorld } from '../../gateway/__tests__/world.ts'
import type { StoredObservations } from '../../observations/index.ts'
import { getObservations } from '../../store/index.ts'
import { runAgentStep, type StepTool } from '../index.ts'
import { calls, GOOD, PlayedModel, says, services, stepRequest } from './support.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w?.drop())

const getInvoice: StepTool = { ref: { kind: 'read', id: 'get-invoice' }, name: 'get-invoice', description: 'Reads one invoice.', input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'], additionalProperties: false } }

const COUNTS: Counts = { object: 'invoice', key: ['invoiceId'], isKeyPersonal: false, fields: null, missing: [], except: [], isAboutIt: true }

test('a result of 2 MB is shortened for the model, and the observation that the note names holds all of it', async () => {
  const filler = 'x'.repeat(1024 * 1024)
  const invoice = { invoiceId: 'A-1', amount: '100.00', words: `FIRST ${filler} MIDDLE ${filler} LAST` }
  w.finance.invoices.set('A-1', invoice)
  const scope = await w.newRun()
  const model = new PlayedModel([says('', calls(['get-invoice', { invoiceId: 'A-1' }])), says(GOOD)])
  const { kind, messages, observationIds } = await runAgentStep({ ...stepRequest({ tools: [getInvoice] }), scope, observationIds: [] }, services(model, w.gateway))
  expect(kind).toBe('done')
  expect(observationIds).toHaveLength(1)

  const told = messages.find(({ role }) => role === 'tool') as { text: string }
  expect(told.text.length).toBeLessThan(41_000)
  expect(told.text).toContain(`The full text is kept as observation ${observationIds[0]}.`)
  expect([told.text.includes('FIRST'), told.text.includes('MIDDLE'), told.text.includes('LAST')]).toEqual([true, false, true])

  const [kept] = await w.people.t.store.inArea(scope.areaId, (tx) => getObservations(tx, scope.runId, observationIds))
  expect(kept!.kept.size).toBeGreaterThan(2 * 1024 * 1024)
  // one word is another one that the model never saw. Only the whole text can say in which field
  const observations = w.parts.observations as StoredObservations
  const compareWith = (words: string) =>
    observations.compare({ scope, observationIds, about: { object: 'invoice', input: { invoiceId: 'A-1' } }, countsOf: () => [COUNTS], readAgain: async () => ({ output: { ...invoice, words }, version: null }) })
  expect(await compareWith(invoice.words)).toMatchObject({ kind: 'same' })
  expect(await compareWith(invoice.words.replace('MIDDLE', 'CENTRE'))).toMatchObject({ kind: 'changed', changes: [{ observationId: observationIds[0], record: 'A-1', field: 'words' }] })
})
