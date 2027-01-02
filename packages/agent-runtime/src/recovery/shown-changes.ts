/** What people changed after the copy of a restore was made, in parts that a page or a line on the server puts into words (#2215). Names alone, never a value. */
import type { Json } from '../contracts/index.ts'
import { CHANGE_KINDS, readChange } from '../evidence/index.ts'
import { type AreaTx, type ChangeSinceRow, type ChangeState, listChangesSince, namesOfIds } from '../store/index.ts'
import { personOf } from './what-changed.ts'

const MORE_KINDS = [
  'chat_unlinked', 'public_agent_closed', 'public_agent_opened', 'asked_changed', 'asked_off', 'asked_on', 'identity_ended', 'identity_changed', 'account_taken_back', 'account_connected', 'access_taken_back',
  'domain_forbidden', 'domain_allowed', 'stop_set', 'stop_lifted', 'stop_planned', 'stop_plan_deleted', 'release_retired', 'webhook_removed', 'webhook_off', 'webhook_on', 'webhook_changed', 'page_withdrawn', 'page_approved',
  'base_withdrawn', 'base_approved', 'base_deleted', 'base_texts_erased', 'hold_put', 'hold_ended', 'no_said', 'no_ended', 'case_deleted', 'conversation_deleted', 'memory_deleted', 'memory_objected',
  'kinds_outside', 'front_forbidden', 'front_allowed', 'traces_off', 'traces_on', 'request_received', 'request_done', 'kept_corrected', 'kept_deleted', 'base_records_removed', 'named_secret_given', 'named_secret_old_ended', 'named_secret_deleted',
] as const
type MoreKind = (typeof MORE_KINDS)[number]
export const SINCE_KINDS = [...CHANGE_KINDS, ...MORE_KINDS] as const

export interface ShownSince {
  at: Date
  kind: (typeof SINCE_KINDS)[number]
  /** The person, the key, the case, the system or the package. Null: there is only one, or nobody here has this name. */
  about: string | null
  /** The role, the version, the kind of a stop. */
  more: string | null
  by: { kind: 'person' | 'access_key' | 'server' | 'program'; name: string | null }
  state: ChangeState
  why: string | null
}

type Details = ChangeSinceRow['details']
const text = (value: Json | undefined): string | null => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : null)
const one = (kind: MoreKind, about: string | null = null, more: string | null = null) => ({ kind, about, more })

