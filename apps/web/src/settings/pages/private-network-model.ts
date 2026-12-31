/** MCH-12: what the card "Systems in your network" (`PrivateNetworkCard.tsx`) says about a relay, a system, its use and a refusal. */
import type { NetworkRelay, NetworkSystem, OpenFor, SetSystemAccessBody } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { formatList, formatNumber } from '../../format'
import { reasonOf } from '../../shell/errors'
import { sinceWhen } from '../../shell/relay-state'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export const PRIVATE_NETWORK_FLAG = 'cloud.private_network'
/** The search stands there from this many systems on. */
export const SEARCH_FROM = 10
export const SYSTEMS_REFRESH_MS = 30_000
/** So many relays are named beside the title. */
export const RELAYS_NAMED = 3
const DATABASES_NAMED = 5

export interface Words {
  key: string
  values?: Record<string, string | number>
}

export const isWeb = (system: Pick<NetworkSystem, 'kind'>): boolean => system.kind === 'https' || system.kind === 'http'
export const isOpen = ({ access }: Pick<NetworkSystem, 'access'>): boolean => access.openFor !== 'nobody' && !access.changed

/** The names of the databases that chats ask through a system, a few of them (WIS-4). */
export function databaseNames({ databases }: Pick<NetworkSystem, 'databases'>, t: TFunction, locale: string): string {
  const [named, more] = [databases.slice(0, DATABASES_NAMED).map(({ name }) => name), Math.max(0, databases.length - DATABASES_NAMED)]
  return formatList(more > 0 ? [...named, t('web.settings.systems.andMore', { count: more, number: formatNumber(more) })] : named, { locale })
}

const RELAY_KEYS = {
  connected: 'web.settings.systems.relay.connected',
  away: 'web.settings.systems.relay.away',
  unpaired: 'web.settings.systems.relay.unpaired',
  outdated: 'web.settings.systems.relay.outdated',
  old: 'web.settings.systems.relay.old',
} as const satisfies Record<NetworkRelay['state'], string>

export function relayWords(relay: Pick<NetworkRelay, 'name' | 'state' | 'lastSeenAt'>, locale: string, now: number, timeZone?: string): Words {
  const { name, state, lastSeenAt } = relay
  if (state === 'away' && lastSeenAt) return { key: RELAY_KEYS.away, values: { name, time: sinceWhen(lastSeenAt, locale, now, timeZone) } }
  return { key: state === 'away' ? RELAY_KEYS.unpaired : RELAY_KEYS[state], values: { name } }
}

/** Those that need somebody first, so that they are named. */
export const relaysByNeed = <R extends Pick<NetworkRelay, 'state'>>(relays: readonly R[]): R[] => [...relays.filter((r) => r.state !== 'connected'), ...relays.filter((r) => r.state === 'connected')]

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  unreachable: 'web.settings.systems.problem.unreachable',
  address_unknown: 'web.settings.systems.problem.addressUnknown',
  certificate_unknown: 'web.settings.systems.problem.certificateUnknown',
  credential_refused: 'web.settings.systems.problem.credentialRefused',
  host_not_listed: 'web.settings.systems.problem.hostNotListed',
  wrong_answer: 'web.settings.systems.problem.wrongAnswer',
  gone: 'web.settings.systems.problem.gone',
  name_taken: 'web.settings.systems.problem.nameTaken',
}
/** What is wrong with a system; a reason that a later relay says is worded in general. */
export const problemKey = (problem: string): string => (Object.hasOwn(PROBLEM_KEYS, problem) ? PROBLEM_KEYS[problem]! : 'web.settings.systems.problem.other')

