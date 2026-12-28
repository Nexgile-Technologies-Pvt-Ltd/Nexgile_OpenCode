/** What an agent would get from Yardly, the made-up system that checks each way to sign in strictly (infra/dev/fake-business/yardly-sign-ins.ts). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Json, ToolCall } from '@nexgile/agent-runtime/contracts'
import { parse } from 'yaml'
import type { Program } from '../program.ts'

export const DELIVERIES = [{ number: 'W-77' }]
const DELIVERY = parse(readFileSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/freight/ontology/reads/delivery.yaml'), 'utf8'))

/** The number of the delivery, read over this connection as the read of a package does it, or what went wrong. */
export async function delivery({ runtime }: Program, areaId: string, connection: string): Promise<string> {
  const connector = await runtime.connectors.of(areaId, connection)
  if (!connector) return 'no connection'
  const asked: ToolCall = { areaId, connection, operation: DELIVERY.call as Json as never, input: { number: 'W-77' }, outputSchema: DELIVERY.output, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  const outcome = await connector.read(asked)
  return outcome.kind === 'done' ? String((outcome.output as { Number: string }).Number) : `${outcome.kind} ${outcome.code}: ${outcome.message}`
}
