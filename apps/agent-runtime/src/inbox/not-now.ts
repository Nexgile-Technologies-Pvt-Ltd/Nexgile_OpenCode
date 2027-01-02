/** Whether an action that somebody is asked about would wake the one whom it reaches, so that it waits for the morning after their yes (docs/agents/night-rest.md). */
import { type ApprovalRequest, isUndoKey, KINDS_FOR_WORK } from '@nexgile/agent-runtime/contracts'
import type { ApprovalRow } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { isForVisitors } from '@nexgile/agent-spec/public-agents'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'

export const NotNow = z.object({
  /** When it goes out, if somebody says yes now. Of one that has its yes: when it goes out. */
  until: Time,
  /** The day has not begun there, or is over, or nothing goes out on this day, or it is a public holiday. */
  because: z.enum(['early', 'late', 'day', 'holiday']),
  /** The time zone by whose clock that is so, such as `Asia/Tokyo`. */
  zone: z.string(),
  /** It can arrive under so many clocks, because the number does not say more. `until` is right under all of them. */
  zones: z.int(),
  /** A telephone that would ring, or a mailbox. */
  reaches: z.enum(['phone', 'email']),
})

/** Null: nothing holds it back. Of one that has its yes it is said until it is done, and never of a run that has ended without doing it. */
export async function notNowFor(
  runtime: Pick<Runtime, 'nightRests' | 'content' | 'clock'>, area: string, row: ApprovalRow, request: ApprovalRequest, pack: AgentPackage | null, isRunOver: boolean,
): Promise<z.input<typeof NotNow> | null> {
  const action = pack && Object.hasOwn(pack.actions, request.actionId) ? pack.actions[request.actionId] : undefined
  if (!runtime.nightRests.isOn(area) || !action || isUndoKey(row.requestKey) || (row.state !== 'open' && row.state !== 'given') || isRunOver) return null
  // whoever talks with such an agent sits there and waits for the message
  const agent = request.agent && Object.hasOwn(pack!.agents, request.agent) ? pack!.agents[request.agent]! : null
  if (agent && isForVisitors(agent)) return null
  const input = (await runtime.content.reveal({ areaId: area, caseId: row.caseId, value: request.input, kinds: KINDS_FOR_WORK })).value
  const names = { id: request.actionId, title: action.title, connection: action.connection, app: pack!.connections?.connections[action.connection]?.app, operation: action.call }
  if (row.state === 'given' && (await runtime.nightRests.isLetOut({ areaId: area, runId: row.runId }, row.requestKey))) return null
  const now = runtime.clock.now()
  const at = row.state === 'open' && row.goesAt !== null && row.goesAt > now ? row.goesAt : now
  const held = await runtime.nightRests.look(area, { areaId: area, caseId: row.caseId, runId: row.runId }, { package: pack!.manifest.name, action: names, input }, at)
  return held && { until: held.until, because: held.because, zone: held.zone, zones: held.zones.length, reaches: held.what }
}
