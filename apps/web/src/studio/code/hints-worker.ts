/**
 * The program that knows what can be written at a place (STU-6), beside the page and beside the check: a hint is wanted while the check of
 * the same letter still runs.
 */
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import { aboutAt, hintsAt, type About, type Hints } from '@nexgile/agent-spec/hints'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { answerQuestions } from './files-worker'

/** `text` is the open file as it stands in the editor. The files may be a moment older. */
export interface HintsQuestion {
  about: 'write' | 'word'
  path: string
  text: string
  offset: number
  /** The ready connections, for whoever may use them. */
  systems?: KnownSystems
  /** The groups of new parts that are switched on for the organisation. */
  on: GroupsOn
}
export type HintsAnswer = { hints: Hints | null } | { word: About | null }

answerQuestions<HintsQuestion, HintsAnswer>((files, { about, path, text, offset, systems, on }) => (about === 'write' ? { hints: hintsAt(files, path, text, offset, { systems, on }) } : { word: aboutAt(files, path, text, offset, systems) }))
