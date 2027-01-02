/** PRV-2 (#2477): which model answers a question to the company map, while another one of the organisation is not measured yet (gate.ts). */
import type { OrgTx } from '@nexgile/db'
import { chatConnection } from '../../modules/ai-settings/cowork.ts'
import { readGate } from './gate-store.ts'

/** The model of a question to the map when nobody chose one: the one of the organisation, or the one of before while that is not measured, or came out worse. */
export async function usualModel(tx: OrgTx, by: Parameters<typeof chatConnection>[2]): ReturnType<typeof chatConnection> {
  const newest = await chatConnection(tx, undefined, by)
  const gate = newest && (await readGate(tx))
  if (!newest || !gate?.model || gate.model === newest.model || !newest.models.includes(gate.model)) return newest
  return (await chatConnection(tx, gate.model, by)) ?? newest
}
