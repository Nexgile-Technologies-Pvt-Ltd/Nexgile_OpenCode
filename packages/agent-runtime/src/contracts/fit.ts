/** What the text of a person has to be before an agent works on it (GRD-5, docs/agents/only-these-topics.md). */

/** What follows for a text that is about something else, or about nothing. The words are those of `@nexgile/agent-spec/content-rules`. */
export type FitRule = 'note' | 'say' | 'ask_again' | 'refuse'
/** What a person reads, for all languages (`any`) or for each. */
export type FitWords = Readonly<Record<string, string>>
export type OnlyTopics = {
  topics: ReadonlyArray<{ name: string; about: string; examples: readonly string[] }>
  sure: 'loose' | 'usual' | 'strict'
  several: 'allowed_part' | 'refuse'
  then: FitRule
  says: FitWords | null
  away: 'go_on' | 'wait'
}
export type SenseRule = { least: string; then: FitRule; says: FitWords | null }

/** What the rules of the area, of the organisation and of the package ask of a text that comes to an agent. */
export type FitRules = {
  /** It has to belong to a topic of each of these lists. */
  onlyTopics: readonly OnlyTopics[]
  /** What becomes of a text by which nobody means anything. Null: nobody looks. */
  sense: SenseRule | null
}

/** What was found, and never a word of the text: the names of the topics are those of the rules. */
export interface TextFits {
  /** Not null when the text says nothing. `sure`: from "0.50" to "0.99". */
  sense: { sure: string; why: 'random' | 'repeated' | 'broken' | 'signs' | 'pictures'; then: FitRule } | null
  /** Null: no rule names topics, or nobody had to look any more. */
  topics: {
    /** `unknown`: nobody could say it. */
    is: 'talk' | 'all' | 'part' | 'none' | 'unknown'
    /** Null: a program has said it, or nobody. */
    sure: string | null
    /** The topics to which some of it belongs. */
    names: string[]
    /** A program, the model `judge`, or the search by meaning. Null: nobody. */
    by: 'program' | 'model' | 'meaning' | null
    /** What follows for what belongs to none. Null: there is nothing like that. */
    then: FitRule | null
    /** Why the model `judge` has not said it, such as `model_unavailable`. Null: it has, or it was not needed. */
    without: string | null
  } | null
}