/** `person`: the name of whom it is about. */
const MORE: Readonly<Record<string, (details: Details, person: string | null) => { kind: MoreKind; about: string | null; more: string | null }>> = {
  'channel.unlinked': (d, person) => one('chat_unlinked', person, text(d.channel)),
  'public_agent.closed': (d) => one('public_agent_closed', text(d.agent), text(d.package)),
  'public_agent.opened': (d) => one('public_agent_opened', text(d.agent), text(d.package)),
  'asked.changed': (d) => one('asked_changed', text(d.name), text(d.package)),
  'asked.switched_off': () => one('asked_off'),
  'asked.switched_on': () => one('asked_on'),
  'identity.removed': (d) => one('identity_ended', text(d.id), text(d.package)),
  'identity.changed': (d) => one('identity_changed', text(d.id), text(d.package)),
  'connection.account_taken_back': (d) => one('account_taken_back', text(d.connection)),
  'connection.account_connected': (d) => one('account_connected', text(d.connection)),
  'access.taken_back': (d, person) => one('access_taken_back', person, text(d.connection)),
  'outside.domain_forbidden': (d) => one('domain_forbidden', text(d.domain)),
  'outside.domain_allowed': (d) => one('domain_allowed', text(d.domain)),
  'stop.set': (d) => one('stop_set', text(d.id), text(d.covers)),
  'stop.lifted': (d) => one('stop_lifted', text(d.id), text(d.covers)),
  'stop.planned': (d) => one('stop_planned', text(d.id), text(d.covers)),
  'stop.plan_deleted': (d) => one('stop_plan_deleted', text(d.id), text(d.covers)),
  'release.retired': (d) => one('release_retired', text(d.package), text(d.version)),
  'webhook.removed': (d) => one('webhook_removed', text(d.address)),
  'webhook.switched_off': (d) => one('webhook_off', text(d.address)),
  'webhook.switched_on': (d) => one('webhook_on', text(d.address)),
  'webhook.changed': (d) => one('webhook_changed', text(d.address)),
  'page.withdrawn': (d) => one('page_withdrawn', text(d.page), text(d.connection)),
  'page.approved': (d) => one('page_approved', text(d.page), text(d.connection)),
  'base.approval_withdrawn': (d) => one('base_withdrawn', text(d.base), text(d.version)),
  'base.approved': (d) => one('base_approved', text(d.base), text(d.version)),
  'base.deleted': (d) => one('base_deleted', text(d.base)),
  'base.document_erased': (d) => one('base_texts_erased', text(d.base), text(d.texts)),
  'hold.put': (d) => one('hold_put', text(d.case) ?? text(d.agent), text(d.reason)),
  'hold.ended': (d) => one('hold_ended', text(d.case) ?? text(d.agent), text(d.reason)),
  'no.said': (d) => one('no_said', text(d.no)),
  'no.ended': (d) => one('no_ended', text(d.no)),
  'case.forgotten': (d) => one('case_deleted', text(d.case)),
  'conversation.deleted': (d, person) => one('conversation_deleted', person, text(d.agent)),
  'memory.deleted': (d) => one('memory_deleted', text(d.agent), text(d.package)),
  'memory.entry_deleted': (d) => one('memory_deleted', text(d.agent), text(d.package)),
  'memory.deleted_together': () => one('memory_deleted'),
  'memory.program_deleted': () => one('memory_deleted'),
  'memory.objected': (_, person) => one('memory_objected', person),
  'outside.kinds_allowed': () => one('kinds_outside'),
  'mail_front.forbidden': (d) => one('front_forbidden', text(d.address)),
  'mail_front.allowed': (d) => one('front_allowed', text(d.address)),
  'telemetry.content_off': () => one('traces_off'),
  'telemetry.content_on': () => one('traces_on'),
  'request.received': (d) => one('request_received', text(d.request)),
  'request.done': (d) => one('request_done', text(d.request)),
  'kept.corrected': (d) => one('kept_corrected', text(d.name), text(d.workflow)),
  'kept.entry_deleted': (d) => one('kept_corrected', text(d.name), text(d.workflow)),
  'kept.deleted': (d) => one('kept_deleted', text(d.name), text(d.workflow)),
  'base.records_removed': (d) => one('base_records_removed', text(d.base), text(d.thing)),
  'secret.value_given': (d) => one('named_secret_given', text(d.named)),
  'secret.renewed': (d) => one('named_secret_given', text(d.named)),
  'secret.old_ended': (d) => one('named_secret_old_ended', text(d.named)),
  'secret.deleted': (d) => one('named_secret_deleted', text(d.named)),
}

/** What people do about themselves names nobody in its details. */
const ABOUT_THEMSELVES: ReadonlySet<string> = new Set(['access.taken_back', 'memory.objected'])

/** The newest first. What came to nothing, because the copy never had it, is not among them when nobody asks for it. */
export async function shownSince(tx: AreaTx, recoveryId: string, asked: { states: readonly ChangeState[]; limit: number }): Promise<ShownSince[]> {
  const rows = await listChangesSince(tx, recoveryId, asked)
  const aboutOf = ({ type, details }: ChangeSinceRow): string | null => text(details[type.startsWith('key.') ? 'id' : 'person'])
  const names = await namesOfIds(tx, {
    people: [...new Set(rows.flatMap((row) => [aboutOf(row), personOf(row)]).filter((id) => id !== null && id !== ''))] as string[],
    keys: [...new Set(rows.flatMap((row) => [aboutOf(row), row.actor.kind === 'access_key' ? row.actor.id : null]).filter((id) => id !== null))] as string[],
  })
  return rows.flatMap((row) => {
    const about = aboutOf(row)
    const ofPerson = ABOUT_THEMSELVES.has(row.type) ? personOf(row) : about
    const name = about !== null && row.type.startsWith('key.') ? (names.keys[about] ?? null) : ofPerson === null || ofPerson === '' ? null : (names.people[ofPerson] ?? ofPerson)
    const said = readChange(row.type, row.details, name) ?? MORE[row.type]?.(row.details, name)
    if (!said) return []
    const { actor, at, state, why } = row
    const onServer = text(row.details.by)?.replace(/^server:/, '') ?? null
    const by = actor.kind === 'system' ? { kind: onServer === null ? ('program' as const) : ('server' as const), name: onServer } : { kind: actor.kind, name: (actor.kind === 'person' ? names.people : names.keys)[actor.id] ?? null }
    return [{ at, ...said, by, state, why }]
  })
}
