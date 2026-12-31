/** Which connection a run works with (TOL-2, #2151). It is decided once, before anything runs, and stands in the run from then on. */
import { connectionsReached } from '@nexgile/agent-spec/changes'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Accounts } from '../gateway/parts.ts'
import { type Choice, type ChoicesOfConnection, choicesOf, type ConnectionChoices } from './setting.ts'

/** What a start names: `{ supplier: 'south' }`. */
export type NamedChoices = Readonly<Record<string, string>>
/** What stands in the run: the key, and the connection of the area behind it at that time. */
export type RunConnections = Readonly<Record<string, { key: string; connection: string }>>

/**
 * Who chooses. `area`: an administrator has written the choice into the settings, for a schedule or an address for events, or nobody is there who could
 * be asked. A person who works through a program has the rights of both.
 */
export type Chooser = 'area' | { roles: Iterable<string>; keys: Iterable<string> }

export interface WrongChoice {
  /** The connection as the package calls it. Null: what was named is none of this start, and stands in no message because it can hold anything. */
  connection: string | null
  message: string
}
export type Chosen = { connections: RunConnections | null } | { wrong: WrongChoice[] }

/** In a sentence. A person finds the others in the form, and a program in the list of the starts. */
const MOST_NAMED = 20

export function mayChoose({ for: who }: Pick<Choice, 'for'>, chooser: Chooser): boolean {
  if (who === undefined || chooser === 'area') return true
  const has = (names: Iterable<string>, list: readonly string[] = []): boolean => [...names].some((name) => list.includes(name))
  return has(chooser.roles, who.roles) || has(chooser.keys, who.keys)
}

/** Those that this one may use, in the order of their keys. */
export const openChoices = ({ choices }: ChoicesOfConnection, chooser: Chooser): Array<Choice & { key: string }> =>
  Object.entries(choices).flatMap(([key, one]) => (mayChoose(one, chooser) ? [{ key, ...one }] : [])).sort((a, b) => (a.key < b.key ? -1 : 1))

/** One name of a package, for whoever fills in the form of a start. */
export interface ChoicesToSee {
  /** As the package calls it, and as a start names it. */
  name: string
  title: string | null
  /** The key that a start without one gets. Null: there is none, or it is not for this caller. */
  usual: string | null
  /** In the order of their titles. */
  choices: Array<{ key: string; title: string; connection: string; isForYou: boolean; for: Choice['for'] | null }>
}
const TITLES = new Intl.Collator('en', { numeric: true })
/** As people look for them: "Shop 2" before "Shop 10". */
export const byTitle = (a: { key: string; title: string }, b: { key: string; title: string }): number => TITLES.compare(a.title, b.title) || (a.key < b.key ? -1 : 1)

export const choicesToSee = (those: ReadonlyMap<string, ChoicesOfConnection>, chooser: Chooser): ChoicesToSee[] =>
  [...those].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { title, usual, choices }]) => ({
    name, title: title ?? null, usual: usual !== undefined && mayChoose(choices[usual]!, chooser) ? usual : null,
    choices: Object.entries(choices)
      .map(([key, one]) => ({ key, title: one.title ?? key, connection: one.connection, isForYou: mayChoose(one, chooser), for: one.for ?? null }))
      .sort(byTitle),
  }))

const reachedBy = new WeakMap<AgentPackage, Map<string, Set<string>>>()
/** Of a release, which never changes: what its workflow or its agent comes to. */
function reached(pkg: AgentPackage, from: ChoiceStart): Set<string> {
  const known = reachedBy.get(pkg) ?? new Map<string, Set<string>>()
  reachedBy.set(pkg, known)
  const key = `${from.part}/${from.id}`
  const names = known.get(key) ?? connectionsReached(pkg, from)
  known.set(key, names)
  return names
}
export interface ChoiceStart {
  part: 'workflows' | 'agents'
  id: string
}

/** What this start can choose, by the names of the package: only what it comes to. */
export function choicesOfStart(all: ConnectionChoices, pkg: AgentPackage, from: ChoiceStart): Map<string, ChoicesOfConnection> {
  const those = choicesOf(all, pkg.manifest.name)
  if (those.size === 0) return those
  const names = reached(pkg, from)
  return new Map([...those].filter(([name]) => names.has(name)))
}

/**
 * The connections of a new run. A key that is not there and one that this caller may not use get the same answer, which names those that they may use and no
 * others: else anybody could find out what an area keeps for somebody else. `start`: the start of the workflow, for which the setting itself can name one.
 */
export function choose(all: ConnectionChoices, pkg: AgentPackage, from: ChoiceStart, named: NamedChoices | undefined, chooser: Chooser, start?: string): Chosen {
  const those = choicesOfStart(all, pkg, from)
  const connections: Record<string, { key: string; connection: string }> = {}
  const wrong: WrongChoice[] = []
  if (Object.keys(named ?? {}).some((name) => !those.has(name))) {
    wrong.push({ connection: null, message: those.size === 0 ? 'There is nothing to choose for this start. Leave "connections" out.' : `Only ${listed([...those.keys()].sort())} can be chosen for this start.` })
  }
  for (const [name, one] of [...those].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const key = named && Object.hasOwn(named, name) ? named[name]! : start !== undefined && one.starts && Object.hasOwn(one.starts, start) ? one.starts[start] : undefined
    const at = key ?? one.usual
    const choice = at !== undefined && Object.hasOwn(one.choices, at) ? one.choices[at]! : undefined
    if (at !== undefined && choice && mayChoose(choice, chooser)) connections[name] = { key: at, connection: choice.connection }
    else if (chooser === 'area') wrong.push({ connection: name, message: at === undefined ? 'It is not said for this start, and this area has no usual one.' : 'What is said for this start is none of the choices.' })
    else wrong.push({ connection: name, message: `${key !== undefined ? 'This choice is not there for you.' : at === undefined ? 'It is not said, and this area has no usual one.' : 'It is not said, and the usual one is not there for you.'} ${mayUse(openChoices(one, chooser))}` })
  }
  return wrong.length > 0 ? { wrong } : { connections: Object.keys(connections).length > 0 ? connections : null }
}

