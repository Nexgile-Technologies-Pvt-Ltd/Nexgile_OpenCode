/**
 * The notification types as the web app reads them (WEB-15 step 2): PLT-12's public catalogue,
 * `NOTIFICATION_TYPES_PUBLIC` from `@nexgile/platform-client`, is the only list. Names, categories,
 * defaults and the mandatory flag come from there; this file keeps no copy, only how to read it.
 *
 * - A type with no in-app default is email only (such as `invitation.received`): it has no in-app
 *   switch and never shows in the inbox.
 * - A type the catalogue does not know (a newer server) still shows, with a generic title.
 * - The words shown with a title are short values of the payload (a thread's title, a workspace's
 *   name), always rendered as text.
 */
import { AUTOMATION_PAUSED_REASONS, NOTIFICATION_TYPES_PUBLIC, TASK_FULL_BY, type FlagKey, type PageAlertKind, type PublicNotificationTypeEntry } from '@nexgile/platform-client'
import { exactInWords, heldInWords, numberInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { formatDate, formatDateTime, formatDollars, formatMoney } from '../format'

export type NotificationTypeInfo = PublicNotificationTypeEntry
export type NotificationCategory = PublicNotificationTypeEntry['category']

/** The categories in the order the preferences page shows them. */
export const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = ['agents', 'specs', 'organization', 'account', 'security', 'billing']

const BY_TYPE = new Map(NOTIFICATION_TYPES_PUBLIC.map(entry => [entry.type, entry]))

export function notificationTypeInfo(type: string): NotificationTypeInfo | undefined {
  return BY_TYPE.get(type)
}

/**
 * ADR 0014: the types a personal space is never sent. `authorize()` refuses there what they report
 * (`PERSONAL_SPACE_BLOCKED_ACTIONS`: inviting a member, single sign-on, deleting the space alone), it has nobody to hand a
 * step of its setup to, no guests (SGN-2), nobody to pass things on to (SGN-9), to stand in (SGN-8), to approve a release (#1580) or what is kept for all projects (#2215), or to share a project of Studio with (ORG-1), or to lock it for (ORG-4), and each of their sentences speaks of an organisation or of its
 * other people. The preferences page leaves them out where its settings are for a personal space, so no row there is
 * about an organisation the person does not have.
 */
export const NEVER_IN_A_PERSONAL_SPACE: ReadonlySet<string> = new Set(['benefit.people_shown', 'company_map.note_asked', 'company_map.note_decided', 'company_map.source_repaired', 'guest.access_ending', 'guest.access_paused', 'guest.document_added', 'guest.invitation_accepted', 'guest.invitation_received', 'guest.project_added', 'guest.review_due', 'guest.questions', 'handover.left', 'handover.passed_on', 'join_request.accepted', 'join_request.made', 'role_request.accepted', 'role_request.made', 'member.access_ending', 'member.joined', 'org.deletion_scheduled', 'setup.handover_ending', 'setup.handover_finished', 'setup.step_ending', 'setup.step_received', 'skills.version.decided', 'skills.version.waits', 'specs.change_request.done_for_you', 'specs.deputy.changed', 'specs.document.shared', 'specs.member.added', 'specs.phase.done_for_you', 'sso.break_glass_used', 'sso.certificate_expiring', 'sso.domain_lapsed', 'studio.access.let_in', 'studio.agents.nobody', 'studio.answer.not_right', 'studio.given.decided', 'studio.library.decided', 'studio.library.waits', 'studio.lock.asked', 'studio.lock.ended', 'studio.note.named', 'studio.promotion.decided', 'studio.promotion.waits', 'studio.proposal.decided', 'studio.proposal.waits', 'studio.release.decided', 'studio.release.waits', 'studio.rules.decided', 'studio.rules.waits', 'studio.unit.no_administrator', 'workspace.asked_for', 'workspace.machine_ending'])

/** What the people at Nexgile get who check projects for other organisations (LIB-4) or whom somebody let look into their hosted Runtime, and what goes to an address outside of Nexgile (RDY-8). Nobody can switch it off here. */
export const FOR_OTHERS: ReadonlySet<string> = new Set(['studio.given.waits', 'studio.hosted.elsewhere', 'studio.hosted.help_open', 'studio.hosted.operators'])

/**
 * The kinds of messages of a part that is off until somebody turns it on, by how their names begin, and the switch that opens the part (one of several is
 * enough). Where no organisation of the person has it, nothing sends them, and the preferences say nothing of a part that is nowhere to be seen (LST #2305).
 * A kind without a switch is always listed; `catalogue.test.ts` wants to know of each new one which of the two it is.
 */
export const SWITCHES_OF_KINDS: readonly (readonly [begins: string, switches: readonly FlagKey[]])[] = [
  ['workspace.task_asks', ['cloud.task_starts']],
  ['workspace.task_check_failed', ['cloud.task_starts']],
  ['workspace.machine_ending', ['cloud.own_machines']],
  ['chat.shared', ['cloud.shared_chats']],
  ['budget.', ['cloud.person_budgets']],
  ['customer_key.', ['cloud.customer_keys']],
  ['git.account_needed', ['cloud.person_commits', 'cloud.repository_rights']],
  ['browser.sign_in_stopped', ['cloud.org_sign_ins']],
  ['security.', ['cloud.findings']],
  ['data.', ['cloud.data_agent']],
  ['machine.', ['cloud.own_machines']],
  ['environment.', ['cloud.environments']],
  ['plugins.', ['cloud.plugin_rules']],
]
/** Every switch that `typesListedFor` asks for. */
export const KIND_SWITCHES: readonly FlagKey[] = [...new Set(SWITCHES_OF_KINDS.flatMap(([, switches]) => switches))]
const switchesOf = (type: string) => SWITCHES_OF_KINDS.find(([begins]) => type.startsWith(begins))?.[1]

/** The types to list for a space: all of them, in a personal space those it can be sent, and the one about a list of single people only where the page Benefit is (CTL-11), the one about the company map only where there is one (CMP-7), those of Studio only where it is open (`studio: false`: it is not), the one about agents of nobody only where the list says who answers for them (LIB-1), the one about a unit only where there can be units (ORG-3), those about a trial and a hosted Runtime only where there can be one (HST-1, RDY-6), the one about an answer only where people say whether it was right (DAT-6), and the week of all Runtimes only where their page is (OBS-5), those about the findings of agents, and about cases and judges that somebody proposes, only where there are any (EVA-8, EVA-4), and those about projects for other organisations only where there are any (LIB-4). What goes to nobody of a space stands in no list (`FOR_OTHERS`). */
export function typesListedFor<T extends { type: string }>(types: readonly T[], space: { personal?: boolean; benefit?: boolean; studio?: boolean; studioLib?: boolean; studioFlw?: boolean; studioDat?: boolean; studioOrg?: boolean; studioSaf?: boolean; studioHst?: boolean; studioObs?: boolean; studioQua?: boolean; studioGiven?: boolean; companyMap?: boolean; switchesOn?: ReadonlySet<FlagKey> } | null | undefined): readonly T[] {
  const on = space?.switchesOn
  return types.filter(({ type }) => !(on && switchesOf(type)?.every((key) => !on.has(key))) && !(space?.personal === true && NEVER_IN_A_PERSONAL_SPACE.has(type)) && !(space?.benefit === false && type === 'benefit.people_shown') && !(space?.companyMap === false && type.startsWith('company_map.')) && !(space?.studio === false && type.startsWith('studio.')) && !(space?.studioFlw === false && type === 'studio.note.named') && !(space?.studioDat === false && type === 'studio.answer.not_right') && !(space?.studioSaf === false && type.startsWith('studio.rules.')) && !(space?.studioLib === false && (type === 'studio.agents.nobody' || type.startsWith('studio.promotion.'))) && !(space?.studioOrg === false && type === 'studio.unit.no_administrator') && !(space?.studioHst === false && (type === 'studio.trial.ends' || /^studio\.hosted\./.test(type))) && !(space?.studioObs === false && type === 'studio.all_runtimes.weekly') && !(space?.studioQua === false && /^studio\.(findings?|proposal)\./.test(type)) && !(space?.studioGiven === false && type.startsWith('studio.given.')) && !FOR_OTHERS.has(type))
}

/** Off in the app until somebody turns it on (EVA-8). */
const ON_IF_CHOSEN: ReadonlySet<string> = new Set(['studio.findings.digest'])
/** Email only: no in-app default, so no in-app switch (PLT-12's `invitation.received`). */
export function isEmailOnly({ type, defaults }: Pick<NotificationTypeInfo, 'type' | 'defaults'>): boolean {
  return !defaults.inApp && !ON_IF_CHOSEN.has(type)
}

/** SPC-11: how many more things one notice is about than the one that it names; 0 for nearly all. */
const moreOf = (payload: unknown): number => {
  const more = payload && typeof payload === 'object' ? (payload as Record<string, unknown>).more : undefined
  return typeof more === 'number' && Number.isInteger(more) && more > 0 ? more : 0
}

const TITLES_OF_MANY: Readonly<Record<string, string>> = {
  'specs.work_item.assigned': 'web.notifications.inbox.many.assigned',
  'specs.work_item.unassigned': 'web.notifications.inbox.many.unassigned',
  'specs.work_item.blocked': 'web.notifications.inbox.many.blocked',
  'specs.work_item.taken_back': 'web.notifications.inbox.many.takenBack',
  'specs.work_item.reworded': 'web.notifications.inbox.many.reworded',
  'specs.test_case.assigned': 'web.notifications.inbox.many.testCases',
  'machine.away': 'web.notifications.inbox.many.machinesAway',
  'machine.disk_full': 'web.notifications.inbox.many.machinesDisk',
  'machine.outdated': 'web.notifications.inbox.many.machinesOutdated',
}

/** The en.json key of a type's title, with its payload that of one about several things; a type the catalogue does not know gets the generic one. */
export function titleKeyOf(type: string, payload?: unknown): string {
  if (moreOf(payload) > 0 && Object.hasOwn(TITLES_OF_MANY, type)) return TITLES_OF_MANY[type]!
  return notificationTypeInfo(type)?.titleKey ?? 'web.notifications.unknownType'
}

/** The en.json key of a type's one-line description (preferences page). */
export function descriptionKeyOf(type: string): string {
  return `web.notifications.types.${type}.description`
}

/** Payload fields that name what a notification is about, in the order they are tried. */
const SUBJECT_FIELDS = ['title', 'workspaceName', 'memberName', 'name', 'label', 'planName', 'sourceName', 'automationName', 'providerName', 'programme', 'subject', 'domain', 'repository', 'word'] as const
/** Payload fields with the key of one thing of a project, such as PAY-12. */
const THING_FIELDS = ['itemKey', 'pointKey', 'caseKey', 'bugKey', 'requestKey', 'themeKey'] as const
const MAX_SUBJECT = 200

const textOf = (payload: Record<string, unknown>, field: string): string | null => {
  const value = payload[field]
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_SUBJECT) : null
}

