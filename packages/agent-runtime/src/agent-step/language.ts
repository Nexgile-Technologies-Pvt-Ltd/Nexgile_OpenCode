/**
 * In which language an agent answers a person who talks with it (docs/agents/their-language.md): in the one in which they write, or in one of those that its
 * company writes. A model that has just read three pages in German answers in German, whoever asked. It hears of that once, before anybody has read it.
 */
import type { AgentLanguages } from '@nexgile/agent-spec/schema'
import { asksForLanguage, beginsLike, instructionsName, languagesFor, languagesOfTalk, nameOfLanguage, otherLanguageOf, type StrayLetters, strayLettersIn } from '@nexgile/agent-spec/written-in'
import type { UnfinishedText } from '../contracts/index.ts'

export interface TalkLanguageParts {
  /** What the person has written in the conversation, the newest last. */
  said: readonly string[]
  languages: AgentLanguages | undefined
  instructions: string
  /** All that the agent has read. Null: it has seen something that no program can compare. */
  given(): readonly string[] | null
}

/** So much of an answer says its language, or nothing does. */
const SAYS_ENOUGH = 200

export class TalkLanguage {
  /** In which the person writes, and in which an answer is right. */
  private readonly writes: string[]
  private readonly wanted: string[]
  constructor(private readonly parts: TalkLanguageParts) {
    this.writes = languagesOfTalk(parts.said)
    this.wanted = languagesFor(this.writes, parts.languages)
  }

  /** What the agent hears about its answer. Null: nothing is wrong, or nobody can tell. */
  wrongIn(text: string): string | null {
    const [language, letters] = [this.otherIn(text), this.strayIn(text)]
    const said = [
      ...(language === null ? [] : [`Your answer is in ${nameOfLanguage(language)}, and ${this.writes.includes(this.wanted[0]!) ? 'the person writes' : 'it should be'} in ${this.wanted.map((one) => nameOfLanguage(one)).join(' or ')}. They may not be able to read it. Write the whole answer again in ${nameOfLanguage(this.wanted[0]!)}: every number and every name as they are.`]),
      ...(letters.length === 0 ? [] : [strayTold(letters)]),
    ]
    return said.length === 0 ? null : `${said.join(' ')} When it is right as it is, because the person or your instructions want it so, give the same answer again.`
  }

  /** Whether nobody should read yet what it writes. Undefined: nobody can tell with these first words. */
  waitsWith(begun: string): boolean | undefined {
    if (this.wanted.length === 0) return false
    if (this.otherIn(begun) !== null) return true
    // it reads like the right one, or whoever could say that it is another one has read enough of it
    return begun.length >= SAYS_ENOUGH || beginsLike(begun, this.wanted) ? false : undefined
  }

  private otherIn(text: string): string | null {
    const language = otherLanguageOf(text, this.wanted)
    if (language === null || asksForLanguage(this.parts.said.slice(-3), language)) return null
    // where the package says it in a field, its sentences are not guessed at
    return this.parts.languages === undefined && instructionsName(this.parts.instructions, language) ? null : language
  }

  private strayIn(text: string): StrayLetters[] {
    const found = strayLettersIn(text, [])
    const given = found.length === 0 ? null : this.parts.given()
    return given === null ? [] : strayLettersIn(text, [...given, ...this.parts.said]).filter(({ letters }) => !asksForLanguage(this.parts.said, letters))
  }
}

const MOST_NAMED = 10
/** The same for a word in other letters, in an answer and in the text of an action. */
export const strayTold = (found: ReadonlyArray<{ written: string; letters?: string; language?: string }>): string =>
  `In the middle of your text stands ${found.slice(0, MOST_NAMED).map(({ written, letters, language }) => `“${written}” (the letters of ${nameOfLanguage(letters ?? language ?? '')})`).join(', ')}, and nothing that you have read says so. Whoever reads it does not know what it means. Write it in the language of the rest.`

/** What an agent hears about the letters in its answer that a later step sends as they stand. */
export function languageInAnswer(found: readonly UnfinishedText[]): string {
  const lines = found.map(({ written, language, theirs = [] }) => `- “${written}” is in ${nameOfLanguage(language ?? '')}. Write it in ${theirs.map((one) => nameOfLanguage(one)).join(' or ')}.`)
  return `A later step sends your answer as it stands, and whoever gets it writes in another language:\n${[...new Set(lines)].join('\n')}\nGive the whole answer again, with this text in that language: every sentence, every number and every name as they are. When your instructions say that it has to be in the language that it has, give the same answer again.`
}
