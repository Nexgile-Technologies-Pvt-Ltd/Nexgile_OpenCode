/** What a person has asked a Runtime for, as a page shows it while it goes on: who asked whom, how far it is, and why there is no result. */
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import type { StudioTablesWork } from '@nexgile/platform-client'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { person } from '../projects/store.ts'
import { ORDER_LABEL, readOrder, type OrderFailure } from './orders.ts'

/** Why there is no result, when no answer came. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the work within 15 minutes. Look whether its program runs and reaches Studio, and start again.',
  lost: 'The program of the Runtime stopped while it worked, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected before the work was over.',
}

type Asked<K> = Extract<StudioLinkOrder, { do: K }> & { connection: string }
export type WorkHead = Pick<StudioTablesWork, 'id' | 'runtimeId' | 'runtime' | 'area' | 'connection' | 'state' | 'startedBy' | 'startedAt' | 'endedAt'>
export interface FoundWork<K extends 'tables' | 'fields'> {
  /** What was asked, as the Runtime got it. */
  asked: Asked<K>
  head: WorkHead
  message: string | null
  result: Record<string, unknown> | null
}

/** Null: there is no such work in this project, or it ran in a Runtime of a unit that is shut to the reader. */
export async function workOfOrder<K extends 'tables' | 'fields'>({ decryptForOrg }: { decryptForOrg: DecryptForOrg }, tx: OrgTx, projectId: string, id: string, kind: K): Promise<FoundWork<K> | null> {
  const found = await readOrder(decryptForOrg, tx, id)
  if (!found || found.order.projectId !== projectId || found.order.kind !== kind) return null
  const { order, answer } = found
  const [row] = await tx.named('studio.orders.asked')<{ runtime: string; person: string | null; asked: Uint8Array }>`
    select r.name as runtime, u.display_name as person, o.order_encrypted as asked
    from studio_runtime_orders o join studio_runtimes r on r.org_id = o.org_id and r.id = o.runtime_id left join users u on u.id = o.created_by where o.org_id = ${tx.orgId} and o.id = ${id}`
  const asked = JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: ORDER_LABEL, id }, unpackEncrypted(new Uint8Array(row!.asked))))) as Asked<K>
  return {
    asked,
    head: {
      id, runtimeId: order.runtimeId, runtime: row!.runtime, area: order.area, connection: (asked as Asked<'tables' | 'fields'>).connection, state: order.state === 'taken' ? 'running' : order.state,
      startedBy: person(order.createdBy, row!.person), startedAt: order.createdAt.toISOString(), endedAt: order.endedAt?.toISOString() ?? null,
    },
    message: order.state !== 'failed' ? null : answer && 'failed' in answer ? answer.message : (WHY[order.failed!] ?? 'The Runtime could not do this.'),
    result: order.state === 'done' && answer && 'result' in answer ? (answer.result as Record<string, unknown>) : null,
  }
}
