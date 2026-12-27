/** What a person can do with a shared text in a project (#1771), without React. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioProjectText } from '@nexgile/platform-client'
import { readFiles } from '../project/check'

export interface Reader {
  id: string
  title: string
  /** It reads the text already, or the skill of the project that has its name. */
  reads: boolean
}

/** The agents of the project by title. One whose file cannot be read is not there: Studio writes nothing into such a file. */
export const readersOf = (files: PackageFiles, name: string): Reader[] =>
  Object.values(readFiles(files).package.model.agents)
    .map(({ id, title, skills }) => ({ id, title, reads: skills?.includes(name) ?? false }))
    .sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1))

/** Which agents are chosen at first: the only one there is, when the project gets the text for the first time. */
export const startOf = (readers: readonly Reader[], isThere: boolean): Set<string> => new Set(!isThere && readers.length === 1 && !readers[0]!.reads ? [readers[0]!.id] : [])

/**
 * `skill`: the project has a skill of its own with this name. `own`: it has the newest version with words of its own. `both`: the project and the
 * newer version changed the same place.
 */
export type Question = 'skill' | 'own' | 'both'
export interface Next {
  question: Question | null
  /** The words of the button that takes nothing away. Null: only the answer to the question helps. */
  button: string | null
  /** The button would change something. */
  can: boolean
}

/** `chosen`: agents that do not read it yet. `refused`: why the last press did nothing. */
export function whatNext({ text, has, isNameTaken }: Pick<StudioProjectText, 'has' | 'isNameTaken'> & { text: { version: number } }, chosen: number, refused: string | undefined): Next {
  if (isNameTaken || refused === 'name_taken') return { question: 'skill', button: null, can: false }
  if (refused === 'same_place_changed') return { question: 'both', button: null, can: false }
  if (has === null) return { question: null, button: 'studio.texts.choose.button', can: true }
  if (has.version < text.version) return { question: null, button: 'studio.texts.choose.newer', can: true }
  return { question: has.changed ? 'own' : null, button: 'studio.texts.choose.save', can: chosen > 0 }
}