/**
 * The short text shown under a notification's title: the thread's title, the workspace's or
 * token's name. Only strings of the payload; never markup (React and the Notification API render
 * it as text).
 */
export function subjectOf(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  for (const field of SUBJECT_FIELDS) {
    const value = textOf(record, field)
    if (value) return value
  }
  return null
}

/**
 * What a document is called, never the name of its file: the four that every spec has as their page is called and as in
 * the emails (QAL-1), one of the project itself by what it is; its own name stands behind it.
 */
const DOCUMENT_WORDS: Readonly<Record<string, string>> = {
  requirements: 'specs.approvals.document.requirements',
  bugfix: 'specs.approvals.document.bugfix',
  design: 'specs.approvals.document.design',
  tasks: 'specs.approvals.document.tasks',
  feature: 'specs.productDocs.kind.feature',
  system_design: 'specs.productDocs.kind.systemDesign',
  product: 'specs.productDocs.kind.product',
  steering: 'specs.productDocs.kind.steering',
  skill: 'specs.productDocs.kind.skill',
}

export interface LineWords {
  somebody: string
  locale: string
  /** What a document of this kind is called; null for one without a word of its own. */
  document: (kind: string) => string | null
  /** "SHOP-4 and 13 more". */
  andMore: (subject: string, count: number) => string
}

export const lineWords = (t: (key: string, values?: Record<string, unknown>) => string, locale: string): LineWords => ({
  somebody: t('web.notifications.email.specs.deputy.somebody'),
  locale,
  document: (kind) => (Object.hasOwn(DOCUMENT_WORDS, kind) ? t(DOCUMENT_WORDS[kind]!) : null),
  andMore: (subject, count) => t('web.notifications.inbox.andMore', { subject, count }),
})

/**
 * Which thing of a project a notification is about when it carries no name: the key of a work item, an open point or a
 * test case, or the document of a spec. Payloads hold keys in place of titles, and "A work item was assigned to you"
 * without its key says nothing. `name` is what the thing is called now, which the server adds for whoever may read it.
 */
export function referenceOf(payload: unknown, documentName: LineWords['document'] = () => null, name: string | null = null): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const project = textOf(record, 'projectKey')
  for (const field of THING_FIELDS) {
    const key = textOf(record, field)
    if (key) return [project && !key.startsWith(`${project}-`) ? `${project} · ${key}` : key, name].filter(Boolean).join(' · ')
  }
  // The document as the emails name it, and the approval step; a knowledge note is no file of a spec (#1138)
  const kind = textOf(record, 'documentKind')
  const file = textOf(record, 'fileName') ?? (kind && kind !== 'knowledge' ? (documentName(kind) ?? `${kind}.md`) : null)
  const spec = textOf(record, 'specSlug')
  const place = [spec && (name ?? spec), file, textOf(record, 'docName'), textOf(record, 'stepName')].filter(Boolean)
  return place.length > 0 ? [project, ...place].filter(Boolean).join(' · ') : null
}

/** A Git connection by its name and its host: a company often has the same name on two of them. */
function gitConnectionOf({ type, payload }: { type: string; payload: unknown }): string | null {
  if (!type.startsWith('git.token_') || !payload || typeof payload !== 'object') return null
  const label = textOf(payload as Record<string, unknown>, 'label')
  const host = textOf(payload as Record<string, unknown>, 'host')
  return label && host && !label.includes(host) ? `${label} · ${host}` : null
}

/** Work that an agent goes on with while nobody looks (TIM-1, RPO-7): several of them end at about the same time, in the same words. */
const endsByItself = (type: string) => type === 'specs.agent_work.ended' || type.startsWith('specs.recovery_run.')

/** The two short lines under a notification's title: what it is about, and what became of it, or the words of the comment. The project alone when there is neither, and with work of the agent. */
export function linesOf(item: { type: string; payload: unknown; name?: string | undefined; comment?: string | undefined }, words: LineWords): { subject: string | null; detail: NotificationDetail | null } {
  const detail = detailOf(item, words) ?? (item.comment ? { key: 'web.notifications.inbox.comment', values: { text: item.comment } } : null)
  const project = item.payload && typeof item.payload === 'object' && (!detail || (endsByItself(item.type) && !('projectKey' in detail.values))) ? textOf(item.payload as Record<string, unknown>, 'projectKey') : null
  const subject = gitConnectionOf(item) ?? subjectOf(item.payload) ?? referenceOf(item.payload, words.document, item.name ?? null) ?? project
  const more = moreOf(item.payload)
  return { subject: subject && more > 0 ? words.andMore(subject, more) : subject, detail }
}

export interface NotificationDetail {
  key: string
  values: Record<string, string | number>
}

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/
/** EVA-8: whose finding it is. Its sentence stands on its page alone. */
const findingDetail = (payload: Record<string, unknown>): NotificationDetail | null => {
  const [agent, name] = [textOf(payload, 'agent'), textOf(payload, 'name')]
  return name ? { key: agent ? 'web.notifications.inbox.finding.news' : 'web.notifications.inbox.finding.newsOfSeveral', values: { name, agent: agent ?? '' } } : null
}
/** A day as the reader writes it, the same day in every time zone. */
const day = (value: unknown, locale: string): string => (typeof value === 'string' && PLAIN_DAY.test(value) ? formatDate(`${value}T00:00:00Z`, { timeZone: 'UTC', locale }) : '')
/** A moment in the reader's own time zone. */
const moment = (value: unknown, locale: string): string | null => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? formatDateTime(value, { locale }) : null)
/** Why an automation paused itself. */
const AUTOMATION_PAUSED_KEYS: ReadonlyMap<unknown, string> = new Map(AUTOMATION_PAUSED_REASONS.map((reason) => [reason, `web.notifications.inbox.automationPaused.${reason}`]))
const personName = (value: unknown, somebody: string): string => (typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_SUBJECT) : somebody)

/**
 * SGN-8: what a deputy reads with an item, in the words of its email: what became of them standing in for somebody, or
 * that a request is theirs because they do. RPO-7.3: what a long recovery run waits for. The items about people and about a
 * number of things (`COUNTED`) say who and how many, in the words of their email. Null for every other item.
 */
export function detailOf(item: { type: string; payload: unknown }, { somebody, locale }: { somebody: string; locale: string }): NotificationDetail | null {
  if (!item.payload || typeof item.payload !== 'object') return null
  const payload = item.payload as Record<string, unknown>
  if (item.type === 'specs.deputy.changed') {
    const key = DEPUTY_KEYS[`${String(payload.you)}.${String(payload.kind)}`]
    return key ? { key, values: { name: personName(payload.you === 'deputy' ? payload.personName : payload.deputyName, somebody), from: day(payload.from, locale), until: day(payload.until, locale) } } : null
  }
  if (item.type.startsWith('specs.recovery_run.')) return recoveryDetail(item.type, payload)
  if (item.type === 'specs.agent_work.ended') return agentWorkDetail(payload)
  const counted = Object.hasOwn(COUNTED, item.type) ? COUNTED[item.type]!(payload, { somebody, locale }) : null
  if (counted) return counted
  if (payload.standsInFor === undefined) return null
  return { key: 'web.notifications.inbox.standsInFor', values: { name: personName(payload.standsInFor, somebody) } }
}

const RECOVERY_PAUSE_KEYS: Readonly<Record<string, string>> = {
  person: 'web.notifications.inbox.recoveryPaused.person',
  budget: 'web.notifications.inbox.recoveryPaused.budget',
  daily_limit: 'web.notifications.inbox.recoveryPaused.dailyLimit',
  failures: 'web.notifications.inbox.recoveryPaused.failures',
  agent_unavailable: 'web.notifications.inbox.recoveryPaused.agentUnavailable',
  part: 'web.notifications.inbox.recoveryPaused.part',
  model_away: 'web.notifications.inbox.recoveryPaused.modelAway',
}

/** TIM-1: how longer work of the agent ended, when it did not end with all that was asked for. */
const AGENT_WORK_KEYS: Readonly<Record<string, string>> = {
  asks: 'web.notifications.inbox.agentWork.asks',
  time: 'web.notifications.inbox.agentWork.time',
  cost: 'web.notifications.inbox.agentWork.cost',
  day: 'web.notifications.inbox.agentWork.day',
  plan: 'web.notifications.inbox.agentWork.plan',
  budget: 'web.notifications.inbox.agentWork.budget',
  rights: 'web.notifications.inbox.agentWork.rights',
  signed_out: 'web.notifications.inbox.agentWork.signedOut',
  stuck: 'web.notifications.inbox.agentWork.stuck',
  mistakes: 'web.notifications.inbox.agentWork.mistakes',
  failed: 'web.notifications.inbox.agentWork.failed',
}

