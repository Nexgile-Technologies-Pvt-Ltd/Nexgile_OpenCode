/** The door of a check over the connector with which agents read. */
import type { ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { WAKE_WITHIN_MS } from '../../contracts/index.ts'
import { type SqlConnector, type SqlSettings, systemOf } from '../../connectors/sql/index.ts'
import type { DatabaseDoor } from './door.ts'

export function databaseDoor(
  { inspect, read }: { inspect: SqlConnector['inspect']; read(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome> },
  { areaId, connection, settings }: { areaId: string; connection: string; settings: SqlSettings },
): DatabaseDoor {
  const { title, inCloud } = systemOf(settings)
  return {
    system: settings.system,
    title,
    zone: settings.time_zone ?? 'UTC',
    ...(inCloud && { wakesFor: WAKE_WITHIN_MS }),
    account: () => inspect(areaId, connection),
    read: ({ operation, input = {}, forPerson = null, timeoutMs = 30_000 }, signal) =>
      read({ areaId, connection, operation, input, outputSchema: null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs, isForCheck: true, ...(inCloud && { wakeMs: WAKE_WITHIN_MS }) }, signal),
  }
}
