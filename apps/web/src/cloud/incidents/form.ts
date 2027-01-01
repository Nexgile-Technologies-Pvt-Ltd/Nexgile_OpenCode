/** The form of an agent that looks into alarms, with no React: what stands in it at first, what is wrong with it, and what is sent. */
import { ALARM_TOOLS, INCIDENT_LIMITS as L, INCIDENT_TELLS, READ_COMMAND, type AddIncidentAgentBody, type ChangeIncidentAgentBody, type IncidentAgent, type IncidentAgentChoices } from '@nexgile/platform-client'
import { dollarsIn } from '../amount'
import type { IncidentField } from './problems'

export interface Form {
  name: string
  projectIds: string[]
  tools: string[]
  severities: string[]
  services: string[]
  environments: string[]
  repositoryIds: string[]
  /** Empty: a new one is made. */
  workspaceId: string
  sources: string[]
  /** One in each line. */
  commands: string
  secrets: string[]
  note: string
  to: string
  roomId: string
  mayRepair: boolean
  budget: string
  perDay: string
  timeZone: string
}

const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string')
/** Whether this is a form that a tab kept: an older page may have kept another one. */
export function isForm(kept: unknown): kept is Form {
  if (typeof kept !== 'object' || kept === null) return false
  const form = kept as Record<string, unknown>
  return ['projectIds', 'tools', 'severities', 'services', 'environments', 'repositoryIds', 'sources', 'secrets'].every((name) => isList(form[name])) && typeof form.mayRepair === 'boolean'
    && ['name', 'workspaceId', 'commands', 'note', 'to', 'roomId', 'budget', 'perDay', 'timeZone'].every((name) => typeof form[name] === 'string')
}

/** The workspace that holds these repositories: the one that is chosen, as long as it does, else the first one, else none. */
export function workspaceFor(choices: Pick<IncidentAgentChoices, 'workspaces'>, repositoryIds: readonly string[], chosen: string): string {
  const fits = choices.workspaces.filter((one) => repositoryIds.length > 0 && repositoryIds.every((id) => one.repositoryIds.includes(id)))
  return (fits.find(({ id }) => id === chosen) ?? fits[0])?.id ?? ''
}

/** A new one: where there is only one thing to choose, it is chosen. */
export function firstForm(choices: IncidentAgentChoices, name: string, timeZone: string): Form {
  const heard = choices.projects.filter(({ hasAddress }) => hasAddress)
  const only = heard.length === 1 ? heard : choices.projects.length === 1 ? choices.projects : []
  const repositoryIds = choices.repositories.length === 1 ? [choices.repositories[0]!.id] : []
  return {
    name, projectIds: only.map(({ id }) => id), tools: [], severities: [], services: [], environments: [], repositoryIds, workspaceId: workspaceFor(choices, repositoryIds, ''), sources: [], commands: '', secrets: [], note: '',
    to: choices.channels.length > 0 ? 'channel' : 'nobody', roomId: choices.channels.length === 1 ? choices.channels[0]!.id : '', mayRepair: false, budget: String(L.budgetUsd.usual), perDay: String(L.perDay.usual), timeZone,
  }
}
export const formOf = (agent: IncidentAgent): Form => ({
  name: agent.name, projectIds: agent.projects.map(({ id }) => id), tools: [...agent.tools], severities: agent.severities, services: agent.services, environments: agent.environments, repositoryIds: agent.repositories.map(({ id }) => id),
  workspaceId: agent.workspace?.id ?? '', sources: agent.sources, commands: agent.readCommands.join('\n'), secrets: agent.secrets, note: agent.note ?? '', to: agent.tell, roomId: agent.roomId ?? '', mayRepair: agent.mayRepair,
  budget: String(agent.budgetUsd), perDay: String(agent.perDay), timeZone: agent.timeZone,
})

export const commandsIn = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim().replaceAll(/ {2,}/g, ' ')).filter(Boolean))]
const isWebhook = (address: string): boolean => {
  try {
    return new URL(address).protocol === 'https:'
  } catch {
    return false
  }
}
const isDaily = (typed: string): boolean => /^\d{1,3}$/.test(typed.trim()) && Number(typed) >= L.perDay.min && Number(typed) <= L.perDay.max

/** What the organisation allows for one thread, when that is less than what stands in the form: then it counts, and the form says so. */
export const lessThanTyped = (typed: string, mostUsd: number): number | null => ((dollarsIn(typed, L.budgetUsd) ?? 0) > mostUsd ? mostUsd : null)

/** The fields that somebody has to look at again. `was`: the agent that is changed; its webhook stays when no new address is typed. */
export function wrongIn(form: Form, address: string, was: IncidentAgent | null): IncidentField[] {
  const commands = commandsIn(form.commands)
  const keepsAddress = was?.tell === 'webhook' && address.trim() === ''
  return [
    ...(form.name.trim() === '' ? ['name' as const] : []),
    ...(form.projectIds.length === 0 && !(was && was.otherProjects > 0) ? ['projectIds' as const] : []), ...(form.projectIds.length > L.projects ? ['projectIds' as const] : []),
    ...(form.repositoryIds.length === 0 || form.repositoryIds.length > L.repositories ? ['repositoryIds' as const] : []),
    ...(commands.length > L.readCommands || commands.some((one) => one.length > L.readCommand || !READ_COMMAND.test(one) || !one.includes(' ')) ? ['readCommands' as const] : []),
    ...(form.to === 'webhook' && !keepsAddress && !isWebhook(address.trim()) ? ['address' as const] : []), ...(form.to === 'channel' && form.roomId === '' ? ['roomId' as const] : []),
    ...(dollarsIn(form.budget, L.budgetUsd) === null ? ['budgetUsd' as const] : []), ...(isDaily(form.perDay) ? [] : ['perDay' as const]),
  ]
}

function settingsOf(form: Form) {
  return {
    name: form.name.trim(), tools: ALARM_TOOLS.filter((tool) => form.tools.includes(tool)), severities: form.severities, services: form.services, environments: form.environments, repositoryIds: form.repositoryIds,
    workspaceId: form.workspaceId || null, sources: form.sources, readCommands: commandsIn(form.commands), secrets: form.secrets, note: form.note.trim() || null, mayRepair: form.mayRepair, budgetUsd: dollarsIn(form.budget, L.budgetUsd)!,
    perDay: Number(form.perDay), timeZone: form.timeZone,
  }
}
function tellOf(form: Form, address: string): AddIncidentAgentBody['tell'] {
  const to = INCIDENT_TELLS.find((one) => one === form.to) ?? 'nobody'
  return to === 'webhook' ? { to, address: address.trim() } : to === 'channel' ? { to, roomId: form.roomId } : { to }
}
export const addBody = (form: Form, address: string): AddIncidentAgentBody => ({ ...settingsOf(form), projectIds: form.projectIds, tell: tellOf(form, address) })
export function changeBody(form: Form, address: string, was: IncidentAgent): ChangeIncidentAgentBody {
  const keepsAddress = form.to === 'webhook' && was.tell === 'webhook' && address.trim() === ''
  return { ...settingsOf(form), version: was.version, ...(form.projectIds.length > 0 && { projectIds: form.projectIds }), ...(!keepsAddress && { tell: tellOf(form, address) }) }
}