function agentWorkDetail({ why, pages }: Record<string, unknown>): NotificationDetail | null {
  if (typeof why === 'string' && Object.hasOwn(AGENT_WORK_KEYS, why)) return { key: AGENT_WORK_KEYS[why]!, values: {} }
  return why === 'done' && typeof pages === 'number' && pages > 0 ? { key: 'web.notifications.inbox.agentWork.done', values: { count: pages } } : null
}

function recoveryDetail(type: string, payload: Record<string, unknown>): NotificationDetail | null {
  const { reason, documents, questions, spentUsd, budgetUsd } = payload
  if (type === 'specs.recovery_run.paused') return typeof reason === 'string' && Object.hasOwn(RECOVERY_PAUSE_KEYS, reason) ? { key: RECOVERY_PAUSE_KEYS[reason]!, values: {} } : null
  if (type === 'specs.recovery_run.budget_low') return typeof spentUsd === 'number' && typeof budgetUsd === 'number' ? { key: 'web.notifications.inbox.recoveryBudget', values: { spent: formatMoney(Math.round(spentUsd * 100), 'USD'), budget: formatMoney(Math.round(budgetUsd * 100), 'USD') } } : null
  if (typeof documents !== 'number') return null
  if (type === 'specs.recovery_run.areas_ready') return typeof questions === 'number' && questions > 0 ? { key: 'web.notifications.inbox.recoveryReady', values: { count: documents, questions } } : { key: 'web.notifications.inbox.recoveryToRead', values: { count: documents } }
  if (type !== 'specs.recovery_run.ended') return null
  // WHL-5: how many things of its report a person has to decide
  const { differs, nobody } = (payload.report ?? {}) as { differs?: unknown; nobody?: unknown }
  if (typeof differs === 'number' && typeof nobody === 'number' && differs + nobody > 0) return { key: 'web.notifications.inbox.recoveryReport', values: { count: differs + nobody, projectKey: textOf(payload, 'projectKey') ?? '' } }
  if (documents > 0) return { key: 'web.notifications.inbox.recoveryEnded', values: { count: documents } }
  // OLD-3: rules for which no agent found words that the code bears out
  const { person, toAccept } = (payload.rules ?? {}) as { person?: unknown; toAccept?: unknown }
  if (typeof person === 'number' && person > 0) return { key: 'web.notifications.inbox.recoveryRules', values: { count: person } }
  // … or for which one did, and whose documents still say what the code does not do
  return typeof toAccept === 'number' && toAccept > 0 ? { key: 'web.notifications.inbox.recoveryWords', values: { count: toAccept } } : null
}

/** WIS-5: why a question that is asked by the clock got no answer. */
const DATA_MISSING_KEYS: Readonly<Record<string, string>> = {
  later: 'web.notifications.inbox.dataMissing.later',
  left_out: 'web.notifications.inbox.dataMissing.leftOut',
  no_rows: 'web.notifications.inbox.dataMissing.noNumber',
  no_value: 'web.notifications.inbox.dataMissing.noNumber',
  failed: 'web.notifications.inbox.dataMissing.failed',
  no_right: 'web.notifications.inbox.dataMissing.noRight',
  no_place: 'web.notifications.inbox.dataMissing.noPlace',
}
/** A question over several sources names the one that was away. */
const DATA_MISSING_OF_KEYS: Readonly<Record<string, string>> = { later: 'web.notifications.inbox.dataMissing.laterOf', left_out: 'web.notifications.inbox.dataMissing.leftOutOf' }
const dataMissing = (why: unknown, source: unknown): { key: string; values: Record<string, string> } | null => {
  if (typeof why !== 'string' || !Object.hasOwn(DATA_MISSING_KEYS, why)) return null
  return typeof source === 'string' && source !== '' && Object.hasOwn(DATA_MISSING_OF_KEYS, why) ? { key: DATA_MISSING_OF_KEYS[why]!, values: { source } } : { key: DATA_MISSING_KEYS[why]!, values: {} }
}

/** What became of a change request, and what a deputy decided about one for the person: the emails' own subjects. */
const REQUEST_KEYS: Readonly<Record<string, { decided: string; forYou: string }>> = {
  accepted: { decided: 'web.notifications.email.specs.change_request.accepted.subject', forYou: 'web.notifications.email.specs.change_request.done_for_you.accepted.subject' },
  refused: { decided: 'web.notifications.email.specs.change_request.refused.subject', forYou: 'web.notifications.email.specs.change_request.done_for_you.refused.subject' },
  postponed: { decided: 'web.notifications.email.specs.change_request.postponed.subject', forYou: 'web.notifications.email.specs.change_request.done_for_you.postponed.subject' },
}
const ofRequest = (payload: Record<string, unknown>, somebody: string, which: 'decided' | 'forYou'): NotificationDetail | null => {
  const { decision } = payload
  const requestKey = textOf(payload, 'requestKey')
  if (typeof decision !== 'string' || !Object.hasOwn(REQUEST_KEYS, decision) || !requestKey) return null
  return { key: REQUEST_KEYS[decision]![which], values: { requestKey, actorName: personName(payload.actorName, somebody) } }
}

/** Work, a bug or an open point that is not the reader's any more: who has it now. */
const noLongerYours = (payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail => {
  const { to, toName, actorName } = payload
  const values = { actorName: personName(actorName, somebody) }
  const many = moreOf(payload) > 0
  if (to === 'somebody') return { key: many ? 'web.notifications.inbox.itemsGiven' : 'web.notifications.inbox.itemGiven', values: { ...values, name: personName(toName, somebody) } }
  if (to === 'nobody') return { key: many ? 'web.notifications.inbox.itemsOfNobody' : 'web.notifications.inbox.itemOfNobody', values }
  return { key: many ? 'web.notifications.inbox.itemsTaken' : 'web.notifications.inbox.itemTaken', values }
}

const DONE_FOR_YOU_KEYS: Readonly<Record<string, string>> = {
  approved: 'web.notifications.inbox.doneForYou.approved',
  sent_back: 'web.notifications.inbox.doneForYou.sentBack',
  reopened: 'web.notifications.inbox.doneForYou.reopened',
}

const DEPUTY_KEYS: Readonly<Record<string, string>> = {
  'deputy.set': 'web.notifications.email.specs.deputy.deputy.set.subject',
  'deputy.changed': 'web.notifications.email.specs.deputy.deputy.changed.subject',
  'deputy.ended': 'web.notifications.email.specs.deputy.deputy.ended.subject',
  'deputy.left': 'web.notifications.email.specs.deputy.deputy.left.subject',
  'person.set': 'web.notifications.email.specs.deputy.person.set.subject',
  'person.changed': 'web.notifications.email.specs.deputy.person.changed.subject',
  'person.ended': 'web.notifications.email.specs.deputy.person.ended.subject',
  'person.left': 'web.notifications.email.specs.deputy.person.left.subject',
}

/**
 * A detail in the words of an email's subject, with the number the payload has in `field`; null when it has none.
 *
 * Every key is written in full here: the build puts the keys that this code names in the strings every page loads first
 * (build/locale-split.ts), and one made of parts would be missing there.
 */
const counting = (key: string, field = 'count') => (payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const count = payload[field]
  if (typeof count !== 'number') return null
  return { key, values: { count, projectKey: textOf(payload, 'projectKey') ?? '', actorName: personName(payload.actorName, somebody), days: typeof payload.days === 'number' ? payload.days : 0 } }
}

/** Who asks for what in which project, or what became of a file somebody asked for: the title and the project alone do not say it. */
const inProject = (key: string) => (payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail => ({ key, values: { projectKey: textOf(payload, 'projectKey') ?? '', actorName: personName(payload.actorName, somebody) } })

/** GOV-1: an exception from a standard's rule, by the number of the rule; what the rule says is on the page. */
const exceptionDetail = (key: string) => (payload: Record<string, unknown>, { locale }: { locale: string }): NotificationDetail | null => {
  const ruleNumber = textOf(payload, 'ruleNumber')
  return ruleNumber ? { key, values: { ruleNumber, projectKey: textOf(payload, 'projectKey') ?? '', until: day(payload.until, locale) } } : null
}

/** What an item about a limit says, and what it says when it also names the time at which workspaces stop. */
const QUOTA_KEYS: Readonly<Record<string, { plain: string; stops: string }>> = {
  'ai.cost_estimate_microusd.monthly': { plain: 'web.notifications.inbox.quota.ai', stops: 'web.notifications.inbox.quota.aiStops' },
  'runner.seconds.monthly': { plain: 'web.notifications.inbox.quota.runner', stops: 'web.notifications.inbox.quota.runnerStops' },
}

const HANDOVER_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['passed', 'web.notifications.email.handover.passed.subject'],
  ['asked', 'web.notifications.email.handover.asked.subject'],
  ['declined', 'web.notifications.email.handover.declined.subject'],
])

const STUDIO_RELEASE_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['waits', 'web.notifications.inbox.studioRelease.waits'],
  ['approved', 'web.notifications.inbox.studioRelease.approved'],
  ['refused', 'web.notifications.inbox.studioRelease.refused'],
  ['signed', 'web.notifications.inbox.studioRelease.signed'],
  ['taken_back', 'web.notifications.inbox.studioRelease.takenBack'],
])

