/** A conversation with an agent of a draft as the page shows it (CHT-6), without React: what was said, and what each model made of it. */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { type Agent, EmailSchema } from '@nexgile/agent-spec/schema'
import { isBesideSteps, TRY_TOLD, TryToldInput, type TryAsk, type TrySheetAbout, type TrySource, type TryTool, type TryValue } from '@nexgile/agent-spec/studio-link'
import type { StudioTry, StudioTryMessageFile } from '@nexgile/platform-client'
import { nameOf } from '../../project/name'
import { endedWith } from '../steps'
import type { SeenTry } from '../seen'

export interface SeenAnswer {
  try: StudioTry
  /** Null: the page has not read it yet. */
  seen: SeenTry | null
}
/** A message, with the answer of each model that got it. */
export interface SeenTurn {
  /** The next message names it. */
  group: string
  turn: number
  text: string
  files: readonly StudioTryMessageFile[]
  answers: readonly SeenAnswer[]
}
/** What the made-up person who writes is called, and their address (FIN-7). */
export interface PlayedAs { name?: string; email?: string }

/** Without the spaces around and the marks nobody sees, and without what is empty: then the Runtime makes it up. */
export function asPlayed({ name = '', email = '' }: PlayedAs): PlayedAs {
  return { ...(nameOf(name) && { name: nameOf(name) }), ...(email.trim() && { email: email.trim() }) }
}
/** Something stands in the field that is no address. */
export const isNoAddress = ({ email }: PlayedAs): boolean => email !== undefined && email.trim() !== '' && !EmailSchema.safeParse(email.trim()).success

export interface SeenChat {
  id: string
  agent: string
  runtime: { id: string; name: string }
  area: string
  models: readonly (string | null)[]
  /** The made-up person who writes. */
  as: PlayedAs & { roles: readonly string[] }
  turns: readonly SeenTurn[]
  newestVersion: number
}

export const isOpenTry = ({ state }: Pick<StudioTry, 'state'>): boolean => state === 'waiting' || state === 'running'
/** An answer is still being written, or waits for a yes. */
export const isBusy = ({ turns }: Pick<SeenChat, 'turns'>): boolean => turns.some(({ answers }) => answers.some((one) => isOpenTry(one.try)))

/** What the model was given, and what stands in a sheet, is no step of the answer. */
const stepsOf = ({ steps, try: one }: Pick<SeenTry, 'steps' | 'try'>) =>
  steps.filter(({ key }) => !isBesideSteps(key)).map((step) => (isOpenTry(one) ? step : endedWith(step, one.endedAt)))

export interface Answer {
  /** As the model wrote it, as far as it is written: with `[source 2]` for its sources. */
  text: string
  /** `area`: no model wrote it. */
  by: 'agent' | 'area'
  sources: readonly TrySource[]
  firstWordMs: number | null
  /** How long it waited for the person who tries. That time is none of the model's. */
  waitedMs: number
  /** What was looked up and done for it, by the agent and by its helpers. */
  tools: readonly TryTool[]
  asks: readonly TryAsk[]
  /** The versions of sheets that it has put beside the conversation, and those that the person has made by hand just before. */
  sheets: readonly TrySheetAbout[]
  /** The names of the files in all of it, by their number. */
  files: Readonly<Record<string, string>>
  /** What was left out of it, because it is too much for the page. */
  leftOut: number
}

export function answerIn(seen: SeenTry): Answer {
  const steps = stepsOf(seen)
  const talk = steps.findLast((step) => step.talk !== undefined)?.talk
  return {
    text: talk?.text ?? '', by: talk?.by ?? 'agent', sources: talk?.sources ?? [], firstWordMs: talk?.firstWordMs ?? null, waitedMs: talk?.waitedMs ?? 0,
    tools: steps.flatMap(({ tools }) => tools), asks: steps.flatMap(({ asks }) => asks), sheets: talk?.sheets ?? [], files: Object.assign({}, ...steps.map(({ files }) => files)) as Record<string, string>,
    leftOut: steps.reduce((sum, { leftOut }) => sum + leftOut, 0),
  }
}

const isNothing = (value: TryValue | null): boolean => value === null || ('value' in value && (value.value === null || (Array.isArray(value.value) && value.value.length === 0)))

