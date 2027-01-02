/**
 * CTL-6: the rules that hold for one chat or thread in this process, beside what the organisation's managed settings say for all of them.
 *
 * In a workspace of the cloud its runner says them (`apps/cloud-runner/src/rules`): those of the workspace and its repositories, of the people behind the chat,
 * of the scheduled task or the door that it came from. Everywhere else nobody says any, and nothing changes. Browser-safe.
 */
import type { RuleKind } from '@nexgile/platform-client'
import type { ManagedSettings } from '../managed-settings/types.ts'
import { bothLists, type HeldRules, joinRules, SHARING_ORDER, type SharingReach } from './join.ts'
import { noteRefusedWork } from './refused-work.ts'

export interface RulesInForce {
  rules: HeldRules
  /** The names of the sets that make a rule so. */
  saidBy: Partial<Record<RuleKind, readonly string[]>>
  /** Why more holds than usual, for the end of a sentence: the platform was not heard for a day. */
  because?: string
}
/** `null`: for work that belongs to no chat, such as the settings of the workspace. */
export type RulesOfSession = (sessionId: string | null) => RulesInForce | null
/** For work that has no chat yet, by what it comes from (`person:<id>`, `task:<id>`, `automation:<id>`, `door:<name>`). */
export type RulesOfWork = (from: readonly string[]) => RulesInForce | null

let source: RulesOfSession | null = null
let sourceOfWork: RulesOfWork | null = null

export function setRulesOfSessions(rules: RulesOfSession | null, ofWork: RulesOfWork | null = null): void {
  source = rules
  sourceOfWork = ofWork
}

/** What is asked about now by code that names no chat itself. */
let now: (() => RulesInForce | null | undefined) | null = null
let chat: string | undefined
function during<T>(rules: typeof now, read: () => T, of?: string): T {
  const before = [now, chat] as const
  ;[now, chat] = [rules, of]
  try {
    return read()
  } finally {
    ;[now, chat] = before
  }
}
/** The chat inside whose `forChat` this is asked, for what else holds for one chat only (`agent/session-limits.ts`). */
export const chatNow = (): string | undefined => chat
/** What reads the rules without a chat inside `read` gets those of work that comes from there. Only for what answers at once, not for a promise. */
export const forWorkFrom = <T>(from: readonly string[], read: () => T): T => during(() => sourceOfWork?.(from), read)
/** The same for a chat. */
export const forChat = <T>(sessionId: string | null | undefined, read: () => T): T => during(() => source?.(sessionId || null), read, sessionId || undefined)

/** The same for rules that somebody put together, such as those of all the people at one terminal. */
export const underRules = <T>(rules: HeldRules, read: () => T): T => during(() => ({ rules, saidBy: {} }), read)

const inForce = (sessionId: string | null | undefined): RulesInForce | null => (!sessionId && now ? now() : source?.(sessionId || null)) ?? null

/** Where nobody says any. */
export const NO_RULES: RulesInForce = { rules: {}, saidBy: {} }

/** What holds for this chat, or for the workspace alone without one; nothing where nobody says any. */
export const rulesOfSession = (sessionId: string | null | undefined): HeldRules => rulesInForce(sessionId).rules

/** The same with the names of the sets. */
export const rulesInForce = (sessionId: string | null | undefined): RulesInForce => inForce(sessionId) ?? NO_RULES

/** Which sets make a rule of this chat so, for the end of a sentence: ` (set of rules: Strict)`. Empty where no set says it. */
export const saidBySets = (sessionId: string | null | undefined, kind: RuleKind): string => saidBy(inForce(sessionId), kind)

export function saidBy(rules: RulesInForce | null, kind: RuleKind): string {
  const names = rules?.saidBy[kind] ?? []
  const because = rules?.because
  if (names.length === 0) return because && rules?.rules[kind] !== undefined ? ` (${because})` : ''
  return ` (set${names.length > 1 ? 's' : ''} of rules: ${names.join(', ')}${because ? `; ${because}` : ''})`
}

/** What holds for work that has no chat yet. */
export const rulesOfWork = (from: readonly string[]): RulesInForce | null => sourceOfWork?.(from) ?? null

/** Why something from there that somebody wants to share now does not go to so many people, or undefined when it may. */
export function sharingRefusal(from: readonly string[], reach: SharingReach): string | undefined {
  const held = rulesOfWork(from)
  const most = held?.rules.sharing
  if (most === undefined || SHARING_ORDER.indexOf(reach) <= SHARING_ORDER.indexOf(most)) return undefined
  noteRefusedWork({ by: 'rules', what: 'sharing', from })
  return `The rules do not let you share this${most === 'nobody' ? '' : ' so far'}${saidBy(held, 'sharing')}.`
}

/** The managed settings with these rules in them, for everything that reads managed settings. The object itself where the rules say nothing of them. */
export function withRules(settings: ManagedSettings, { models, sources, mode }: HeldRules): ManagedSettings {
  if (!models && !sources && !mode) return settings
  return {
    ...settings,
    ...(models && { allowedModels: settings.allowedModels ? bothLists(settings.allowedModels, models) : models }),
    ...(sources && { allowedMcpServers: settings.allowedMcpServers ? bothLists(settings.allowedMcpServers, sources) : sources }),
    ...(mode && { highestPermissionMode: joinRules([{ mode }, ...(settings.highestPermissionMode ? [{ mode: settings.highestPermissionMode }] : [])]).mode }),
  }
}

/** What the process of an agent holds itself, because its commands and the pages that it fetches start there: the program that knows the rules tells it. */
export interface ProcessRules extends RulesInForce {
  /** Of all the rules only the addresses. */
  rules: Pick<HeldRules, 'network'>
  /** Variables of the process that a command does not get any more. */
  without: string[]
}

/** Whether these rules let a host be reached: `example.com`, `*.example.com` (which holds `example.com` too), each on every port or on the one it names. */
export function hostAllowedByRules({ network }: HeldRules, host: string, port: number): boolean {
  if (!network) return true
  const name = host.toLowerCase().replace(/\.$/, '')
  return network.some((entry) => {
    const [, pattern = entry, only] = /^(.*?)(?::(\d+))?$/.exec(entry) ?? []
    return (only === undefined || Number(only) === port) && (pattern.startsWith('*.') ? name === pattern.slice(2) || name.endsWith(pattern.slice(1)) : name === pattern)
  })
}

/** What a command, a terminal or the browser reads when the rules keep it from an address. Without it people looked for the address in Network access, where it was. */
export const addressRuledOut = (host: string, port: number, rules: RulesInForce): string =>
  `The rules that hold here do not let it reach ${port === 80 || port === 443 ? host : `${host.includes(':') ? `[${host}]` : host}:${port}`}${saidBy(rules, 'network')}.${rules.because ? '' : ' An owner or admin of the organisation can add this address to those rules in Settings > Rule sets.'}`