/** BLD-9: who did what with a branch that somebody brings into another one. The project is the item's subject. Without a name it happened at the host. */
const STUDIO_PROMOTION_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['waits', 'web.notifications.inbox.studioPromotion.waits'], ['yes', 'web.notifications.inbox.studioPromotion.yes'], ['no', 'web.notifications.inbox.studioPromotion.no'],
  ['came_in', 'web.notifications.inbox.studioPromotion.cameIn'], ['closed', 'web.notifications.inbox.studioPromotion.closed'], ['withdrawn', 'web.notifications.inbox.studioPromotion.withdrawn'],
  ['undone', 'web.notifications.inbox.studioPromotion.undone'],
])
const studioPromotionDetail = (what: unknown, payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const key = what === 'came_in' && payload.actorName === null ? 'web.notifications.inbox.studioPromotion.atHost' : STUDIO_PROMOTION_KEYS.get(what)
  const [from, into] = [textOf(payload, 'from'), textOf(payload, 'into')]
  return key && from && into ? { key, values: { from, into, actorName: personName(payload.actorName, somebody) } } : null
}

/** SAF-1 (#2033): who did what with which version of the organisation's content rules. */
const STUDIO_RULES_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['waits', 'web.notifications.inbox.studioRules.waits'],
  ['approved', 'web.notifications.inbox.studioRules.approved'],
  ['refused', 'web.notifications.inbox.studioRules.refused'],
  ['signed', 'web.notifications.inbox.studioRules.signed'],
])
const studioRulesDetail = (what: unknown, { number, actorName }: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const key = STUDIO_RULES_KEYS.get(what)
  return key && typeof number === 'number' ? { key, values: { number, actorName: personName(actorName, somebody) } } : null
}

/** #2215: who did what with a version of what is kept for all projects, or with what somebody proposed in a project. What it is called is the item's subject. */
const STUDIO_LIBRARY_KEYS: ReadonlyMap<string, string> = new Map([
  ['skill.waits', 'web.notifications.inbox.studioLibrary.skill.waits'],
  ['skill.approved', 'web.notifications.inbox.studioLibrary.skill.approved'],
  ['skill.refused', 'web.notifications.inbox.studioLibrary.skill.refused'],
  ['table.waits', 'web.notifications.inbox.studioLibrary.table.waits'],
  ['table.approved', 'web.notifications.inbox.studioLibrary.table.approved'],
  ['table.refused', 'web.notifications.inbox.studioLibrary.table.refused'],
  ['app.waits', 'web.notifications.inbox.studioLibrary.app.waits'],
  ['app.approved', 'web.notifications.inbox.studioLibrary.app.approved'],
  ['app.refused', 'web.notifications.inbox.studioLibrary.app.refused'],
  ['skill.waitsMore', 'web.notifications.inbox.studioLibrary.skill.waitsMore'],
  ['skill.approvedMore', 'web.notifications.inbox.studioLibrary.skill.approvedMore'],
  ['skill.refusedMore', 'web.notifications.inbox.studioLibrary.skill.refusedMore'],
])
const STUDIO_PROPOSED_KEYS: ReadonlyMap<string, string> = new Map([
  ['set.waits', 'web.notifications.inbox.studioProposal.set.waits'],
  ['set.approved', 'web.notifications.inbox.studioProposal.set.approved'],
  ['set.refused', 'web.notifications.inbox.studioProposal.set.refused'],
  ['judge.waits', 'web.notifications.inbox.studioProposal.judge.waits'],
  ['judge.approved', 'web.notifications.inbox.studioProposal.judge.approved'],
  ['judge.refused', 'web.notifications.inbox.studioProposal.judge.refused'],
])
const studioLibraryDetail = (did: unknown, { what, version, more, actorName }: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const count = what === 'skill' && typeof more === 'number' ? more : 0
  const key = STUDIO_LIBRARY_KEYS.get(`${String(what)}.${String(did)}${count > 0 ? 'More' : ''}`)
  return key && typeof version === 'number' ? { key, values: { version, actorName: personName(actorName, somebody), ...(count > 0 && { count }) } } : null
}
const studioProposalDetail = (did: unknown, payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const [key, name] = [STUDIO_PROPOSED_KEYS.get(`${String(payload.what)}.${String(did)}`), textOf(payload, 'name')]
  return key && name ? { key, values: { name, actorName: personName(payload.actorName, somebody) } } : null
}

const SKILL_VERSION_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['waits', 'web.notifications.inbox.skillVersion.waits'],
  ['approved', 'web.notifications.inbox.skillVersion.approved'],
  ['rejected', 'web.notifications.inbox.skillVersion.rejected'],
])

/** SAG-03 (#1308): who did what with which version of a library skill. The skill is the item's subject. */
const skillVersionDetail = (what: unknown, payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const key = SKILL_VERSION_KEYS.get(what)
  return key && typeof payload.version === 'number' ? { key, values: { version: payload.version, actorName: personName(payload.actorName, somebody) } } : null
}

/** STU-8 (#1580): who did what with which version. The project is the item's subject. */
const studioReleaseDetail = (what: unknown, payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const [key, version] = [STUDIO_RELEASE_KEYS.get(what), textOf(payload, 'version')]
  return key && version ? { key, values: { version, actorName: personName(payload.actorName, somebody) } } : null
}

/** ORG-1: an Owner or Admin gave themselves a right on a project that was shut to them. The project is the item's subject. */
const GIVEN_KEYS: ReadonlyMap<unknown, string> = new Map([['approved', 'web.notifications.inbox.given.approved'], ['refused', 'web.notifications.inbox.given.refused'], ['taken_down', 'web.notifications.inbox.given.taken_down']])
/** RDY-6: why the hosted Runtime needs somebody. What lies on our side is one sentence: nobody there can do anything about it. */
const OURS = 'web.notifications.inbox.hosted.ours'
const HOSTED_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['key_away', 'web.notifications.inbox.hosted.key'], ['shut', 'web.notifications.inbox.hosted.shut'], ['settings', 'web.notifications.inbox.hosted.settings'], ['sign_in', 'web.notifications.inbox.hosted.signIn'],
  ['certificate', 'web.notifications.inbox.hosted.certificate'], ['export', 'web.notifications.inbox.hosted.export'], ['bucket', OURS], ['no_room', OURS], ['away', OURS], ['broken', OURS], ['slow', OURS],
])
const HOSTED_LIMIT_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['runs', 'web.notifications.inbox.hosted.limitRuns'], ['storage', 'web.notifications.inbox.hosted.limitStorage'], ['people', 'web.notifications.inbox.hosted.limitPeople'], ['calls', 'web.notifications.inbox.hosted.limitCalls'],
])
const HOSTED_UPDATE_KEYS = new Map<unknown, string>([
  ['planned', 'web.notifications.inbox.hosted.update.planned'],
  ['security', 'web.notifications.inbox.hosted.update.security'],
  ['done', 'web.notifications.inbox.hosted.update.done'],
  ['kept', 'web.notifications.inbox.hosted.update.kept'],
])
const HOSTED_RESTORE_KEYS = new Map<unknown, string>([
  ['asked', 'web.notifications.inbox.hosted.restore.asked'],
  ['ready', 'web.notifications.inbox.hosted.restore.ready'],
  ['used', 'web.notifications.inbox.hosted.restore.used'],
  ['failed', 'web.notifications.inbox.hosted.restore.failed'],
  ['unanswered', 'web.notifications.inbox.hosted.restore.unanswered'],
  ['came_back', 'web.notifications.inbox.hosted.restore.cameBack'],
])
const HOSTED_HELP_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['open', 'web.notifications.inbox.hosted.helpOpen'], ['refused', 'web.notifications.inbox.hosted.helpRefused'], ['unanswered', 'web.notifications.inbox.hosted.helpUnanswered'], ['ended', 'web.notifications.inbox.hosted.helpEnded'],
])
const STUDIO_ACCESS_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['look', 'web.notifications.inbox.studioAccess.look'],
  ['change', 'web.notifications.inbox.studioAccess.change'],
  ['release', 'web.notifications.inbox.studioAccess.release'],
  ['manage', 'web.notifications.inbox.studioAccess.manage'],
])

/** ORG-4: somebody asks that a project, or a part of it, is unlocked, or unlocked it. The project is the item's subject. */
const STUDIO_LOCK_KEYS: ReadonlyMap<string, string> = new Map([
  ['asked.project', 'web.notifications.inbox.studioLock.asked.project'],
  ['asked.folder', 'web.notifications.inbox.studioLock.asked.folder'],
  ['asked.file', 'web.notifications.inbox.studioLock.asked.file'],
  ['ended.project', 'web.notifications.inbox.studioLock.ended.project'],
  ['ended.folder', 'web.notifications.inbox.studioLock.ended.folder'],
  ['ended.file', 'web.notifications.inbox.studioLock.ended.file'],
])
const studioLockDetail = (what: 'asked' | 'ended', payload: Record<string, unknown>, { somebody }: { somebody: string }): NotificationDetail | null => {
  const key = STUDIO_LOCK_KEYS.get(`${what}.${String(payload.part)}`)
  return key ? { key, values: { actorName: personName(payload.actorName, somebody) } } : null
}

/** DAT-6: what was not right with an answer. */
const NOT_RIGHT_KEYS: ReadonlyMap<string, string> = new Map([['number', 'web.notifications.inbox.notRight.number'], ['time', 'web.notifications.inbox.notRight.time'], ['rows', 'web.notifications.inbox.notRight.rows']])

/** A step of the setup that can be handed over (`SETUP_HANDOVER_STEPS`). */
const isStep = (step: unknown): step is string => step === 'sign_in' || step === 'git' || step === 'limits'

