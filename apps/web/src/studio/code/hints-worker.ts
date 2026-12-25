/**
 * The program that knows what can be written at a place (STU-6), beside the page and beside the check: a hint is wanted while the check of
 * the same letter still runs.
 */
import { aboutAt, hintsAt, type About, type Hints } from '@nexgile/agent-spec/hints'
import { answerQuestions } from './files-worker'

/** `text` is the open file as it stands in the editor. The files may be a moment older. */
export interface HintsQuestion {
  about: 'write' | 'word'
  path: string
  text: string
  offset: number
}
export type HintsAnswer = { hints: Hints | null } | { word: About | null }

answerQuestions<HintsQuestion, HintsAnswer>((files, { about, path, text, offset }) => (about === 'write' ? { hints: hintsAt(files, path, text, offset) } : { word: aboutAt(files, path, text, offset) }))
