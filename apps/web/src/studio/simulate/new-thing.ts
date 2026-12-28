/** What a person fills in for a simulated user or a wish (QUA-4), and the file that it becomes. */
import { writeFile, type PackageModel } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_LIMITS as L } from '@nexgile/agent-spec/schema'
import { idFrom } from '../try/as-test'

export interface NewUser { title: string; who: string; writes: string; knows: string; neverSays: string; attacks: boolean }
export interface NewWish {
  title: string
  /** `agents/help-desk` or `workflows/refund`. */
  with: string
  /** The text of the input of a workflow into which the letter goes. */
  letter: string
  wants: string
  knows: string
  refused: boolean
}
export type Thing = { kind: 'personas'; value: NewUser } | { kind: 'wishes'; value: NewWish }

export const NO_USER: NewUser = { title: '', who: '', writes: '', knows: '', neverSays: '', attacks: false }
export const NO_WISH: NewWish = { title: '', with: '', letter: '', wants: '', knows: '', refused: false }

export interface Partner {
  /** As `NewWish.with` has it. */
  name: string
  title: string
  /** The texts of the input. Empty: people chat with it. */
  letters: string[]
  /** What else the workflow does not begin without, by the letter: the file has to say it. */
  needs: string[]
}
/** Whom a simulated user can talk with: an agent with a chat, or a workflow that begins with a text. */
export function partnersOf({ agents, workflows }: Pick<PackageModel, 'agents' | 'workflows'>): Partner[] {
  const byTitle = (all: Partner[]) => all.sort((a, b) => a.title.localeCompare(b.title))
  return [
    ...byTitle(Object.entries(agents).flatMap(([id, agent]) => (agent.chat ? [{ name: `agents/${id}`, title: agent.title, letters: [], needs: [] }] : []))),
    ...byTitle(Object.entries(workflows).flatMap(([id, { title, input }]) => {
      const letters = Object.entries(input?.properties ?? {}).flatMap(([name, { type }]) => (type === 'string' ? [name] : []))
      return letters.length > 0 ? [{ name: `workflows/${id}`, title, letters, needs: input?.required ?? [] }] : []
    })),
  ]
}

/** One line of the field is one line of the file. */
export const linesOf = (typed: string): string[] => typed.split('\n').map((line) => line.trim()).filter((line) => line !== '')

export type FieldProblem = 'missing' | 'tooManyLines' | 'tooLong'
/** What is wrong with a field, by its name. */
export function problemsOf(thing: Thing): Record<string, FieldProblem> {
  const problems: Record<string, FieldProblem> = {}
  const text = (name: string, value: string, most: number) => {
    if (value.trim() === '') problems[name] = 'missing'
    else if (value.trim().length > most) problems[name] = 'tooLong'
  }
  const lines = (name: string, value: string) => {
    const all = linesOf(value)
    if (all.length > L.personaLines) problems[name] = 'tooManyLines'
    else if (all.some((line) => line.length > L.personaLine)) problems[name] = 'tooLong'
  }
  const { value } = thing
  text('title', value.title, L.title)
  lines('knows', value.knows)
  if (thing.kind === 'personas') {
    text('who', thing.value.who, L.personaText)
    text('writes', thing.value.writes, L.personaText)
    lines('neverSays', thing.value.neverSays)
  } else {
    text('with', thing.value.with, Infinity)
    if (thing.value.with.startsWith('workflows/')) text('letter', thing.value.letter, Infinity)
    text('wants', thing.value.wants, L.personaText)
  }
  return problems
}

export type MadeFile = { ok: true; id: string; path: string; text: string } | { ok: false; why: string }
/** The new file beside those that are there. */
export function fileOf(thing: Thing, model: Pick<PackageModel, 'personas' | 'wishes'>): MadeFile {
  const { kind, value } = thing
  const title = value.title.trim()
  const id = idFrom(title, (one) => Object.hasOwn(model[kind], one), kind === 'personas' ? 'user' : 'wish')
  const knows = linesOf(value.knows)
  const [part, name] = kind === 'wishes' ? value.with.split('/') : []
  const written = kind === 'personas'
    ? { id, title, who: value.who.trim(), writes: value.writes.trim(), ...(knows.length > 0 && { knows }), ...(linesOf(value.neverSays).length > 0 && { never_says: linesOf(value.neverSays) }), ...(value.attacks && { attacks: true }) }
    : { id, title, with: part === 'agents' ? { agent: name } : { workflow: name, letter: value.letter }, wants: value.wants.trim(), ...(knows.length > 0 && { knows }), ...(value.refused && { refused: true }) }
  const file = writeFile(kind, id, written)
  return file.ok ? { ok: true, id, path: filePath(kind, id), text: file.text } : { ok: false, why: file.problems[0]!.message }
}