/** Something that the area says for a start at which nobody is: a schedule, or an address for events. `keys`: every choice that can come of it. */
export interface SaidChoice {
  path: Array<string | number>
  key: string
}
/**
 * What is wrong with it, before somebody saves it. An administrator says it, so every choice is named. A name that is missing gets the usual choice, and is
 * a mistake only where there is none.
 */
export function problemsOfSaid(all: ConnectionChoices, pkg: AgentPackage, from: ChoiceStart, said: Readonly<Record<string, readonly SaidChoice[]>>, start?: string): Array<{ path: Array<string | number>; message: string }> {
  const those = choicesOfStart(all, pkg, from)
  const problems = Object.entries(said).flatMap(([name, keys]) => {
    const one = those.get(name)
    if (!one) return [{ path: ['connections', name], message: `is nothing to choose for this workflow${those.size === 0 ? '' : `. It has ${listed([...those.keys()].sort())}`}` }]
    return keys.flatMap(({ path, key }) => (Object.hasOwn(one.choices, key) ? [] : [{ path: ['connections', name, ...path], message: `is none of the choices: ${listed(Object.keys(one.choices).sort())}` }]))
  })
  const missing = [...those].filter(([name, { usual, starts = {} }]) => usual === undefined && !Object.hasOwn(said, name) && !(start !== undefined && Object.hasOwn(starts, start)))
  return [...problems, ...missing.map(([name, { choices }]) => ({ path: ['connections', name], message: `is needed: this area has several connections as "${name}" and no usual one. Say which: ${listed(Object.keys(choices).sort())}` }))]
}

/**
 * For a try of a draft: the usual ones. A name without a usual one stays without a choice, and the gateway says so when the try comes to it: a try
 * that never does goes through all the same.
 */
export function usualFor(all: ConnectionChoices | undefined, pkg: AgentPackage, from: ChoiceStart): RunConnections | null {
  const usual = [...choicesOfStart(all ?? {}, pkg, from)].flatMap(([name, { usual: key, choices }]) => (key === undefined ? [] : [[name, { key, connection: choices[key]!.connection }] as const]))
  return usual.length === 0 ? null : Object.fromEntries(usual)
}

/**
 * Of a run that a step of another one starts, with the same package: it works with what the run above works with, and only what the step names is another one.
 * So a choice that somebody has taken out of the settings meanwhile stays with everything that belongs to the case.
 */
export function chooseBelow(all: ConnectionChoices, pkg: AgentPackage, from: ChoiceStart, above: RunConnections | null, named: NamedChoices | undefined, chooser: Chooser): Chosen {
  if (!named || Object.keys(named).length === 0) return { connections: above }
  const chosen = choose(all, pkg, from, named, chooser)
  const wrong = 'wrong' in chosen ? chosen.wrong.filter(({ connection }) => connection === null || Object.hasOwn(named, connection)) : []
  if (wrong.length > 0) return { wrong }
  const those = choicesOfStart(all, pkg, from)
  return { connections: { ...above, ...Object.fromEntries(Object.entries(named).map(([name, key]) => [name, { key, connection: those.get(name)!.choices[key]!.connection }])) } }
}

const listed = (names: readonly string[]): string => `${names.slice(0, MOST_NAMED).map((name) => `"${name}"`).join(', ')}${names.length > MOST_NAMED ? ` and ${names.length - MOST_NAMED} more` : ''}`
const mayUse = (open: ReadonlyArray<{ key: string }>): string => (open.length === 0 ? 'You may use none of the choices. Ask an administrator of the area.' : `You may use ${listed(open.map(({ key }) => key))}.`)

/** One sentence for a refusal: `"supplier": It is not said, and this area has no usual one. You may use "north", "south".` */
export const saysWrong = (wrong: readonly WrongChoice[]): string => wrong.map(({ connection, message }) => (connection === null ? message : `"${connection}": ${message}`)).join(' ')

/** The accounts of an agent with what the run has chosen. A name to which it has no access stays without one: a choice gives no right. */
export function withChosen(accounts: Accounts, connections: RunConnections | null | undefined): Accounts {
  const chosen = Object.entries(connections ?? {}).filter(([name]) => accounts.has(name))
  return chosen.length === 0 ? accounts : new Map([...accounts, ...chosen.map(([name, { connection }]) => [name, connection] as const)])
}

/** The keys alone, for the record of the run and for whoever looks at it. */
export const keysOf = (connections: RunConnections | null | undefined): Record<string, string> => Object.fromEntries(Object.entries(connections ?? {}).map(([name, { key }]) => [name, key]))

/** Whether the run works with everything that a start names. */
export const isSameChoice = (named: NamedChoices, connections: RunConnections | null): boolean => Object.entries(named).every(([name, key]) => connections !== null && Object.hasOwn(connections, name) && connections[name]!.key === key)
