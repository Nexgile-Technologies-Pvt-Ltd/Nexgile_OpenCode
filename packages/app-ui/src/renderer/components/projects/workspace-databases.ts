/** The rules behind the card "Databases beside the workspace" of a workstream's Environment (MCH-6): what somebody typed, and what the state says about it. */
import { choiceProblem, SIDE_SERVICE_KINDS, type SideServiceChoice, type SideServiceKind, type SideServiceProblem, type SideServiceState, type SideServicesState } from '@nexgile/shared/protocol'

/** Nothing is shown where the host has no such state, and while the organisation has none. */
export function showsDatabases(state: SideServicesState | null): state is SideServicesState {
  return state !== null && state.isOffered && state.services.length > 0
}

export const choiceOf = ({ isOn, version, port, fill, variables }: SideServiceChoice): SideServiceChoice => ({ isOn, version, port, fill, variables: [...variables] })

/** What is typed for one of them and not saved yet; null: nobody typed there, so the state is shown. */
export interface DatabaseTyped {
  fill: string | null
  port: string | null
  variables: string | null
}
export const NOTHING_TYPED: DatabaseTyped = { fill: null, port: null, variables: null }

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const typedKey = (workspaceId: string, kind: SideServiceKind): string => `nexgile:databases-typed:${workspaceId}:${kind}`

/** What was typed waits in this tab, so that it is there again after a new sign-in, a reload, or when somebody looked elsewhere meanwhile. */
export function keptTyped(workspaceId: string, kind: SideServiceKind, storage: () => Store = () => window.sessionStorage): DatabaseTyped {
  try {
    const { fill, port, variables } = JSON.parse(storage().getItem(typedKey(workspaceId, kind)) ?? '{}') as Partial<Record<keyof DatabaseTyped, unknown>>
    const text = (value: unknown) => (typeof value === 'string' ? value : null)
    return { fill: text(fill), port: text(port), variables: text(variables) }
  } catch {
    return NOTHING_TYPED
  }
}

export function keepTyped(workspaceId: string, kind: SideServiceKind, typed: DatabaseTyped, storage: () => Store = () => window.sessionStorage): void {
  try {
    if (Object.values(typed).every((value) => value === null)) storage().removeItem(typedKey(workspaceId, kind))
    else storage().setItem(typedKey(workspaceId, kind), JSON.stringify(typed))
  } catch { /* A browser that keeps nothing */ }
}

export const variablesText = (names: readonly string[]): string => names.join(', ')

/** A path as people write it: `./db/seed.sql`, with a space behind it. */
const pathOf = (text: string): string => text.trim().replace(/^(?:\.\/)+/, '')

/** The choice with what is typed, and why it cannot be saved. */
export function typedChoice(service: SideServiceState, typed: DatabaseTyped, all: readonly SideServiceState[]): { choice: SideServiceChoice; isChanged: boolean; problem: SideServiceProblem | null } {
  const choice: SideServiceChoice = {
    ...choiceOf(service),
    ...(typed.fill === null ? {} : { fill: pathOf(typed.fill) }),
    ...(typed.port === null ? {} : { port: /^\s*\d{1,5}\s*$/.test(typed.port) ? Number(typed.port) : Number.NaN }),
    ...(typed.variables === null ? {} : { variables: typed.variables.split(/[\s,;]+/).filter(Boolean) }),
  }
  const others = Object.fromEntries(all.filter((one) => one.kind !== service.kind).map((one) => [one.kind, one])) as Partial<Record<SideServiceKind, SideServiceChoice>>
  return { choice, isChanged: JSON.stringify(choice) !== JSON.stringify(choiceOf(service)), problem: choiceProblem(service.kind, choice, others) }
}

/** The names under which most programs look for the whole address; the others are named below. */
export const addressNames = (service: Pick<SideServiceState, 'names' | 'variables'>): string[] => service.names.filter((name) => name.endsWith('_URL') || service.variables.includes(name))

/** The file that is named now has not filled it: it was named later, when something was in there already. */
export function waitsForEmptying(service: SideServiceState): boolean {
  return (service.status === 'ready' || service.status === 'asleep') && service.fill !== '' && service.filled?.path !== service.fill
}

export const inOrder = (services: readonly SideServiceState[]): SideServiceState[] => SIDE_SERVICE_KINDS.flatMap((kind) => services.filter((one) => one.kind === kind))