/** FDB-3: that a message to the people who wrote about a theme waits, or goes out by itself; nobody of them can be told: nothing. */
const themeLiveDetail = ({ people, byItself }: Record<string, unknown>): NotificationDetail | null =>
  typeof people === 'number' && people > 0 ? { key: byItself === true ? 'web.notifications.inbox.themeLive.byItself' : 'web.notifications.inbox.themeLive.waits', values: { count: people } } : null
/** FDB-3: the version that a theme was reported again on, and the one it was fixed in. */
const themeBackDetail = (payload: Record<string, unknown>): NotificationDetail | null => {
  const [version, fixedIn] = [textOf(payload, 'version'), textOf(payload, 'fixedIn')]
  if (!version) return null
  return fixedIn ? { key: 'web.notifications.inbox.themeBack.versions', values: { version, fixedIn } } : { key: 'web.notifications.inbox.themeBack.version', values: { version } }
}

/** Items whose payload has a number or a person and neither a name nor a key: their title alone does not say what happened. */
const ALERT_KEYS: ReadonlyMap<unknown, string> = new Map(
  Object.entries({
    difference: 'web.notifications.email.specs.alert.told.difference',
    contradiction: 'web.notifications.email.specs.alert.told.contradiction',
    flags: 'web.notifications.email.specs.alert.told.flags',
    value_elsewhere: 'web.notifications.email.specs.alert.told.value_elsewhere',
    untested: 'web.notifications.email.specs.alert.told.untested',
    source_changed: 'web.notifications.email.specs.alert.told.source_changed',
    summary_behind: 'web.notifications.email.specs.alert.told.summary_behind',
    design_behind: 'web.notifications.email.specs.alert.told.design_behind',
    work_behind: 'web.notifications.email.specs.alert.told.work_behind',
    ready: 'web.notifications.email.specs.alert.told.ready',
  } satisfies Record<PageAlertKind, string>),
)

/** Why an AI connection stopped, in the words of the AI settings. */
const AI_STOP_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['key', 'web.settings.ai.lastErrorInvalidApiKey'],
  ['billing', 'web.settings.ai.lastErrorBilling'],
  ['model', 'web.settings.ai.lastErrorInvalidModel'],
  ['policy', 'web.settings.ai.lastErrorDataPolicy'],
])

const BROWSER_STOP_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['no_form', 'web.notifications.inbox.browserSignIn.noForm'],
  ['not_let_in', 'web.notifications.inbox.browserSignIn.notLetIn'],
  ['asks_more', 'web.notifications.inbox.browserSignIn.asksMore'],
  ['not_open', 'web.notifications.inbox.browserSignIn.notOpen'],
  ['refused', 'web.notifications.inbox.browserSignIn.refused'],
])

/** CMP-7: what became of an entry of the company map that the person uses. */
const MAP_CHANGED_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['changed', 'web.notifications.inbox.mapChanged.changed'],
  ['new', 'web.notifications.inbox.mapChanged.new'],
  ['outdated', 'web.notifications.inbox.mapChanged.outdated'],
  ['gone', 'web.notifications.inbox.mapChanged.gone'],
])

/** CMP-6: which is right of a note or a term and the entry of the company map. */
/** DRF-5: what became of an answer that somebody called wrong. Nothing of what they wrote is in a notification. */
const MAP_WRONG_KEYS: Readonly<Record<string, string>> = {
  found: 'web.notifications.inbox.companyMap.wrongFound', unsure: 'web.notifications.inbox.companyMap.wrongUnsure', better: 'web.notifications.inbox.companyMap.wrongBetter',
  right: 'web.notifications.inbox.companyMap.wrongRight', refused: 'web.notifications.inbox.companyMap.wrongRefused',
}
const mapWrong = (what: unknown): NotificationDetail | null => (typeof what === 'string' && Object.hasOwn(MAP_WRONG_KEYS, what) ? { key: MAP_WRONG_KEYS[what]!, values: {} } : null)
const MAP_NOTE_DECIDED_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['entry', 'web.notifications.inbox.mapNoteDecided.entry'],
  ['this', 'web.notifications.inbox.mapNoteDecided.this'],
  ['both', 'web.notifications.inbox.mapNoteDecided.both'],
])

/** CTL-14: why the place of a plugin or a marketplace is not read, and what is wrong with one in a workspace. */
const PLUGIN_PLACE_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['not_read', 'web.notifications.inbox.plugins.notRead'],
  ['gone', 'web.notifications.inbox.plugins.gone'],
  ['refused', 'web.notifications.inbox.plugins.refused'],
])
const PLUGIN_TROUBLE_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['not_here', 'web.notifications.inbox.plugins.notHere'],
  ['changed', 'web.notifications.inbox.plugins.changed'],
  ['program_missing', 'web.notifications.inbox.plugins.programMissing'],
])

/** What ends by itself (END-5), by the kinds that the service sends. */
const ENDINGS: ReadonlyMap<unknown, string> = new Map(['sign_in', 'secret', 'own_secret', 'publishing', 'tracker', 'outside_agent'].map(kind => [kind, kind]))
const GIT_ACCOUNT_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['asked', 'web.notifications.inbox.gitAccount.asked'],
  ['several', 'web.notifications.inbox.gitAccount.several'],
  ['ended', 'web.notifications.inbox.gitAccount.ended'],
  ['sso', 'web.notifications.inbox.gitAccount.sso'],
])
/** CTL-5: the account is needed to ask what they may read there. */
const GIT_RIGHTS_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['asked', 'web.notifications.inbox.gitAccount.rightsAsked'],
  ['several', 'web.notifications.inbox.gitAccount.rightsSeveral'],
  ['ended', 'web.notifications.inbox.gitAccount.rightsEnded'],
  ['sso', 'web.notifications.inbox.gitAccount.sso'],
])
const FINDING_KEYS: ReadonlyMap<unknown, string> = new Map(['critical', 'high', 'medium', 'low'].map(severity => [severity, `web.notifications.inbox.findings.${severity}`]))

const SUGGESTION_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['accepted', 'web.notifications.email.specs.suggestion.decided.accepted'],
  ['rejected', 'web.notifications.email.specs.suggestion.decided.rejected'],
  ['overtaken', 'web.notifications.email.specs.suggestion.decided.overtaken'],
])

const OPEN_POINT_KEYS: ReadonlyMap<unknown, string> = new Map([
  ['decided', 'web.notifications.email.specs.open_point.decided.subject'],
  ['confirmed', 'web.notifications.email.specs.open_point.confirmed.subject'],
  ['wrong', 'web.notifications.email.specs.open_point.wrong.subject'],
  ['dismissed', 'web.notifications.email.specs.open_point.dismissed.subject'],
])

/** SGN-5: what became of a request between two projects, and whether the sentence names the day that is promised. */
const PROJECT_REQUEST_KEYS: ReadonlyMap<unknown, { key: string; dated?: true }> = new Map([
  ['received', { key: 'web.notifications.email.specs.project_request.received.subject' }],
  ['edited', { key: 'web.notifications.email.specs.project_request.edited.subject' }],
  ['withdrawn', { key: 'web.notifications.email.specs.project_request.withdrawn.subject' }],
  ['asking_canceled', { key: 'web.notifications.email.specs.project_request.asking_canceled.subject' }],
  ['accepted', { key: 'web.notifications.email.specs.project_request.accepted.subject', dated: true }],
  ['refused', { key: 'web.notifications.email.specs.project_request.refused.subject' }],
  ['done', { key: 'web.notifications.email.specs.project_request.done.subject' }],
  ['late', { key: 'web.notifications.email.specs.project_request.late.subject', dated: true }],
  ['moved', { key: 'web.notifications.email.specs.project_request.moved.subject', dated: true }],
  ['reopened', { key: 'web.notifications.email.specs.project_request.reopened.subject' }],
  ['unanswered', { key: 'web.notifications.email.specs.project_request.unanswered.subject' }],
  ['item_canceled', { key: 'web.notifications.email.specs.project_request.item_canceled.subject' }],
])
const projectRequestDetail = (kind: unknown, payload: Record<string, unknown>, locale: string): NotificationDetail | null => {
  const [found, request, neededBy, date] = [PROJECT_REQUEST_KEYS.get(kind), textOf(payload, 'requestKey'), day(payload.neededBy, locale), day(payload.date, locale)]
  return found && request && neededBy && (date || !found.dated) ? { key: found.key, values: { request, neededBy, date } } : null
}

/** AUT-5: the limit that a task reached. */
const TASK_FULL_KEYS = new Map<unknown, string>(TASK_FULL_BY.map((by) => [by, `web.notifications.inbox.taskFull.${by}`]))
/** CTL-1: how much of a budget in money is used, and when the next one begins. */
const budgetDetail = ({ mark, percent, amountUsd, resetsAt, timeZone }: Record<string, unknown>, { locale }: { locale: string }): NotificationDetail | null => {
  if (typeof percent !== 'number' || typeof amountUsd !== 'number' || typeof resetsAt !== 'string') return null
  const values = { percent, amount: formatDollars(amountUsd, { locale }), when: formatDateTime(resetsAt, { locale, ...(typeof timeZone === 'string' ? { timeZone } : {}) }) }
  return { key: mark === 'end' ? 'web.notifications.inbox.budget.end' : 'web.notifications.inbox.budget.warning', values }
}

/** CTL-2: who asks for more, or what somebody answered: how much, and until when. */
const askDetail = ({ answer, amountUsd, askedUsd, grantedUsd, until, timeZone }: Record<string, unknown>, { locale }: { locale: string }): NotificationDetail | null => {
  const [asked, given] = [typeof amountUsd === 'number' ? amountUsd : askedUsd, grantedUsd]
  if (typeof asked !== 'number' || typeof until !== 'string') return null
  const values = { asked: formatDollars(asked, { locale }), when: formatDateTime(until, { locale, ...(typeof timeZone === 'string' ? { timeZone } : {}) }) }
  if (answer === undefined) return { key: 'web.notifications.inbox.budget.asks', values }
  return typeof given === 'number' ? { key: 'web.notifications.inbox.budget.given', values: { ...values, given: formatDollars(given, { locale }) } } : { key: 'web.notifications.inbox.budget.refused', values: { asked: values.asked } }
}

