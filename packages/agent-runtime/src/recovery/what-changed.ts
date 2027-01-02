/**
 * What a restore has to do with each kind of change that people made in an area after the copy (#2215). Whatever takes something away is done again by the Runtime, because
 * without it a key works again that somebody took back. Whatever gives something, or needs a value that stands nowhere else, is named for an operator.
 */
import type { Json } from '../contracts/index.ts'
import { ITS_TIME_IS_OVER } from '../record/deletion.ts'
import type { AreaActor } from '../store/index.ts'

export interface Changed {
  type: string
  actor: AreaActor
  details: { [name: string]: Json }
}
/** As a note has it. */
export interface NotedChange extends Changed {
  life: string
  /** Its number in the record of that life. */
  event: number
  digest: string
}

interface Kind {
  /** What it is about: of two changes of the same thing, the later one holds. Null: this one says nothing that matters after a restore. */
  of(details: Changed['details'], actor: AreaActor): string | null
  /** `again`: the Runtime does it again. `look`: an operator looks at it. `over`: it only ends another one. */
  does: 'again' | 'look' | 'over'
  /** It is there, or it is not. So who takes it away and gives it again, or the other way round, leaves it as it was in the copy. */
  isSwitch?: true
}

const text = (value: Json | undefined): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
const by = (what: string, ...names: string[]) => (details: Changed['details']): string => [what, ...names.map((name) => text(details[name]))].join(' ')
/** Who did it about themselves. One that the Runtime has done again names them. */
export const personOf = ({ details, actor }: Pick<Changed, 'details' | 'actor'>): string => text(details.person) || ('id' in actor ? actor.id : '')
const ownOf = (what: string, ...names: string[]) => (details: Changed['details'], actor: AreaActor): string => `${by(what, ...names)(details)} ${personOf({ details, actor })}`
/** The sign-in service and the end of a day take a role again by themselves. */
const byPeople = (of: Kind['of']): Kind['of'] => (details, actor) => (actor.kind === 'system' ? null : of(details, actor))
const TIMES: readonly string[] = Object.values(ITS_TIME_IS_OVER)
/** What goes because its time is over goes again by itself. */
const notByTime = (of: Kind['of']): Kind['of'] => (details, actor) => (actor.kind === 'system' && TIMES.includes(text(details.reason)) ? null : of(details, actor))
/** One of a plan begins and ends with it, and the plan is in the copy or stands in the list by itself. One whose time is over ends by itself. */
const notPlanned = (of: Kind['of']): Kind['of'] => (details, actor) => ((details.plan ?? null) !== null || (actor.kind === 'system' && details.by === undefined) ? null : of(details, actor))
/** Somebody has the role with another end. They had it before. */
const withItsEnd = (of: Kind['of']): Kind['of'] => (details, actor) => (details.isOtherEnd === true ? by('role_end', 'person', 'role')(details) : of(details, actor))

const again = (of: Kind['of'], isSwitch?: true): Kind => ({ of, does: 'again', ...(isSwitch && { isSwitch }) })
const look = (of: Kind['of'], isSwitch?: true): Kind => ({ of, does: 'look', ...(isSwitch && { isSwitch }) })
const over = (of: Kind['of']): Kind => ({ of, does: 'over', isSwitch: true })

