/** What the assistant proposed for a sentence that needs a system (CNX-12), held against the project as it is now. Pure. */
import { SUMMARIES, type AppSummary } from '@nexgile/agent-connectors/catalogue'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, type PartName } from '@nexgile/agent-spec/schema'
import type { StudioFit } from '@nexgile/platform-client'
import { idsOf } from '../edit/new-things'
import type { Thing } from '../edit/things'
import { connectionsOf, type What } from './take'

type ReadyFit = Extract<StudioFit, { kind: 'ready' }>
const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What of the project does this already: a read, an action, or the workflow that it starts. */
function takenIn(files: PackageFiles, { app, does, id }: ReadyFit, connections: ReadonlySet<unknown>): Thing | null {
  const isIt = (part: PartName, one: string): boolean => {
    const value = lookAt(files, filePath(part, one))?.value
    if (!isFields(value)) return false
    if (part !== 'workflows') return connections.has(value.connection) && isFields(value.call) && value.call.action === id
    return Array.isArray(value.triggers) && value.triggers.some((trigger) => isFields(trigger) && trigger.kind === 'app' && trigger.start === id && connections.has(trigger.connection))
  }
  if (connections.size === 0 || app === '') return null
  for (const part of does === 'start' ? (['workflows'] as const) : (['actions', 'reads'] as const)) {
    const found = idsOf(files, part).find((one) => isIt(part, one))
    if (found !== undefined) return { part, id: found }
  }
  return null
}

export type Standing = { is: 'there'; thing: Thing } | { is: 'connected' | 'notConnected' | 'inMap' | 'gone' }
/** `gone`: the catalogue does not have it any more, so nobody can use it. */
export function standingOf(files: PackageFiles, fit: StudioFit, apps: readonly AppSummary[] = SUMMARIES): Standing {
  if (fit.kind === 'entry') return { is: 'inMap' }
  const connections = new Set<unknown>(connectionsOf(files, fit.app).map(({ name }) => name))
  const thing = takenIn(files, fit, connections)
  if (thing) return { is: 'there', thing }
  if (!isInCatalogue(whatOf(fit), apps)) return { is: 'gone' }
  return { is: connections.size > 0 ? 'connected' : 'notConnected' }
}

export const whatOf = ({ app, does, id }: ReadyFit): What => ({ app, kind: does, id })
const isInCatalogue = ({ app, kind, id }: What, apps: readonly AppSummary[]): boolean => {
  const summary = apps.find((one) => one.id === app)
  return (kind === 'start' ? summary?.starts : summary?.actions)?.some((one) => one.id === id) === true
}

/** The form of a ready connection as a part of an address: `todoist/action/make-task`. */
export const readyName = ({ app, kind, id }: What): string => `${app}/${kind}/${id}`
/** Null: the address names nothing that the catalogue has, so the person finds it in the list. */
export function whatOfName(name: string, apps: readonly AppSummary[] = SUMMARIES): What | null {
  const [app = '', kind, id = '', ...rest] = name.split('/')
  if ((kind !== 'action' && kind !== 'start') || rest.length > 0) return null
  const what: What = { app, kind, id }
  return isInCatalogue(what, apps) ? what : null
}