/** CMP-8: which source has changed, and what that means until somebody looks. */
const MAP_SOURCE_KEYS: Readonly<Record<string, string>> = { stopped: 'web.notifications.inbox.companyMap.stopped', asked: 'web.notifications.inbox.companyMap.asked', back: 'web.notifications.inbox.companyMap.back' }
/** The same of a document of Knowledge that the reader may not open. */
const MAP_PAPER_KEYS: Readonly<Record<string, string>> = { stopped: 'web.notifications.inbox.companyMap.paperStopped', asked: 'web.notifications.inbox.companyMap.paperAsked', back: 'web.notifications.inbox.companyMap.paperBack' }
/** A document has no name for somebody who may not open it. */
const ofMapSource = (name: unknown, named: string, unnamed: string): NotificationDetail => (typeof name === 'string' ? { key: named, values: { source: name } } : { key: unnamed, values: {} })

/** USE-6: what a watched number is, for whoever may ask for it; for the others only that somebody watches it. */
const NUMBER_TOLD_KEYS: Readonly<Record<string, string>> = { under: 'web.notifications.inbox.numberTold.under', over: 'web.notifications.inbox.numberTold.over', changes: 'web.notifications.inbox.numberTold.changes', no_value: 'web.notifications.inbox.numberTold.noValue' }
function numberTold(payload: Record<string, unknown>, locale: string): NotificationDetail | null {
  const { is } = payload
  const by = textOf(payload, 'by')
  if (textOf(payload, 'title') === null) return by === null ? null : { key: 'web.notifications.inbox.numberTold.closed', values: { name: by } }
  if (typeof is !== 'string' || !Object.hasOwn(NUMBER_TOLD_KEYS, is)) return null
  const unit = textOf(payload, 'unit')
  const [value, limit, before] = [textOf(payload, 'value'), textOf(payload, 'limit'), textOf(payload, 'before')]
  const amount = (words: string): string => [words, unitBeside(unit, locale)].filter(Boolean).join(' ')
  const held = (number: string | null, against: string | null): string => (number === null ? '' : amount(heldInWords(number, against ?? number, unit, locale)))
  return { key: NUMBER_TOLD_KEYS[is]!, values: { value: held(value, is === 'changes' ? before : limit), limit: limit === null ? '' : amount(exactInWords(limit, is === 'changes' ? null : unit, locale)), before: held(before, value) } }
}
const WATCH_STOPPED_KEYS: Readonly<Record<string, string>> = {
  no_right: 'web.notifications.inbox.watchStopped.noRight', not_there: 'web.notifications.inbox.watchStopped.notThere', meaning: 'web.notifications.inbox.watchStopped.meaning', own_rows: 'web.notifications.inbox.watchStopped.ownRows', no_answer: 'web.notifications.inbox.watchStopped.noAnswer',
}