const GB = 1024 ** 3
export type Used = { kind: 'none' } | { kind: 'bytes'; bytes: number } | { kind: 'calls' | 'connections'; count: number }
/** The one number that says most about the last days: how much came through where it was much, else how often. */
export function usedOf({ kind, used }: Pick<NetworkSystem, 'kind' | 'used'>): Used {
  if (used.connections === 0 && used.requests === 0) return { kind: 'none' }
  if (!isWeb({ kind })) return { kind: 'connections', count: used.connections }
  if (used.bytes >= GB) return { kind: 'bytes', bytes: used.bytes }
  return used.requests > 0 ? { kind: 'calls', count: used.requests } : { kind: 'connections', count: used.connections }
}

/** The names that a system is open for, as the table shows them: the first few, and how many more there are. */
export function namesOf({ access }: Pick<NetworkSystem, 'access'>, most = 3): { names: string[]; more: number } {
  const all = [...access.workspaces, ...access.repositories].map((one) => one.name)
  const shown = all.length === most + 1 ? all : all.slice(0, most)
  return { names: shown, more: all.length - shown.length }
}

/** The names that programs use besides the one in the address. */
export const otherNames = ({ hosts, address }: Pick<NetworkSystem, 'hosts' | 'address'>): string[] => {
  const host = address.replace(/^[a-z]+:\/\//, '').replace(/^\[([^\]]+)\].*$/, '$1').replace(/(?::\d+)?(?:\/.*)?$/, '')
  return hosts.filter((name) => name !== host.toLowerCase())
}

// ── for whom ─────────────────────────────────────────────────────────────────

export interface Named {
  id: string
  name: string
}
export interface Choice {
  openFor: OpenFor
  workspaces: readonly Named[]
  repositories: readonly Named[]
}
/** What the dialog begins with: how it is now. For one that is closed, all workspaces are not suggested: a person says it. */
export const choiceOf = ({ access }: Pick<NetworkSystem, 'access'>): Choice => ({ openFor: access.openFor, workspaces: access.workspaces, repositories: access.repositories })

export const isUnfinished = (choice: Choice): boolean => choice.openFor === 'some' && choice.workspaces.length + choice.repositories.length === 0
export const bodyOf = (choice: Choice, version: number): SetSystemAccessBody => ({
  openFor: choice.openFor,
  workspaceIds: choice.openFor === 'some' ? choice.workspaces.map((w) => w.id) : [],
  repositoryIds: choice.openFor === 'some' ? choice.repositories.map((r) => r.id) : [],
  version,
})
const ids = (all: readonly Named[]) => all.map((one) => one.id).sort().join()
/** Whether saving would change nothing. One that was closed because its address changed is opened by saving it as it stands. */
export const isSame = (choice: Choice, system: Pick<NetworkSystem, 'access'>): boolean => {
  const now = choiceOf(system)
  return !system.access.changed && choice.openFor === now.openFor && (choice.openFor !== 'some' || (ids(choice.workspaces) === ids(now.workspaces) && ids(choice.repositories) === ids(now.repositories)))
}
export const toggled = (all: readonly Named[], one: Named): Named[] => (all.some((other) => other.id === one.id) ? all.filter((other) => other.id !== one.id) : [...all, one])

/** Those whose name holds each of the words. */
export function found<T extends Named>(all: readonly T[], text: string): T[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length === 0 ? [...all] : all.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)))
}

const REFUSALS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'web.settings.systems.changedMeanwhile',
  gone: 'web.settings.systems.problem.gone',
  name_taken: 'web.settings.systems.problem.nameTaken',
}
/** `meanwhile`: the system as somebody else left it, whom the person has to be told of. */
export function accessProblem(error: unknown): { problem: SettingsProblem; meanwhile: NetworkSystem | null } {
  const reason = reasonOf(error)
  const details = (error as { details?: { system?: unknown } } | null)?.details
  if (reason && Object.hasOwn(REFUSALS, reason)) return { problem: { key: REFUSALS[reason]! }, meanwhile: reason === 'changed_meanwhile' && details?.system ? (details.system as NetworkSystem) : null }
  return { problem: settingsProblem(error), meanwhile: null }
}
