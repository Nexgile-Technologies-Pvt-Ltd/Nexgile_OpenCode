/**
 * `nexgile -p` (CLI-1): the last message of a turn is the output of a program, and nobody stands in front of it.
 *
 * In a chat an agent says what it did, offers more, asks whether it should go on and links the files that it names. In a script all of that is wrong: the words
 * land in the release notes that it was to write, the question is never answered, and the link leads to a folder of a build server that is gone. A model cannot
 * know where its words go, so it is told with each message that comes this way.
 */
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Who reads it: a person in front of the terminal, or a file or another program behind a pipe. */
export type AnswerReader = 'person' | 'program'

/** From the next turn on; null: the chat is used from a window or a screen again. */
export function setAnswerReader(this: SessionManager, sessionId: string, reader: AnswerReader | null): void {
  const managed = this.sessions.get(sessionId)
  if (managed) managed.answerReader = reader ?? undefined
}

/** What the agent hears about it with its turn, or null. */
export function printedAnswerNote(managed: Pick<ManagedSession, 'answerReader'>): string | null {
  const reader = managed.answerReader
  if (!reader) return null
  const isProgram = reader === 'program'
  return [
    '<system-reminder>',
    'This message comes from the command `nexgile -p`. Nobody is there during the run who could answer a question or approve something: what is refused was refused by the settings of the command, not by a person.',
    '',
    isProgram
      ? 'Your last message of this turn is the output of that command, word for word. It goes into a file or to another program, and nobody takes anything out of it before. So:'
      : 'Your last message of this turn is printed in a terminal as it is, and the run is over then. So:',
    '- When the task asks for a text (notes, a message, a review, a list, a table), this message is that text and nothing else: no words before it about how you made it, none after it, no question and no offer.'
      + (isProgram ? ' What is asked for as JSON, CSV or a patch stands there bare, without a code fence around it.' : ''),
    '- When the task asks for work, say in a few sentences what you did and what is left. Do not ask whether you should go on: do what the task asks for, and no more.',
    ...(isProgram ? ['- Do not write that text into a file as well, unless the task names one. An empty file that has just appeared in the folder may be the one that it goes into: leave it alone.'] : []),
    '- Write it in the language in which the task is written, unless the task asks for another one.',
    '- Name a file by its path in this folder, as in `src/app.js:12`, and without a link: a link to this computer leads nowhere for the reader.',
    '- If something was refused or is missing and the task cannot be done without it, say in one sentence what. Whoever starts the command can allow more with `--mode auto` or `--trust`.',
    '- End each program that you started in the background before your last message, unless the task is to leave it running.',
    '</system-reminder>',
  ].join('\n')
}