const KINDS: Readonly<Record<string, Kind>> = {
  // who may do something
  'key.revoked': again(by('key', 'id'), true),
  'key.created': look(by('key', 'id'), true),
  'role.taken': again(byPeople(by('role', 'person', 'role')), true),
  'role.given': look(byPeople(withItsEnd(by('role', 'person', 'role'))), true),
  'channel.unlinked': again(by('chat', 'link')),
  'channel.linked': over(by('chat', 'link')),
  'public_agent.closed': again(by('public', 'public_agent'), true),
  'public_agent.opened': look(by('public', 'public_agent'), true),
  'asked.changed': again(by('asked', 'kind', 'package', 'name')),
  'asked.switched_off': again(() => 'asked', true),
  'asked.switched_on': look(() => 'asked', true),
  'identity.removed': again(by('identity', 'kind', 'package', 'id')),
  'identity.changed': look(by('identity', 'kind', 'package', 'id')),
  'connection.account_taken_back': again(by('account', 'connection')),
  'connection.account_connected': look(by('account', 'connection')),
  'access.taken_back': again(ownOf('access', 'connection')),
  'access.connected': over(ownOf('access', 'connection')),
  'outside.domain_forbidden': again(by('domain', 'domain'), true),
  'outside.domain_allowed': look(by('domain', 'domain'), true),
  'outside.kinds_allowed': look(() => 'outside_kinds'),
  'mail_front.forbidden': again(by('front', 'address'), true),
  'mail_front.allowed': look(by('front', 'address'), true),
  'telemetry.content_off': again(() => 'traces', true),
  'telemetry.content_on': look(() => 'traces', true),
  // what may act
  'stop.set': again(notPlanned(by('stop', 'stopId')), true),
  'stop.lifted': look(notPlanned(by('stop', 'stopId')), true),
  'stop.planned': look(by('plan', 'plan'), true),
  'stop.plan_deleted': look(by('plan', 'plan'), true),
  'release.retired': again(by('release', 'releaseId')),
  'release.activated': look(by('release', 'releaseId')),
  'webhook.removed': again(by('webhook', 'webhook')),
  'webhook.switched_off': again(byPeople(by('webhook', 'webhook')), true),
  'webhook.switched_on': look(by('webhook', 'webhook'), true),
  'webhook.changed': look(by('webhook', 'webhook')),
  'page.withdrawn': again(by('page', 'connection', 'page')),
  'page.approved': look(by('page', 'connection', 'page')),
  'base.approval_withdrawn': again(by('base', 'base')),
  'base.approved': look(by('base', 'base')),
  // what about a person is gone, or has to stay
  'hold.put': again(by('hold', 'hold'), true),
  'hold.ended': look(by('hold', 'hold'), true),
  'no.said': again(by('no', 'no'), true),
  'no.ended': look(by('no', 'no'), true),
  'case.forgotten': again(notByTime(by('case', 'case'))),
  'conversation.deleted': again(notByTime(by('conversation', 'conversation'))),
  'memory.deleted': again(by('memory', 'memory')),
  'memory.entry_deleted': again(by('entry', 'memory', 'entry')),
  'memory.deleted_together': again(by('memories', 'deletion')),
  'memory.program_deleted': again((details) => `entries ${JSON.stringify(details.entries ?? [])}`),
  'memory.objected': again(ownOf('objection'), true),
  'memory.objection_ended': over(ownOf('objection')),
  'request.received': look(by('request', 'request')),
  'request.done': look(by('request', 'request')),
  'kept.corrected': look(by('kept', 'kept')),
  'kept.entry_deleted': look(by('kept', 'kept')),
  'kept.deleted': look(by('kept', 'kept')),
  'base.deleted': look(by('base_deleted', 'base')),
  'base.document_erased': look(by('base_texts', 'base')),
  'base.records_removed': look(by('base_records', 'base', 'thing')),
  // values that stand nowhere else
  'setting.changed': look(by('setting', 'name')),
  'organization_rules.taken': look(() => 'rules'),
  'organization_rules.ended': look(() => 'rules'),
  'secret.value_given': look(by('named', 'named')),
  'secret.renewed': look(by('named', 'named')),
  'secret.old_ended': look(by('named_old', 'named')),
  'secret.deleted': look(by('named', 'named')),
  'connection.secret_stored': look(by('secret', 'connection', 'part')),
  'connection.secret_removed': look(by('secret', 'connection', 'part')),
  'connection.old_secret_ended': look(by('old_secret', 'connection', 'part')),
  'model_connection.key_stored': look(by('model_key', 'connection')),
  'model_connection.key_removed': look(by('model_key', 'connection')),
  'channel.secret_stored': look(by('channel_secret', 'channel', 'name')),
  'channel.secret_removed': look(by('channel_secret', 'channel', 'name')),
  'memory.service_key_stored': look(by('memory_key', 'service')),
  'memory.service_key_removed': look(by('memory_key', 'service')),
  'webhook.secret_renewed': look(by('webhook_secret', 'webhook')),
  'event_address.secret_made': look(by('address_secret', 'address')),
  'event_address.old_secret_ended': look(by('address_old_secret', 'address')),
  'alert.secret_stored': look(by('alert_secret', 'alert', 'by')),
  'alert.secrets_removed': look(by('alert_secrets', 'alert')),
}

/** The kinds of events of an area that matter after a restore. */
export const CHANGES_THAT_MATTER: readonly string[] = Object.keys(KINDS)
/** Those that the Runtime does again by itself. */
export const DONE_AGAIN: readonly string[] = CHANGES_THAT_MATTER.filter((type) => KINDS[type]!.does === 'again')

/** Which event said it first: one that the Runtime has done again names that one. */
export const rootOf = ({ digest, details }: Pick<NotedChange, 'digest' | 'details'>): string => text(details.again) || digest

/** Whether it goes into the notes that lie beside the database. */
export const matters = ({ type, details, actor }: Changed): boolean => Object.hasOwn(KINDS, type) && KINDS[type]!.of(details, actor) !== null

/**
 * What is left to do of these changes, which come in the order in which people made them: of each thing the last one, and nothing of what somebody has made and taken
 * away since the copy.
 */
export function leftToDo<C extends NotedChange>(changes: readonly C[]): Array<C & { does: 'again' | 'look' }> {
  const of = new Map<string, { first: Kind; last: C; kind: Kind }>()
  const numbers = new Map<string, string>()
  for (const change of changes) {
    const kind = Object.hasOwn(KINDS, change.type) ? KINDS[change.type]! : null
    let thing = kind?.of(change.details, change.actor) ?? null
    if (kind === null || thing === null) continue
    // after a restore the numbers go on from those of the copy, so the same one is another person in another life, and one that was said again has another number
    if (change.type === 'no.said') numbers.set(`${change.life} ${thing}`, rootOf(change))
    thing = numbers.get(`${change.life} ${thing}`) ?? thing
    of.set(thing, { first: of.get(thing)?.first ?? kind, last: change, kind })
  }
  return [...of.values()].flatMap(({ first, last, kind }) => {
    if (kind.does === 'over' || (kind.isSwitch && first.isSwitch && first.does !== kind.does)) return []
    return [{ ...last, does: kind.does }]
  })
}
