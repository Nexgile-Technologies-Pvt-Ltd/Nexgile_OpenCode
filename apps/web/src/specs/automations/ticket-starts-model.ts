/**
 * The words and rules of **Starts from a ticket** (DOR-7, docs/cloud/agents-in-tickets.md), without React: who may give the agent work, what
 * is missing before a ticket can, why it does not work now, and the sentence of a refused change. The server decides every request.
 */
import { AUTOMATION_LABEL_STARTER_ROLES, type AutomationStartedBy, type TicketStartMissing, type TicketStartsProject, type UpdateTicketStartsBody } from '@nexgile/platform-client'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { ROLE_KEYS } from '../components/parts'
import { failure } from '../trackers/model'
import { lineProblem } from './overview-model'

type Words = { key: string; values?: Record<string, string | number> }
type Translate = (key: string, values?: Record<string, string | number>) => string
type Starters = TicketStartsProject['startedBy']

export const TICKET_AGENTS_FLAG = 'cloud.ticket_agents'
/** What one row can switch. */
export type TicketSwitch = 'label' | 'assigned' | 'mentioned'
export const SWITCH_KEYS: Readonly<Record<TicketSwitch, { column: string; name: string }>> = {
  label: { column: 'specs.automations.tickets.column.label', name: 'specs.automations.tickets.switch.label' },
  assigned: { column: 'specs.automations.tickets.column.assigned', name: 'specs.automations.tickets.switch.assigned' },
  mentioned: { column: 'specs.automations.tickets.column.mentioned', name: 'specs.automations.tickets.switch.mentioned' },
}
/** What the agent writes into a ticket, in the order in which it is there. */
export const WRITES: ReadonlyArray<{ what: 'status' | 'questions' | 'report'; key: string }> = [
  { what: 'status', key: 'specs.automations.tickets.writes.status' },
  { what: 'questions', key: 'specs.automations.tickets.writes.questions' },
  { what: 'report', key: 'specs.automations.tickets.writes.report' },
]

export const MISSING_KEYS: Readonly<Record<TicketStartMissing, string>> = {
  not_supported: 'specs.automations.tickets.missing.notSupported',
  sync_off: 'specs.automations.tickets.missing.syncOff',
  no_webhook: 'specs.automations.tickets.missing.noWebhook',
  no_writer: 'specs.automations.tickets.missing.noWriter',
}

/** Editors and everybody above them: how the settings begin. */
const isEditors = (roles: readonly string[]) => AUTOMATION_LABEL_STARTER_ROLES.every((r) => roles.includes(r))

/** "Editors of the project", "Owner, Admin and 2 people". */
export function startersText(by: Starters, t: Translate, list: (items: string[]) => string): string {
  const roles = isEditors(by.roles) ? [t('specs.automations.tickets.who.editors')] : AUTOMATION_LABEL_STARTER_ROLES.filter((r) => by.roles.includes(r)).map((r) => t(ROLE_KEYS[r]))
  const people = by.people.length > 2 ? [t('specs.automations.tickets.who.people', { count: by.people.length })] : by.people.map((p) => p.displayName ?? t('specs.automations.person.deleted'))
  return list([...roles, ...people])
}

const isSame = (a: Starters, b: Starters): boolean => {
  const of = (s: Starters) => [...s.roles, ...s.people.map((p) => p.userId)].sort().join(' ')
  return of(a) === of(b)
}
/** Who may start the agent with a ticket of this project; `label`: when that is somebody else for the label. */
export function whoMayStart(p: Pick<TicketStartsProject, 'assigned' | 'mentioned' | 'startedBy' | 'label'>): { who: Starters | null; label: Starters | null } {
  const label = p.label.on ? p.label.startedBy : null
  if (!p.assigned && !p.mentioned) return { who: label, label: null }
  return { who: p.startedBy, label: label && !isSame(label, p.startedBy) ? label : null }
}

/** Why tickets of this project start nothing now although they should. */
export function stateOf(p: Pick<TicketStartsProject, 'kind' | 'missing' | 'problem' | 'assigned' | 'mentioned'>): (Words & { tone: 'note' | 'bad'; setUp: boolean }) | null {
  const isOn = p.assigned || p.mentioned
  if (p.missing) return { key: MISSING_KEYS[p.missing], tone: isOn ? 'bad' : 'note', setUp: p.missing !== 'not_supported' }
  if (!isOn || p.problem === null) return null
  if (p.problem === 'comment_refused') return { key: 'specs.automations.tickets.problem.commentRefused', tone: 'bad', setUp: false }
  const { key, values } = failure(p.problem, p.kind)
  return { key, ...(values && { values }), tone: 'bad', setUp: false }
}
/** Whether a switch of the row can be pressed: off always, on only when nothing is missing. */
export const canSwitch = (p: Pick<TicketStartsProject, 'missing' | 'assigned' | 'mentioned'>, what: TicketSwitch, mayChange: boolean): boolean => mayChange && (what === 'label' || p[what] || p.missing === null)

/** Why a change was refused. `stale`: somebody else changed it, and it is read again. */
export function ticketStartsProblem(error: unknown): SettingsProblem & { stale?: true } {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.automations.tickets.changedMeanwhile', stale: true }
  const reason = reasonOf(error) ?? ''
  if (code === 'conflict' && Object.hasOwn(MISSING_KEYS, reason)) return { key: MISSING_KEYS[reason as TicketStartMissing], stale: true }
  if (code === 'conflict' && reason === 'tracker_refused') {
    const { key, values } = failure(detailString(error, 'problem') ?? null)
    return { key, ...(values && { values }) }
  }
  return settingsProblem(error)
}
/** The same for the label, which is an automation of the project. */
export function labelProblem(error: unknown): SettingsProblem {
  const { key, values } = lineProblem(error)
  return { key, ...(values && { values: values as Record<string, string | number> }), ...(settingsProblem(error).silent && { silent: true }) }
}

// ── the dialog ───────────────────────────────────────────────────────────────

export interface TicketStartsDraft {
  roles: AutomationStartedBy['roles']
  people: string[]
  repositoryId: string | null
}
export const draftOf = (p: Pick<TicketStartsProject, 'startedBy' | 'repository'>): TicketStartsDraft => ({ roles: p.startedBy.roles, people: p.startedBy.people.map((x) => x.userId), repositoryId: p.repository?.id ?? null })

/** What the save asks for; null: nothing is another one. */
export function changeOf(p: Pick<TicketStartsProject, 'startedBy' | 'repository' | 'version'>, draft: TicketStartsDraft): UpdateTicketStartsBody | null {
  const was = draftOf(p)
  const of = (d: TicketStartsDraft) => [...d.roles, ...d.people].sort().join(' ')
  const who = of(was) !== of(draft)
  const where = was.repositoryId !== draft.repositoryId
  return who || where ? { ...(who && { startedBy: { roles: draft.roles, people: draft.people } }), ...(where && { repositoryId: draft.repositoryId }), version: p.version } : null
}
export const namesNobody = (d: Pick<TicketStartsDraft, 'roles' | 'people'>): boolean => d.roles.length === 0 && d.people.length === 0