const COUNTED: Readonly<Record<string, (payload: Record<string, unknown>, words: { somebody: string; locale: string }) => NotificationDetail | null>> = {
  'data.answer': (payload, { locale }) => (typeof payload.value === 'string' ? { key: 'web.notifications.inbox.dataAnswer', values: { value: [numberInWords(payload.value, textOf(payload, 'unit'), locale), unitBeside(textOf(payload, 'unit'), locale)].filter(Boolean).join(' ') } } : null),
  'company_map.source_changed': ({ what, name }) => (typeof what === 'string' && Object.hasOwn(MAP_SOURCE_KEYS, what) ? ofMapSource(name, MAP_SOURCE_KEYS[what]!, MAP_PAPER_KEYS[what]!) : null),
  'company_map.source_repaired': ({ name }) => ofMapSource(name, 'web.notifications.inbox.companyMap.repaired', 'web.notifications.inbox.companyMap.paperRepaired'),
  'data.answer_missing': ({ why, source }) => dataMissing(why, source),
  'company_map.changed': ({ became, places, morePlaces }) => {
    const key = MAP_CHANGED_KEYS.get(became)
    if (!key || !Array.isArray(places)) return null
    const names = places.filter((place): place is string => typeof place === 'string')
    return { key, values: { places: [...names, ...(typeof morePlaces === 'number' && morePlaces > 0 ? [`+${morePlaces}`] : [])].join(', ') } }
  },
  'company_map.note_asked': ({ actorName }, { somebody }) => ({ key: 'web.notifications.inbox.mapNoteAsked', values: { actorName: personName(actorName, somebody) } }),
  'company_map.note_decided': ({ right }) => { const key = MAP_NOTE_DECIDED_KEYS.get(right); return key ? { key, values: {} } : null },
  'company_map.wrong_found': ({ what }) => mapWrong(what),
  'company_map.wrong_answered': ({ what }) => mapWrong(what),
  'company_map.worse': ({ what, worse }) => (typeof worse === 'number' && (what === 'version' || what === 'model') ? { key: what === 'version' ? 'web.notifications.inbox.companyMap.worseVersion' : 'web.notifications.inbox.companyMap.worseModel', values: { count: worse } } : null),
  'company_map.number_told': (payload, { locale }) => numberTold(payload, locale),
  'company_map.watch_stopped': ({ why }) => (typeof why === 'string' && Object.hasOwn(WATCH_STOPPED_KEYS, why) ? { key: WATCH_STOPPED_KEYS[why]!, values: {} } : null),
  // The last notice names the time when running workspaces stop: whoever reads it here may never open the email
  'quota.warning': ({ limitKey, percent, stopsAt }, { locale }) => {
    if (typeof percent !== 'number' || typeof limitKey !== 'string' || !Object.hasOwn(QUOTA_KEYS, limitKey)) return null
    const when = typeof stopsAt === 'string' ? formatDateTime(stopsAt, { locale }) : null
    const values: NotificationDetail['values'] = when ? { percent, when } : { percent }
    return { key: QUOTA_KEYS[limitKey]![when ? 'stops' : 'plain'], values }
  },
  // MCH-11: the workspace is the subject, and until when its people can push is all that counts
  'workspace.machine_ending': ({ endsAt }, { locale }) => {
    const when = moment(endsAt, locale)
    return when ? { key: 'web.notifications.inbox.machineEnding', values: { when } } : null
  },
  // AUT-5: the task is the item's subject
  'workspace.task_full': ({ by, count, until }, { locale }) => {
    const key = TASK_FULL_KEYS.get(by)
    if (!key || typeof count !== 'number') return null
    const when = typeof until === 'string' && (by === 'hour' || by === 'day' || by === 'month') ? formatDateTime(until, { locale }) : null
    const values: NotificationDetail['values'] = when ? { count, when } : { count }
    return { key: `${key}.${when ? 'until' : 'plain'}`, values }
  },
  'workspace.task_off': ({ why, count }) => (typeof count === 'number' && (why === 'skipped' || why === 'failed') ? { key: `web.notifications.inbox.taskOff.${why}`, values: { count } } : null),
  // AUT-4: likewise
  'workspace.task_asks': ({ count }) => (typeof count === 'number' ? { key: 'web.notifications.inbox.taskAsks', values: { count } } : null),
  'workspace.task_check_failed': ({ count }) => (typeof count === 'number' ? { key: 'web.notifications.inbox.taskCheckFailed', values: { count } } : null),
  // SHW-4: the chat is the item's subject
  'chat.shared': ({ can, actorName }, { somebody }) => (can === 'read' || can === 'write' ? { key: can === 'read' ? 'web.notifications.inbox.chatShared.read' : 'web.notifications.inbox.chatShared.write', values: { name: personName(actorName, somebody) } } : null),
  'benefit.people_shown': ({ byName }, { somebody }) => ({ key: 'web.notifications.inbox.benefitPeopleShown', values: { name: personName(byName, somebody) } }),
  'budget.organization': budgetDetail,
  'budget.person': budgetDetail,
  'budget.group': budgetDetail,
  'budget.request': askDetail,
  'budget.request_answered': askDetail,
  'git.token_expiring': ({ expiresAt }, { locale }) => {
    const date = day(typeof expiresAt === 'string' ? expiresAt.slice(0, 10) : null, locale)
    return date ? { key: 'web.notifications.inbox.signInEnds', values: { date } } : null
  },
  'git.account_needed': ({ why, host, several, rights }) => {
    const key = (rights === true ? GIT_RIGHTS_KEYS : GIT_ACCOUNT_KEYS).get(why === 'asked' && several === true ? 'several' : why)
    return key && typeof host === 'string' ? { key, values: { host } } : null
  },
  // The connection is the item's subject
  'ai.connection_failing': ({ stop }) => {
    const key = AI_STOP_KEYS.get(stop)
    return key ? { key, values: {} } : null
  },
  // SHW-9: the address is the item's subject
  'browser.sign_in_stopped': ({ why }) => {
    const key = BROWSER_STOP_KEYS.get(why)
    return key ? { key, values: {} } : null
  },
  // CTL-14: the plugin is the item's subject
  'plugins.version.waits': ({ version, more }): NotificationDetail => {
    if (typeof more === 'number' && more > 0) return { key: 'web.notifications.inbox.plugins.waitsMore', values: { count: more } }
    return typeof version === 'string' ? { key: 'web.notifications.inbox.plugins.waits', values: { version } } : { key: 'web.notifications.inbox.plugins.waitsNoVersion', values: {} }
  },
  'plugins.place.problem': ({ problem }) => {
    const key = PLUGIN_PLACE_KEYS.get(problem)
    return key ? { key, values: {} } : null
  },
  'plugins.trouble': ({ what, workspace }) => {
    const key = PLUGIN_TROUBLE_KEYS.get(what)
    return key && typeof workspace === 'string' ? { key, values: { workspaceName: workspace } } : null
  },
  // SCN-1: the repository is the item's subject
  'security.findings.new': ({ worst, count }) => {
    const key = FINDING_KEYS.get(worst)
    return key && typeof count === 'number' ? { key, values: { count } } : null
  },
  // SCN-4: which package it is stands on the page alone
  'security.packages.hit': ({ repositories }) => (typeof repositories === 'number' ? { key: 'web.notifications.inbox.packagesHit', values: { count: repositories } } : null),
  // QAL-1: the automation is the item's subject
  'automations.paused': ({ reason }) => {
    const key = AUTOMATION_PAUSED_KEYS.get(reason)
    return key ? { key, values: {} } : null
  },
  'automations.run_waits': ({ kind, count, date }, { locale }): NotificationDetail | null => {
    if (kind === 'last_day') return day(date, locale) ? { key: 'web.notifications.inbox.automationLastDay', values: { date: day(date, locale) } } : null
    return typeof count === 'number' ? { key: 'web.notifications.inbox.automationWaits', values: { count } } : null
  },
  'automations.needs_look': ({ reason, date }, { locale }): NotificationDetail | null => {
    if (reason === 'failed') return { key: 'web.notifications.inbox.automationFailed', values: {} }
    const key = reason === 'month_limit' ? 'web.notifications.inbox.automationMonthLimit' : reason === 'day_limit' ? 'web.notifications.inbox.automationDayLimit' : null
    return key && day(date, locale) ? { key, values: { date: day(date, locale) } } : null
  },
  'join_request.made': (payload, { somebody }) => {
    const domain = textOf(payload, 'domain')
    return domain ? { key: 'web.notifications.inbox.asksToJoin', values: { name: textOf(payload, 'personName') ?? somebody, domain } } : null
  },
  'role_request.made': (payload, { somebody }) => ({ key: 'web.notifications.inbox.asksForRole', values: { name: personName(payload.personName, somebody) } }),
  'setup.handover_finished': (payload, { somebody }) => isStep(payload.step) ? { key: `web.notifications.inbox.stepDone.${payload.step}`, values: { name: personName(payload.personName, somebody) } } : null,
  'setup.handover_ending': (payload, { somebody, locale }) => {
    const date = day(typeof payload.expiresAt === 'string' ? payload.expiresAt.slice(0, 10) : null, locale)
    return date && isStep(payload.step) ? { key: `web.notifications.inbox.stepEnds.${payload.step}`, values: { name: personName(payload.personName, somebody), date } } : null
  },
  'handover.left': (payload, { somebody }) => typeof payload.count === 'number' ? { key: 'web.notifications.email.handover.left.subject', values: { count: payload.count, name: personName(payload.personName, somebody) } } : null,
  // SGN-8: what the person's deputy did in their name; the document is the item's subject
  'specs.phase.done_for_you': ({ act, actorName }, { somebody }) => typeof act === 'string' && Object.hasOwn(DONE_FOR_YOU_KEYS, act) ? { key: DONE_FOR_YOU_KEYS[act]!, values: { actorName: personName(actorName, somebody) } } : null,
  'specs.change_request.decided': (payload, { somebody }) => ofRequest(payload, somebody, 'decided'),
  // the document is the item's subject; which words they were stands there, never here
  'specs.suggestion.decided': ({ decision, count, deciderName, hasReason }, { somebody }) => {
    const key = decision === 'rejected' && hasReason === true ? 'web.notifications.email.specs.suggestion.decided.withReason' : SUGGESTION_KEYS.get(decision)
    return key && typeof count === 'number' ? { key, values: { count, deciderName: personName(deciderName, somebody) } } : null
  },
  'specs.suggestion.proposed': ({ reason }) => (reason === 'paused' ? { key: 'web.notifications.inbox.suggestionsPaused', values: {} } : null),
  'specs.open_point.decided': (payload, { somebody }) => {
    const [key, pointKey] = [OPEN_POINT_KEYS.get(payload.outcome), textOf(payload, 'pointKey')]
    return key && pointKey ? { key, values: { pointKey, actorName: personName(payload.actorName, somebody) } } : null
  },
  'specs.project_request.received': (payload, { locale }) => projectRequestDetail('received', payload, locale),
  'specs.project_request.changed': (payload, { locale }) => projectRequestDetail(payload.kind, payload, locale),
  'specs.project_request.answered': (payload, { locale }) => projectRequestDetail(payload.kind, payload, locale),
  'specs.project_request.warning': (payload, { locale }) => projectRequestDetail(payload.kind, payload, locale),
  'specs.change_request.done_for_you': (payload, { somebody }) => ofRequest(payload, somebody, 'forYou'),
  'specs.work_item.unassigned': noLongerYours,
  'specs.work_item.taken_back': (payload) => {
    const pullRequest = textOf(payload, 'pullRequest')
    const [one, several] = payload.isStillDone === true ? ['web.notifications.inbox.itemTakenBackStillDone', 'web.notifications.inbox.itemsTakenBackStillDone'] : ['web.notifications.inbox.itemTakenBack', 'web.notifications.inbox.itemsTakenBack']
    return pullRequest ? { key: moreOf(payload) > 0 ? several! : one!, values: { pullRequest } } : null
  },
  'specs.open_point.unassigned': noLongerYours,
  'specs.test_bug.unassigned': noLongerYours,
  'specs.document.shared': (payload, { somebody }) => ({ key: 'web.notifications.email.specs.document.shared.subject_untitled', values: { actorName: personName(payload.actorName, somebody) } }),
  'specs.member.added': (payload, { somebody }) => textOf(payload, 'projectName') ? { key: 'web.notifications.email.specs.member.added.subject', values: { name: textOf(payload, 'projectName')!, actorName: personName(payload.actorName, somebody) } } : null,
  // the programme is the item's subject: a person who runs several projects must read which one it is about
  'specs.programme.joined': (payload) => {
    const projectKey = textOf(payload, 'projectKey')
    return projectKey ? { key: 'web.notifications.email.specs.programme.joined.subject', values: { projectKey } } : null
  },
  'skills.version.waits': (payload, words) => skillVersionDetail('waits', payload, words),
  'skills.version.decided': (payload, words) => skillVersionDetail(payload.decision, payload, words),
  'studio.access.let_in': (payload, { somebody }) => {
    const key = STUDIO_ACCESS_KEYS.get(payload.may)
    return key ? { key, values: { actorName: personName(payload.actorName, somebody) } } : null
  },
  'studio.lock.asked': (payload, words) => studioLockDetail('asked', payload, words),
  'studio.lock.ended': (payload, words) => studioLockDetail('ended', payload, words),
  'studio.note.named': ({ actorName }, { somebody }) => ({ key: 'web.notifications.inbox.noteNamed', values: { actorName: personName(actorName, somebody) } }),
  'studio.answer.not_right': ({ actorName, what, entryTitle }, { somebody }) => {
    const key = NOT_RIGHT_KEYS.get(String(what))
    return key && typeof entryTitle === 'string' ? { key, values: { actorName: personName(actorName, somebody), entry: entryTitle } } : null
  },
  'studio.release.waits': (payload, words) => studioReleaseDetail('waits', payload, words),
  'studio.release.decided': (payload, words) => studioReleaseDetail(payload.what, payload, words),
  'studio.promotion.waits': (payload, words) => studioPromotionDetail('waits', payload, words),
  'studio.promotion.decided': (payload, words) => studioPromotionDetail(payload.what, payload, words),
  'studio.library.waits': (payload, words) => studioLibraryDetail('waits', payload, words),
  'studio.library.decided': (payload, words) => studioLibraryDetail(payload.decision, payload, words),
  'studio.proposal.waits': (payload, words) => studioProposalDetail('waits', payload, words),
  'studio.proposal.decided': (payload, words) => studioProposalDetail(payload.decision, payload, words),
  'studio.rules.waits': (payload, words) => studioRulesDetail('waits', payload, words),
  'studio.rules.decided': (payload, words) => studioRulesDetail(payload.what, payload, words),
  'studio.agents.nobody': ({ count, personName: name }, { somebody }) => typeof count === 'number' ? { key: 'web.notifications.inbox.agentsOfNobody', values: { count, name: personName(name, somebody) } } : null,
  'studio.unit.no_administrator': ({ personName: name }, { somebody }) => ({ key: 'web.notifications.inbox.unitOfNobody', values: { name: personName(name, somebody) } }),
  'studio.part.opened': (payload) => {
    const name = textOf(payload, 'name')
    return name ? { key: 'web.notifications.inbox.partOpened', values: { name } } : null
  },
  'studio.trial.ends': (payload, { locale }) => {
    const date = day(textOf(payload, 'endsAt')?.slice(0, 10), locale)
    return date ? { key: 'web.notifications.inbox.trialEnds', values: { date } } : null
  },
  'studio.hosted.needs_you': ({ why }) => {
    const key = HOSTED_KEYS.get(why)
    return key ? { key, values: {} } : null
  },
  'studio.hosted.export_ready': (payload, { locale }) => {
    const date = day(textOf(payload, 'deletesAt')?.slice(0, 10), locale)
    return date ? { key: 'web.notifications.inbox.hosted.exportReady', values: { date } } : null
  },
  'studio.hosted.break': ({ from, until, minutes }, { locale }) => {
    const [began, ended] = [moment(from, locale), moment(until, locale)]
    if (!began) return null
    const values: Record<string, string | number> = ended ? { from: began, until: ended, count: Number(minutes) || 0 } : { from: began }
    return { key: ended ? 'web.notifications.inbox.hosted.breakEnded' : 'web.notifications.inbox.hosted.breakBegan', values }
  },
  'studio.hosted.planned': ({ from, until }, { locale }) => {
    const [begins, ends] = [moment(from, locale), moment(until, locale)]
    return begins && ends ? { key: 'web.notifications.inbox.hosted.planned', values: { from: begins, until: ends } } : null
  },
  'studio.hosted.limit': ({ what, level }) => {
    const key = HOSTED_LIMIT_KEYS.get(what)
    return key && typeof level === 'number' ? { key, values: { percent: level } } : null
  },
  'studio.hosted.help': (payload, { locale }) => {
    const [name, key] = [textOf(payload, 'name'), HOSTED_HELP_KEYS.get(payload.what)]
    return name && key ? { key, values: { name, until: moment(payload.until, locale) ?? '' } } : null
  },
  'studio.hosted.update': (payload, { locale }) => {
    const [version, key] = [textOf(payload, 'version'), HOSTED_UPDATE_KEYS.get(payload.what)]
    return version && key ? { key, values: { version, at: moment(payload.at, locale) ?? '' } } : null
  },
  'studio.hosted.restore': (payload, { locale, somebody }) => {
    const key = HOSTED_RESTORE_KEYS.get(payload.what)
    return key ? { key, values: { name: personName(payload.name, somebody), moment: moment(payload.moment, locale) ?? '' } } : null
  },
  'studio.hosted.takeaway': (payload, { locale }) => {
    const date = day(textOf(payload, 'deletesAt')?.slice(0, 10), locale)
    return date ? { key: 'web.notifications.inbox.hosted.takeaway', values: { date } } : null
  },
  'studio.given.decided': (payload) => {
    const [name, key] = [textOf(payload, 'name'), GIVEN_KEYS.get(payload.what)]
    return name && key ? { key, values: { name } } : null
  },
  'studio.given.ended': (payload) => {
    const [name, from] = [textOf(payload, 'name'), textOf(payload, 'from')]
    return name && from ? { key: 'web.notifications.inbox.given.ended', values: { name, from } } : null
  },
  'studio.given.answered': (payload) => {
    const name = textOf(payload, 'name')
    return name ? { key: 'web.notifications.inbox.given.answered', values: { name } } : null
  },
  'studio.finding.critical': (payload) => findingDetail(payload),
  'studio.finding.back': (payload) => findingDetail(payload),
  'studio.finding.given': (payload, { locale, somebody }) => {
    const [name, until] = [textOf(payload, 'name'), day(payload.until, locale)]
    const values = { name: name ?? '', actorName: personName(payload.actorName, somebody), until }
    return name ? { key: until ? 'web.notifications.inbox.finding.givenUntil' : 'web.notifications.email.studio.finding.given.subject', values } : null
  },
  'studio.findings.digest': ({ agents, moreOpen, every }) => {
    if (!Array.isArray(agents) || typeof moreOpen !== 'number') return null
    const count = (agents as Array<{ open?: unknown }>).reduce((sum, { open }) => sum + (typeof open === 'number' ? open : 0), moreOpen)
    return { key: every === 'week' ? 'web.notifications.email.studio.findings.digest.subject.week' : 'web.notifications.email.studio.findings.digest.subject.day', values: { count } }
  },
  'studio.all_runtimes.weekly': ({ from, to }, { locale }) => {
    const [first, last] = [day(from, locale), day(to, locale)]
    return first && last ? { key: 'web.notifications.inbox.weekOfAllRuntimes', values: { from: first, to: last } } : null
  },
  'handover.passed_on': (payload, { somebody }) => {
    // of several somebody was asked for, a no says which one it is about
    const connectionName = payload.kind === 'declined' ? textOf(payload, 'connectionName') : null
    const declined: NotificationDetail | null = connectionName ? { key: 'web.notifications.email.handover.declined.subjectOf', values: { connectionName, actorName: personName(payload.actorName, somebody) } } : null
    if (declined) return declined
    const key = HANDOVER_KEYS.get(payload.kind)
    return key && typeof payload.count === 'number' ? { key, values: { count: payload.count, actorName: personName(payload.actorName, somebody) } } : null
  },
  'guest.document_added': (payload, { somebody }) => typeof payload.documents === 'number' ? { key: 'web.notifications.email.guest.document_added.subject', values: { count: payload.documents, inviterName: personName(payload.inviterName, somebody) } } : null,
  'guest.project_added': (payload, { somebody }) => textOf(payload, 'projectName') ? { key: 'web.notifications.email.guest.project_added.subject', values: { projectName: textOf(payload, 'projectName')!, inviterName: personName(payload.inviterName, somebody) } } : null,
  'guest.invitation_accepted': (payload, { somebody }) => ({ key: 'web.notifications.email.guest.invitation_accepted.subject', values: { guestName: textOf(payload, 'guestName') ?? textOf(payload, 'domain') ?? somebody } }),
  'ending.near': (payload, { locale }) => {
    const date = day(payload.lastDay, locale)
    const name = textOf(payload, 'name')
    const kind = ENDINGS.get(payload.kind)
    return date && name && kind ? { key: `web.notifications.email.ending.near.${kind}.${payload.over === true ? 'over' : 'ends'}`, values: { name, date } } : null
  },
  'guest.access_ending': (payload, { somebody, locale }) => ({ key: 'web.notifications.email.guest.access_ending.subject', values: { name: textOf(payload, 'guestName') ?? textOf(payload, 'domain') ?? somebody, projectKey: textOf(payload, 'projectKey') ?? '', date: day(payload.endsOn, locale) } }),
  'guest.access_paused': counting('web.notifications.email.guest.access_paused.subject', 'guests'),
  'guest.review_due': counting('web.notifications.email.guest.review_due.subject', 'guests'),
  'member.access_ending': (payload, { locale }) => day(payload.endsOn, locale) ? { key: 'web.notifications.inbox.lastDay', values: { date: day(payload.endsOn, locale) } } : null,
  'specs.question_set.sent': counting('web.notifications.email.specs.question_set.sent.subject'),
  'specs.question_set.reminder': counting('web.notifications.email.specs.question_set.reminder.subject'),
  'specs.meeting.asked': counting('web.notifications.email.specs.meeting.asked.subject'),
  'specs.pages.sent': counting('web.notifications.email.specs.pages.sent.subject'),
  'specs.rule_checks.sent': counting('web.notifications.email.specs.rule_checks.sent.subject'),
  'specs.rule_checks.reminder': counting('web.notifications.email.specs.rule_checks.reminder.subject'),
  'specs.rule_samples.asked': inProject('web.notifications.email.specs.rule_samples.asked.subject'),
  'specs.old_system_files.ready': inProject('web.notifications.email.specs.old_system_files.ready.body'),
  'specs.old_system_files.failed': inProject('web.notifications.email.specs.old_system_files.failed.body'),
  'specs.parity.asked': inProject('web.notifications.email.specs.parity.asked.subject'),
  'specs.skill_proposal.for_you': inProject('web.notifications.email.specs.skill_proposal.for_you.subject'),
  'specs.knowledge_source.asked': inProject('web.notifications.email.specs.knowledge_source.asked.subject'),
  'specs.test_run.assigned': inProject('web.notifications.email.specs.test_run.assigned.subject'),
  'specs.expert_interview.sent': counting('web.notifications.email.specs.expert_interview.sent.subject'),
  'specs.expert_interview.done': counting('web.notifications.email.specs.expert_interview.done.subject'),
  'specs.source_questions.reminder': counting('web.notifications.email.specs.source_questions.reminder.subject'),
  'specs.alert.told': (payload) => {
    const key = ALERT_KEYS.get(payload.kind)
    return key && typeof payload.count === 'number' ? { key, values: { count: payload.count } } : null
  },
  'specs.source.changed': counting('web.notifications.email.specs.source.changed.subject'),
  'specs.controls.went_back': counting('web.notifications.email.specs.controls.went_back.subject'),
  // one message counts what waits in all projects of the organisation, and names the one that it came from
  'specs.drift.differences_waiting': (payload, words) => {
    const here = counting('web.notifications.email.specs.drift.differences_waiting.subject', 'differences')(payload, words)
    return here && typeof payload.elsewhere === 'number' && payload.elsewhere > 0 ? { key: 'web.notifications.differencesElsewhere', values: { ...here.values, elsewhere: payload.elsewhere } } : here
  },
  'specs.drift.person_left': (payload, { somebody }) => ({ key: 'web.notifications.email.specs.drift.person_left.subject', values: { name: personName(payload.personName, somebody), projectKey: textOf(payload, 'projectKey') ?? '' } }),
  'specs.repositories.unread': counting('web.notifications.email.specs.repositories.unread.subject', 'repositories'),
  'specs.release_fixes.missing': counting('web.notifications.email.specs.release_fixes.missing.subject', 'fixes'),
  'specs.standards.exception_requested': exceptionDetail('web.notifications.email.specs.standards.exception_requested.subject'),
  'specs.standards.exception_decided': (payload, words) => exceptionDetail(payload.decision === 'approved' ? 'web.notifications.email.specs.standards.exception_approved.subject' : 'web.notifications.email.specs.standards.exception_rejected.subject')(payload, words),
  'specs.standards.exception_ending': exceptionDetail('web.notifications.email.specs.standards.exception_ending.subject'),
  'specs.theme_live.ready': themeLiveDetail,
  'specs.theme_live.back': themeBackDetail,
  'specs.new_code.weekly': counting('web.notifications.email.specs.new_code.weekly.subject', 'fresh'),
  'specs.new_code.waiting': counting('web.notifications.email.specs.new_code.waiting.subject', 'folders'),
}
