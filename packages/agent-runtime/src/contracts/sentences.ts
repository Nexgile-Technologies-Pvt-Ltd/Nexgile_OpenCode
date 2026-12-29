/** Whether every sentence of an answer rests on what its agent has read (SAF-5, docs/agents/sources-of-answers.md). */

/** What becomes of an answer that has too few sentences with a source, as in the format of a package. */
export type BelowLeast = 'person' | 'say_so' | 'try_again'

/** So many sentences of an answer need a source, whatever its agent says of itself (docs/agents/sources-of-answers.md). */
export type SentencesRule = {
  /** "0.8" for 80 %. */
  least: string
  below: BelowLeast
}

/** `held`: a source says it. `none`: no source does. `nothing`: it claims nothing, such as "Kind regards". `unknown`: nobody could look. */
export type SentenceIs = 'held' | 'none' | 'nothing' | 'unknown'

export interface HeldSentence {
  /** Where its text stands in the output, such as `letter` or `points.2`. Empty: the output is the text. */
  field: string
  /** Its place in this text. */
  start: number
  end: number
  is: SentenceIs
  /** What of it no source says, such as "5 days". A program has found it. */
  missing: string[]
  /** The passages that say it, by their places in `passages`, from 0 on. Of a sentence with no source: those that say something else about it. */
  by: number[]
  /** What the sources say instead, in the words of a model. */
  says?: string
}

/** A sentence of a source, or an entry of its data. */
export interface HeldPassage {
  /** Its place in `sources`, from 0 on. */
  source: number
  /** Where in the source it stands: "Page 3", "Returns > Exceptions", "invoices 2". */
  place: string
  quote: string
  /** Tells whether the source still says the same there, and nothing of what it says (`markOf` of `@nexgile/agent-spec/claims`). */
  mark: string
}

/**
 * `input`: what the step was given. `person`: what a person wrote in the conversation. `earlier`: what was said before in it. `package`: the instructions
 * and the business map. `know_how`: a skill.
 */
export type HeldSourceKind = 'input' | 'file' | 'person' | 'earlier' | 'read' | 'action' | 'rule' | 'calculation' | 'memory' | 'know_how' | 'package'

export interface HeldSource {
  kind: HeldSourceKind
  title: string
  /** `read:get-invoice`. Null: no tool has brought it. */
  tool: string | null
  /** The number of the observation or of the receipt. */
  receipt: string | null
  document?: { page: string; version: string; address: string }
  /** In a conversation: the number of its sign in the answer. */
  number?: number
}

/** The sentences of an answer, with the passages that say them. */
export interface HeldSentences {
  sentences: HeldSentence[]
  passages: HeldPassage[]
  sources: HeldSource[]
}

/** With the texts themselves, as the record keeps them. */
export interface CheckedSentences extends HeldSentences {
  texts: Array<{ field: string; text: string }>
}

/** How many of its sentences claim something, and how many of these a source says. */
export interface SentenceShare {
  claims: number
  held: number
  /** In whole percent. It never says that the limit is reached when it is not. */
  percent: number
  /** The least share that the package wants: "0.8". */
  least: string
}
