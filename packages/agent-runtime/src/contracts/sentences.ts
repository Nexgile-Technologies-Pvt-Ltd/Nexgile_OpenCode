/** Whether every sentence of an answer rests on what its agent has read (SAF-5, docs/agents/sources-of-answers.md). */

/** What becomes of an answer that has too few sentences with a source, as in the format of a package. */
export type BelowLeast = 'person' | 'say_so' | 'try_again'

/** So many sentences of an answer need a source, whatever its agent says of itself (docs/agents/sources-of-answers.md). */
export type SentencesRule = {
  /** "0.8" for 80 %. */
  least: string
  below: BelowLeast
  /** What an answer says of its own work has to be true. `only`: and no other sentence needs a source. */
  deeds?: 'only' | 'too'
  /** Everything that was asked is in the answer. `only`: and nothing else is looked at. */
  asks?: 'only' | 'too'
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
  /** It says that something was done, or that somebody is going to do it, and was held against what was really done. */
  deed?: DeedKind
}

/** `did`: something was done. `will`: somebody is going to do it. */
export type DeedKind = 'did' | 'will'

/**
 * How an action or a step of the workflow stands when the answer is written. `unknown`: nobody knows whether it was done. `over`: nobody has approved it in time.
 * `comes`: it comes after this answer. `may_come`: so it does when the work goes this way. `with_it`: the action that the text itself belongs to, such as the
 * mail that is sent with it.
 */
export type DeedState = 'done' | 'failed' | 'unknown' | 'approved' | 'refused' | 'over' | 'withdrawn' | 'open' | 'comes' | 'may_come' | 'with_it'

/** How many sentences say that something was done or will be done, and how many of these are true. Null: nobody could look. */
export type DeedShare = { said: number; held: number } | null

/** So many things were asked for, and so many of them the answer deals with. Null: nobody could look. */
export type AskShare = { asked: number; answered: number } | null

/** Something that whoever wrote has asked for (docs/agents/sources-of-answers.md#what-was-asked). */
export interface HeldAsk {
  /** The sentence of what was written, in its own words. */
  quote: string
  /** What is asked in it, in the words of a model. */
  says: string
  /** `answered`: the answer gives it, or says that it is not possible. `put_off`: it says that somebody comes back to it. `left_out`: it says nothing about it. */
  is: 'answered' | 'put_off' | 'left_out'
  /** The sentences of the answer that deal with it, by their places in `sentences`, from 0 on. Empty with `answered`: a value of the answer does. */
  by: number[]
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
  /** Of an action or a step that an answer is held against, because it says that something was done. */
  state?: DeedState
  /** In a conversation: the number of its sign in the answer. */
  number?: number
}

/** The sentences of an answer, with the passages that say them. */
export interface HeldSentences {
  sentences: HeldSentence[]
  passages: HeldPassage[]
  sources: HeldSource[]
  /** What was asked for. Left out: nobody has looked at that. */
  asked?: HeldAsk[]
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
  /** Left out: what the answer says about its own work was not looked at by itself. One sentence too few is too few, whatever `least` says. */
  deeds?: DeedShare
  /** Left out: nobody has looked whether something that was asked is missing. One thing too few is too few, whatever `least` says. */
  asks?: AskShare
}
