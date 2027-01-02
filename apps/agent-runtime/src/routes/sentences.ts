/** Which sentences of an answer have a source (SAF-5), as every page gets it: a conversation, a question, an approval and a run. */
import { z } from 'zod'

const COUNTS = {
  /** So many sentences of the answer claim something, and so many of them have a source. */
  claims: z.int(),
  held: z.int(),
  /** `held` of `claims`. With no claims: 100. */
  percent: z.int(),
  /** The least share that the package wants: "0.8". */
  least: z.string(),
  /** So many sentences say that something was done, or that somebody will do it, and so many of these are true. Null: nobody could look. Left out: nobody had to. */
  deeds: z.object({ said: z.int(), held: z.int() }).nullable().optional(),
  /** So many things were asked for, and so many of them the answer deals with. Null: nobody could look. Left out: nobody had to. */
  asks: z.object({ asked: z.int(), answered: z.int() }).nullable().optional(),
}
const Asked = {
  /** What is asked, in the words of a model. */
  says: z.string(),
  /**
   * - `answered`: the answer gives it, or says that it is not possible
   * - `put_off`: the answer says that somebody comes back to it
   * - `left_out`: the answer says nothing about it
   */
  is: z.enum(['answered', 'put_off', 'left_out']),
  /** The sentences of the answer that deal with it, by their places in `sentences`, from 0 on. */
  by: z.array(z.int()),
}
/** Of a text of the answer. */
const Sentence = z.object({
  /** The field of the answer: `letter`, `lines.0.text`. Empty: the answer is one text. */
  field: z.string(),
  /** Its characters in that text, from the first one to the one behind the last one. */
  start: z.int(),
  end: z.int(),
  /**
   * - `held`: the passages `by` say it
   * - `none`: no source says it
   * - `nothing`: it claims nothing, such as a greeting
   * - `unknown`: the model that compares the meaning could not be asked
   */
  is: z.enum(['held', 'none', 'nothing', 'unknown']),
  /** The numbers, days and names in it that no source says. */
  missing: z.array(z.string()),
  /** Its passages, by their places in `passages`, from 0 on. Of one with `none`: those that say something else about it. */
  by: z.array(z.int()),
  /** What the sources say instead, in the words of the model that compared them. */
  says: z.string().optional(),
  /** It says that something was done (`did`), or that somebody is going to do it (`will`), and was held against what was really done. */
  deed: z.enum(['did', 'will']).optional(),
})
const PASSAGE = {
  /** The place in `sources`, from 0 on. */
  source: z.int(),
  /** Where in the source it stands: `page 3`. Empty: nobody knows. */
  place: z.string(),
  /** A digest of the passage, by which a page finds it in the text of its source. */
  mark: z.string(),
}
const HeldSource = z.object({
  /**
   * `input`: what the step was given. `person`: what the person has written. `earlier`: the summary of an earlier conversation. `package`: the instructions of
   * the agent. The others: what the agent has read, decided, calculated or done.
   */
  kind: z.enum(['input', 'file', 'person', 'earlier', 'read', 'action', 'rule', 'calculation', 'memory', 'know_how', 'package']),
  title: z.string(),
  /** `read:find-rules` */
  tool: z.string().nullable(),
  /** Its number in the record. */
  receipt: z.string().nullable(),
  document: z.object({ page: z.string(), version: z.string(), address: z.string() }).optional(),
  /**
   * How an action or a step of the workflow stood when the answer was written, for a sentence with `deed`. `unknown`: nobody knows whether it was done. `over`:
   * nobody has approved it in time. `comes`: it comes after the answer. `may_come`: so it does when the work goes this way.
   * `with_it`: the action that the text itself belongs to.
   */
  state: z.enum(['done', 'failed', 'unknown', 'approved', 'refused', 'over', 'withdrawn', 'open', 'comes', 'may_come', 'with_it']).optional(),
  /** Of its sign in the text, such as `[source 2]`. */
  number: z.int().optional(),
})

/** Why the model that compares the meaning gave no answer. Null: it did, or a program was enough. */
const Without = z.string().nullable()

/** In a conversation. */
export const HeldPart = z.object({
  kind: z.literal('held'), ...COUNTS,
  /**
   * - `enough`: enough sentences have a source
   * - `said`: not enough, and the package wants only that it is said
   * - `let_go`: not enough, and a person has let it go on as it is
   * - `taken_out`: a person has taken sentences out
   */
  became: z.enum(['enough', 'said', 'let_go', 'taken_out']),
  without: Without,
  sentences: z.array(Sentence),
  /** What was asked for. `quote`: the sentence in which it is asked. Left out: nobody has looked at that. */
  asked: z.array(z.object({ quote: z.string(), ...Asked })).optional(),
  /** `quote`: only what the person has said themselves. All other passages stand in their sources. */
  passages: z.array(z.object({ ...PASSAGE, quote: z.string().nullable() })),
  sources: z.array(HeldSource),
})

/** For whoever is asked about the answer. */
export const Checked = z.object({
  ...COUNTS,
  /** What becomes of an answer with too few of them: `person` decides, it is only said, or the agent answers once more and then a person decides. */
  below: z.enum(['person', 'say_so', 'try_again']),
  /** As in a conversation, and `again`: the agent answers once more. `asks`: a person is asked. `stopped`: nobody has let it go on. */
  became: z.enum(['enough', 'said', 'again', 'asks', 'let_go', 'taken_out', 'stopped']),
  without: Without,
  /** The texts of the answer, with the places of the sentences in them. */
  texts: z.array(z.object({ field: z.string(), text: z.string() })),
  sentences: z.array(Sentence),
  /** What was asked for. `quote`: the sentence in which it is asked. Null, as for a passage: somebody else has said it in their conversation. Left out: nobody has looked at that. */
  asked: z.array(z.object({ quote: z.string().nullable(), ...Asked })).optional(),
  /** `quote`: null for the words that somebody else has said in their conversation. */
  passages: z.array(z.object({ ...PASSAGE, quote: z.string().nullable() })),
  sources: z.array(HeldSource),
})
