/** What an agent hears when its last message is printed by `nexgile -p`. */
import { describe, expect, it } from 'bun:test'
import { printedAnswerNote } from './printed-answer'
import { standingContextOf } from './standing-context'
import type { ManagedSession } from './managed-session'

describe('a message of `nexgile -p`', () => {
  it('says that nobody answers, and what the last message is', () => {
    const program = printedAnswerNote({ answerReader: 'program' })!
    const person = printedAnswerNote({ answerReader: 'person' })!
    for (const note of [program, person]) {
      expect(note).toMatch(/^<system-reminder>\n[\s\S]+\n<\/system-reminder>$/)
      expect(note).toContain('Nobody is there during the run')
      expect(note).toContain('without a link')
      expect(note).toContain('--trust')
    }
    // What stands in a pipe or in a file is no matter of a person in front of a terminal
    expect(program).toContain('It goes into a file or to another program')
    expect(program).toContain('without a code fence')
    expect(program).toContain('leave it alone')
    expect(person).not.toMatch(/another program|code fence|empty file/)
  })

  it('says nothing in a chat of the app', () => {
    expect(printedAnswerNote({})).toBeNull()
  })

  it('is told again when the chat was shortened in the middle of the run', () => {
    const managed = { id: 'printed-1', messages: [], answerReader: 'program', workspace: { rootPath: '/nowhere' } } as unknown as ManagedSession
    expect(standingContextOf(managed, 20_000)).toContain('the output of that command')
    expect(standingContextOf({ ...managed, answerReader: undefined } as ManagedSession, 20_000)).toBeNull()
  })
})
