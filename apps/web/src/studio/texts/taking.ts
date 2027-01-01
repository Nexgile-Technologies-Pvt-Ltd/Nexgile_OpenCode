/** What a person can do with a shared text in a project (#1771), without React. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioProjectText, StudioTextInfo, StudioUnit } from '@nexgile/platform-client'
import { readFiles } from '../project/check'
import { wayTo, type UnitId } from '../units/unit-words'

export interface Reader {
  id: string
  title: string
  /** It reads the text already, or the skill of the project that has its name: at every call (LIB-3), or when it needs it. */
  reads: 'always' | 'when_needed' | null
  /** It may call tools. One that may not gets some calls together with a text that it has to open. */
  callsTools: boolean
}
/** What a person chooses for an agent. Nothing for one means that it stays as it is. */
export type Reading = ReadonlyMap<string, 'always' | 'when_needed'>

/** The agents of the project by title. One whose file cannot be read is not there: Studio writes nothing into such a file. */
export const readersOf = (files: PackageFiles, name: string): Reader[] =>
  Object.values(readFiles(files).package.model.agents)
    .map(({ id, title, skills, always_read: always, max_tool_calls: calls }): Reader => ({ id, title, reads: always?.includes(name) ? 'always' : skills?.includes(name) ? 'when_needed' : null, callsTools: calls !== 0 }))
    .sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1))

/** Which agents are chosen at first: the only one there is, when the project gets the text for the first time. `proposed`: how the organisation wants it to be read. */
export const startOf = (readers: readonly Reader[], isThere: boolean, proposed: Reader['reads'] = null): Reading =>
  new Map(!isThere && readers.length === 1 && !readers[0]!.reads ? [[readers[0]!.id, proposed ?? 'when_needed']] : [])

/** What changes with these choices: the agents that read it from now on, and those of them that read it always. */
export function newReaders(readers: readonly Reader[], reading: Reading): { agents: string[]; always: string[] } {
  const chosen = (way: 'always' | 'when_needed') => readers.filter(({ id, reads }) => reading.get(id) === way && reads !== way && reads !== 'always').map(({ id }) => id)
  return { agents: chosen('when_needed'), always: chosen('always') }
}

/** The agents that can open nothing yet and get their first calls of tools with these choices. `hasFiles`: the text has files, which one that always reads it opens too. */
export const firstCalls = (readers: readonly Reader[], reading: Reading, hasFiles: boolean): Reader[] => {
  const { agents, always } = newReaders(readers, reading)
  return readers.filter(({ id, callsTools }) => !callsTools && (agents.includes(id) || (hasFiles && always.includes(id))))
}

/** Whether a project in this unit can take the text: one of the whole organisation, of its unit, or of one above it. */
export const fitsHere = ({ unit }: Pick<StudioTextInfo, 'unit'>, units: readonly StudioUnit[], place: UnitId): boolean => !unit || wayTo(units, place).some(({ id }) => id === unit.id)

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

/** After a press that nobody answered: what was read since then says that it is done. `left`: agents that were chosen and do not read it. */
export const isTaken = ({ text, has }: Pick<StudioProjectText, 'has'> & { text: { version: number } }, left: number, conflicts: 'ask' | 'keep' | 'replace'): boolean =>
  has?.version === text.version && left === 0 && (conflicts !== 'replace' || !has.changed)
