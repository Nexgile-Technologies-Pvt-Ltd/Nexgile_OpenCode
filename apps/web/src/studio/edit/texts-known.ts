/** "Texts it knows" of an agent (LIB-3), without React: what stands in its two lists, and what they are after a choice. */
import { alwaysReadWords, roomOf, type RoomTaken } from '@nexgile/agent-spec/always-read'
import type { Agent, AgentPackage, Json } from '@nexgile/agent-spec/schema'
import { filesBeside } from '@nexgile/agent-spec/skills'

export interface TextsKnown {
  /** In the order in which the model reads them. */
  always: readonly string[]
  /** Those that it opens when it needs them. */
  opened: readonly string[]
}
/** What a list is after a choice. Undefined: it goes out of the file. `null` in `Changed`: it stays as it is. */
type Next = readonly string[] | undefined
export interface Changed {
  always_read: Next | null
  skills: Next | null
}

const namesIn = (value: Json | undefined): readonly string[] | null =>
  value === undefined ? [] : Array.isArray(value) && value.every((one): one is string => typeof one === 'string') && new Set(value).size === value.length ? value : null

/** Null while one of them is no list of names, as it can be when somebody writes it by hand: then only the field itself can show it. */
export function textsKnown(agent: { always_read?: Json; skills?: Json }): TextsKnown | null {
  const [always, opened] = [namesIn(agent.always_read), namesIn(agent.skills)]
  return always && opened && { always, opened }
}

const listOf = (names: readonly string[]): Next => (names.length === 0 ? undefined : names)
const same = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((name, index) => name === other[index])

/** `to`: its place among those that are always read, from 0; `opened`: the agent opens it when it needs it; `none`: it knows it no more. */
export function placed({ always, opened }: TextsKnown, name: string, to: number | 'opened' | 'none'): Changed {
  const others = always.filter((one) => one !== name)
  const nextAlways = typeof to === 'number' ? [...others.slice(0, to), name, ...others.slice(to)] : others
  const nextOpened = to === 'opened' ? (opened.includes(name) ? opened : [...opened, name]) : opened.filter((one) => one !== name)
  return { always_read: same(always, nextAlways) ? null : listOf(nextAlways), skills: same(opened, nextOpened) ? null : listOf(nextOpened) }
}

/** The first heading of a text, as its title. Null: it has none. */
const headingOf = (body: string): string | null => /^\s*#{1,6}[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?(?:\r?\n|$)/.exec(body)?.[1]?.trim() || null

/** What a person knows each text by: its heading, with its name in the files where two have the same one. */
export function titlesOfTexts({ skills }: Pick<AgentPackage, 'skills'>, names: readonly string[]): Map<string, string> {
  const titles = names.map((name) => (Object.hasOwn(skills, name) ? (headingOf(skills[name]!.body) ?? name) : name))
  const often = new Map<string, number>()
  for (const title of titles) often.set(title, (often.get(title) ?? 0) + 1)
  return new Map(names.map((name, index) => [name, titles[index] !== name && often.get(titles[index]!)! > 1 ? `${titles[index]} (${name})` : titles[index]!]))
}

type Texts = Pick<AgentPackage, 'skills' | 'skillFiles'>
const textIn = ({ skills, skillFiles }: Texts, name: string) => (Object.hasOwn(skills, name) ? { body: skills[name]!.body, files: filesBeside(skillFiles, name) } : undefined)

export const roomTaken = (model: Texts, always: readonly string[]): RoomTaken => roomOf(always, (name) => textIn(model, name))

/** What the package tells an agent before anything of a case: the texts that it always reads, in their order, and then its own instructions. */
export function toldByPackage(model: Texts, { always_read: always = [], instructions }: Pick<Agent, 'always_read' | 'instructions'>): string {
  const texts = always.flatMap((name) => { const text = textIn(model, name); return text ? [{ name, ...text }] : [] })
  return texts.length === 0 ? instructions : `${alwaysReadWords(texts)}\n\n${instructions}`
}
