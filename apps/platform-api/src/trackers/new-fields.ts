/**
 * What a project there wants of a new ticket besides the title and the text that Nexgile gives it: the fields that its
 * administrators made mandatory, and where in the project the ticket belongs (Jira's components, the area and the iteration
 * of Azure DevOps). A person is asked for them before the tickets are made; the writer of the product reads them
 * (`TicketWriter.wants`) and puts what was said into the ticket.
 *
 * - **Everything is a list of words**, whatever the kind: `[]` is nothing, one entry is the usual case.
 * - **A field of a kind that Nexgile cannot fill in** is named too (`other`), so that somebody can give it a default there.
 * - **What was said last is offered again**, for the project and the type of ticket (`tracker_sync.ticket_fields`).
 * - **A rule that no list tells**: a workflow can want a field that the project's own description calls optional. The tracker
 *   refuses the ticket and names the field, and from then on it counts as wanted (`tracker_sync.ticket_wants`).
 */
import type { OrgTx } from '@nexgile/db'
import { TICKET_FIELD_LIMITS, type TicketField, type TicketFieldKind, type TicketFieldValues } from '@nexgile/platform-client'

/** A field as a writer reads it for one type of ticket. */
export interface WantedField {
  id: string
  name: string
  kind: TicketFieldKind
  /** Without it no ticket is made. */
  required: boolean
  options: ReadonlyArray<{ id: string; name: string }>
  /** What the tracker gets for what was said, or a promise of it; undefined: nothing that it would take. */
  put(value: readonly string[]): unknown
}

export type FieldValues = Readonly<Record<string, readonly string[]>>

/** The values of these fields as the tracker gets them, by the field's id; what the project does not ask for any more is left out. */
export async function putAll(fields: readonly WantedField[], values: FieldValues): Promise<Array<[id: string, value: unknown]>> {
  const out: Array<[string, unknown]> = []
  for (const { id, put } of fields) {
    const said = (Object.hasOwn(values, id) ? values[id]! : []).map((v) => v.trim()).filter(Boolean)
    const value = said.length === 0 ? undefined : await put(said)
    if (value !== undefined) out.push([id, value])
  }
  return out
}

const sameOptions = (a: TicketField, b: TicketField) => a.options.length === b.options.length && a.options.every((o, i) => o.id === b.options[i]!.id)

/**
 * The fields of several types as one list to ask a person: a field that two types want in the same way is asked for once. The
 * mandatory ones come first. `last`: what was said last, by type; a choice that is gone is not offered again.
 */
export function asked(byType: ReadonlyArray<{ typeId: string; fields: readonly WantedField[] }>, last: TicketFieldValues): TicketField[] {
  const out: TicketField[] = []
  for (const { typeId, fields } of byType) {
    for (const { id, name, kind, required, options } of fields) {
      const before = Object.hasOwn(last, typeId) && Object.hasOwn(last[typeId]!, id) ? last[typeId]![id]! : []
      const chosen = kind === 'choice' || kind === 'choices' || kind === 'person'
      const value = before.filter((v) => !chosen || options.some((o) => o.id === v)).slice(0, TICKET_FIELD_LIMITS.values)
      const field: TicketField = { id, name, kind, required, types: [typeId], options: options.slice(0, TICKET_FIELD_LIMITS.options), value }
      const same = out.find((f) => f.id === id && f.kind === kind && sameOptions(f, field))
      if (!same) out.push(field)
      else {
        same.types.push(typeId)
        same.required ||= required
        if (same.value.length === 0) same.value = value
      }
    }
  }
  return out.sort((a, b) => Number(b.required) - Number(a.required)).slice(0, TICKET_FIELD_LIMITS.fields)
}

// ── what is remembered of a project ──────────────────────────────────────────

export interface Remembered {
  /** What was said last, by the type of ticket. */
  values: TicketFieldValues
  /** The fields without which the tracker refused a ticket, by its type. */
  wants: Record<string, string[]>
}

export async function rememberedOf(tx: OrgTx, trackerId: string): Promise<Remembered> {
  const [row] = await tx.named('trackers.fields.get')<Remembered>`
    select ticket_fields as "values", ticket_wants as wants from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return row ?? { values: {}, wants: {} }
}

/** Types of a project that something is remembered of. Those of now stay when there are more: which of the others came first, the database does not keep. */
const TYPES_KEPT = 100
const kept = <T>(before: Record<string, T>, now: Record<string, T>): Record<string, T> => {
  const others = Object.entries(before).filter(([type]) => !Object.hasOwn(now, type))
  return Object.fromEntries([...others, ...Object.entries(now)].slice(-TYPES_KEPT))
}

export async function rememberValues(tx: OrgTx, trackerId: string, values: TicketFieldValues): Promise<void> {
  if (Object.keys(values).length === 0) return
  await tx.named('trackers.fields.lock')`select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for update`
  const next = JSON.stringify(kept((await rememberedOf(tx, trackerId)).values, values))
  // what is too long to keep is said again the next time; the tickets of this time have it
  if (Buffer.byteLength(next) > TICKET_FIELD_LIMITS.keptBytes) return
  await tx.named('trackers.fields.set')`update tracker_sync set ticket_fields = ${next}::text::jsonb where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

/** The tracker refused a ticket of this type for want of these fields. */
export async function rememberWants(tx: OrgTx, trackerId: string, typeId: string, fields: readonly string[]): Promise<void> {
  if (fields.length === 0) return
  await tx.named('trackers.fields.lock')`select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for update`
  const { wants } = await rememberedOf(tx, trackerId)
  const mine = [...new Set([...(Object.hasOwn(wants, typeId) ? wants[typeId]! : []), ...fields])].slice(-TICKET_FIELD_LIMITS.fields)
  await tx.named('trackers.fields.wants')`update tracker_sync set ticket_wants = ${JSON.stringify(kept(wants, { [typeId]: mine }))}::text::jsonb where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}
