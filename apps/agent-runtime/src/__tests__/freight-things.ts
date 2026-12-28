/** The question about one shipment that the browser tests ask the made-up freight agent over a connection of an area: the read of the example `parcels`. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Json, ToolCall } from '@nexgile/agent-runtime/contracts'
import { parse } from 'yaml'
import type { Program } from '../program.ts'

const SHIPMENT = parse(readFileSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/parcels/ontology/reads/get-shipment.yaml'), 'utf8'))

/** Where the shipment is, or what went wrong. */
export async function shipment({ runtime }: Program, areaId: string, connection: string): Promise<string> {
  const connector = await runtime.connectors.of(areaId, connection)
  if (!connector) return 'no connection'
  const refused = connector.notAllowed?.(SHIPMENT.call as Json as never, 'read')
  if (refused) return `refused: ${refused}`
  const asked: ToolCall = { areaId, connection, operation: SHIPMENT.call as Json as never, input: { number: '88213' }, outputSchema: SHIPMENT.output, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  const outcome = await connector.read(asked)
  return outcome.kind === 'done' ? String((outcome.output as { status: string }).status) : `${outcome.kind} ${outcome.code}: ${outcome.message}`
}