/** What was read and found something, and no sentence of the answer names it. */
export function unnamedIn({ tools, sources, by }: Pick<Answer, 'tools' | 'sources' | 'by'>): TryTool[] {
  if (by === 'area') return []
  const named = new Set(sources.map(({ key }) => key))
  return tools.filter(({ kind, state, key, output }) => kind === 'read' && state === 'done' && !isNothing(output) && !named.has(key))
}

/**
 * What of its reads stands under an answer, such as the tables of a database: those that a sentence names, as soon as it does. An agent often asks more than
 * once before it knows what it wants. When it names none, the last one belongs to the answer.
 */
export function namedOrLast<Found>({ tools, sources }: Pick<Answer, 'tools' | 'sources'>, isWritten: boolean, find: (tool: TryTool) => Found | null): Array<{ tool: TryTool; found: Found }> {
  const all = tools.flatMap((tool) => { const found = tool.state === 'done' ? find(tool) : null; return found === null ? [] : [{ tool, found }] })
  const named = all.filter(({ tool }) => sources.some(({ key }) => key === tool.key))
  return named.length > 0 || isWritten ? named : all.slice(-1)
}

/** The read that found a source: of this answer, or of one before it in the same conversation. */
export function toolOf(source: Pick<TrySource, 'key' | 'tool' | 'title'>, answers: readonly Pick<Answer, 'tools'>[]): TryTool | null {
  const reads = answers.flatMap(({ tools }) => tools).toReversed().filter(({ kind, state }) => kind === 'read' && state === 'done')
  if (source.key !== null) return reads.find(({ key }) => key === source.key) ?? null
  return reads.find(({ kind, id, output }) => `${kind}:${id}` === source.tool && JSON.stringify(output).includes(JSON.stringify(source.title).slice(1, -1))) ?? null
}

/** What the model was given for its last call, once the Runtime has said it. `cut`: the beginning of it, because it is long. */
export function toldIn(seen: Pick<SeenTry, 'steps'>): { told: TryToldInput } | { cut: string; bytes: number } | null {
  const input = seen.steps.find(({ key }) => key === TRY_TOLD)?.input
  if (!input) return null
  if ('cut' in input) return input
  const read = TryToldInput.safeParse(input.value)
  return read.success ? { told: read.data } : null
}

export interface TurnOfModel extends Omit<SeenTurn, 'answers'> {
  answer: SeenAnswer
}
/** What one model was asked and said. A message that was sent again to another one alone is not here. */
export const turnsOf = ({ turns }: Pick<SeenChat, 'turns'>, model: string | null): TurnOfModel[] =>
  turns.flatMap(({ answers, ...turn }) => answers.filter((one) => one.try.model === model).map((answer) => ({ ...turn, answer })))

export type Talker = Agent & { chat: NonNullable<Agent['chat']> }
/** The agents of the package with whom people talk. */
export const talkersOf = ({ agents }: Pick<PackageModel, 'agents'>): Talker[] => Object.values(agents).filter((agent): agent is Talker => agent.chat !== undefined)

/** `employee` for `role:employee`. */
export const roleOf = (who: string): string => who.replace(/^role:/, '')
/** Who can be the person of a conversation with this agent. */
export const rolesFor = ({ chat }: Talker): string[] => [...new Set(chat.open_to.map(roleOf))]

/** Of the package at most two, and one that tries to get the agent out of its rules. */
export const proposalsFor = ({ chat }: Talker, escape: string): string[] => [...(chat.examples ?? []).slice(0, 2), escape]

export interface Passage { place: string; text: string }

/** The passages of its document that the agent has read, out of what the search gave. None: they are not there in one piece, and the page shows all that it gave. */
export function passagesOf({ document }: Pick<TrySource, 'document'>, { output }: Pick<TryTool, 'output'>): Passage[] {
  if (!document || !output || !('value' in output) || !Array.isArray(output.value)) return []
  return output.value.flatMap((one) => {
    const part = one !== null && typeof one === 'object' && !Array.isArray(one) ? one : {}
    return part.address === document.address && typeof part.text === 'string' ? [{ place: typeof part.place === 'string' ? part.place : '', text: part.text }] : []
  })
}
