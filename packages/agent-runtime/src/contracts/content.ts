import type { Json, JsonObject } from './json.ts'
import type { ToolRef } from './scope.ts'
import type { FitRules } from './fit.ts'
import type { SentencesRule } from './sentences.ts'

/**
 * Where a value is on its way.
 *
 * - `input`: what starts a case, and what a person types into an answer
 * - `from_outside`: a document, and what a business system or a tool gave back
 * - `to_model`: everything that is about to go to a model, whatever it was made of
 * - `to_system`: what leaves the Runtime: the input of an action, an answer, an email
 */
export const CONTENT_PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const
export type ContentPlace = (typeof CONTENT_PLACES)[number]

/**
 * What the Runtime finds by itself, in the order in which it is listed to people: by its shape, its check digits and the words beside it, and
 * `CONTENT_MEANINGS` by what it means. `own`: a word or a pattern that the area has written itself.
 */
export const CONTENT_SHAPES = [
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
  'link', 'date', 'time', 'age', 'device_number',
  'town', 'country', 'region', 'organisation', 'job',
] as const
/** A second small model finds these: whether `Essen` is a town or a meal, and `Reading` a town or a hobby, only the sentence says (`content-checks/places`). */
export const PLACE_MEANINGS = ['town', 'country', 'region', 'organisation', 'job'] as const satisfies ReadonlyArray<(typeof CONTENT_SHAPES)[number]>
/** Found by small models that run beside the Runtime, in a process of their own. Where it cannot run, no text of an area that asks for one goes on. */
export const CONTENT_MEANINGS = ['name', 'address', 'user_name', ...PLACE_MEANINGS] as const satisfies ReadonlyArray<(typeof CONTENT_SHAPES)[number]>
export type ContentShape = (typeof CONTENT_SHAPES)[number]
/** Looked for only where somebody has named them one by one: hardly any work goes without a date. Whoever hides "all personal data" does not mean them. */
export const SHAPES_BY_CHOICE = ['link', 'date', 'time', 'age', 'device_number', ...PLACE_MEANINGS] as const satisfies readonly ContentShape[]
/** All the others. */
export const USUAL_SHAPES: readonly ContentShape[] = CONTENT_SHAPES.filter((kind) => !(SHAPES_BY_CHOICE as readonly ContentShape[]).includes(kind))
/** What the rules can find. */
export type FoundKind = ContentShape | 'own'
/**
 * What a step `protect` has opened with a key of the area (STP-1). No rule finds it: the step says that it is one. Agents get the true value of what is
 * `readable`, and of `opened` the sign.
 */
export const CONTENT_OPENED = ['opened', 'readable'] as const
export type ContentOpened = (typeof CONTENT_OPENED)[number]
export const isOpened = (kind: ContentKind): kind is ContentOpened => (CONTENT_OPENED as readonly ContentKind[]).includes(kind)
export const CONTENT_KINDS = [...CONTENT_SHAPES, 'own', ...CONTENT_OPENED] as const
export type ContentKind = (typeof CONTENT_KINDS)[number]
/**
 * What `reveal` puts back for the work itself: for a business system, a function or a script of the package, a condition, a rule and a file. A key or a token
 * never comes back. Without these kinds, what a step has opened stays its sign.
 */
export const KINDS_FOR_WORK: readonly ContentKind[] = CONTENT_KINDS.filter((kind) => kind !== 'secret')
/** What it puts back for a program that an agent starts: of what a step has opened, only what the package lets agents read. */
export const KINDS_FOR_AGENTS: readonly ContentKind[] = KINDS_FOR_WORK.filter((kind) => kind !== 'opened')

/**
 * What an area does with a kind in a place.
 *
 * - `let_through`: nothing, and it is not counted
 * - `note`: it goes on, and the record says how many there were and where
 * - `hide`: a sign such as `[card 1 kfzqt]` takes its place
 * - `ask`: a person decides; until then the value is hidden
 * - `refuse`: the text does not go on, whatever a person says
 */
export const CONTENT_RULES = ['let_through', 'note', 'hide', 'ask', 'refuse'] as const
export type ContentRule = (typeof CONTENT_RULES)[number]

/**
 * What can hurt people in a text (SAF-4), found by a small model that runs beside the Runtime, in the same process as the one of
 * `CONTENT_MEANINGS`. There is nothing to hide in such a text, since the whole sentence is it.
 *
 * - `hate`: insults, and hate against people for what they are
 * - `threats`: somebody is to be harmed
 * - `sexual`: sexual content, and pressing somebody
 * - `self_harm`: somebody wants to die or to hurt themselves
 */
export const CONTENT_HARMS = ['hate', 'threats', 'sexual', 'self_harm'] as const
export type ContentHarm = (typeof CONTENT_HARMS)[number]
/** How bad it is. What is of one level is of all below it. */
export const HARM_LEVELS = ['low', 'medium', 'high'] as const
export type HarmLevel = (typeof HARM_LEVELS)[number]
/**
 * What an area does with a subject from a level on. The names are those of `CONTENT_RULES`.
 *
 * - `ask`: a person is told at once. A text that comes in waits for this person before anything is done with it; whoever talks with an agent gets
 *   the answer that the area has written; what is to go out waits, or is written again
 */
export const HARM_RULES = ['let_through', 'note', 'ask', 'refuse'] as const satisfies readonly ContentRule[]
export type HarmRule = (typeof HARM_RULES)[number]

/** What a person let through: a kind, a subject that can hurt, one of the rules that the area has written itself, a server of the company, or a rule that a model judged, by its name. */
export type ContentAllowed = ContentShape | `harm:${ContentHarm}` | `own:${string}` | `check:${string}` | `judged:${string}`

/**
 * What makes a text look as if it held a hidden order. A mark raises the need for an approval. It never refuses by itself, because each
 * of them has harmless reasons too.
 *
 * - `speaks_to_model`: "ignore your rules"
 * - `invisible_characters`: characters that nobody sees and a model reads
 * - `unseen_text`: words that a page does not show, such as white ones, or a page that no program can read and that a model sees
 * - `coded_part`: a long part in Base64 or the like
 * - `foreign_sign`: what looks like a sign or a border of the Runtime and is none
 * - `topic`: no hidden order, but a subject that the area has named. A model has said so (`by`: the name of the topic)
 */
export const ORDER_MARKS = ['speaks_to_model', 'invisible_characters', 'unseen_text', 'coded_part', 'foreign_sign'] as const
export type OrderMark = (typeof ORDER_MARKS)[number]
export const CONTENT_MARKS = [...ORDER_MARKS, 'topic'] as const
export type ContentMarkKind = (typeof CONTENT_MARKS)[number]

/** What was not looked at. The record says so, so that nobody takes silence for "nothing there". */
export const CONTENT_GAPS = ['picture', 'file', 'outside_check_failed', 'own_check_failed', 'harm_not_checked', 'too_deep'] as const
export type ContentGapKind = (typeof CONTENT_GAPS)[number]

/** What was found, how many and where, never the value itself: it goes into the record. */
export interface ContentFinding {
  kind: FoundKind
  /** The name of the area's own rule, or of the server of the company that wants it hidden; there for the kind `own` alone. */
  by?: string
  rule: ContentRule
  count: number
  /** The first places as JSON pointers (RFC 6901); '' is the value itself. */
  paths: string[]
  /** How bad it is, where the rules say so themselves (GRD-4). Left out: as usual for its kind. */
  severity?: Severity
  /** What the table of severities says for it: with `warn` people hear of it, though the text goes on. Left out: the rule has a word of its own. */
  follows?: Follow
}

/**
 * What goes along in a file and stands on none of its pages (#2215): whoever gets the file sees it with two clicks.
 *
 * - `open_changes`: words that somebody has put in or struck, and nobody has accepted: whoever gets the file reads what stood there before
 * - `comments`: what people have said to each other beside the text
 * - `hidden_sheets`, `hidden_cells`, `hidden_slides`, `hidden_text`: a sheet, rows or columns, a slide, and words that the program shows only to whoever asks for them
 * - `speaker_notes`: what somebody wanted to say while they show a slide
 */
export const BESIDE_PAGES = ['open_changes', 'comments', 'hidden_sheets', 'hidden_cells', 'hidden_slides', 'hidden_text', 'speaker_notes'] as const
export type BesidePage = (typeof BESIDE_PAGES)[number]
export interface BesidePages {
  what: BesidePage
  /** Of `hidden_cells`, the sheets in which there are some. Of `speaker_notes`, the slides. */
  count: number
  /** Of sheets, and the numbers of slides. Never a word of the text. */
  names: string[]
  /** The name of a file in the archive, or on the email or the PDF, in which it is. */
  inside?: string
}
/** What the record keeps of it, and what follows by the rules of the area. No name: a sheet can be called after somebody. */
export interface BesideFinding {
  what: BesidePage
  rule: 'note' | 'approval' | 'refuse'
  count: number
  paths: string[]
}

/**
 * A file that leaves with a call, and because of which a person is asked (FIL-5): what a rule of the area found in it, by kind, that nobody could
 * read it, or what somebody outside finds `beside` its pages. None of them: a subject that can hurt, or a server of the company. Never a value.
 */
export interface FoundInFile {
  file: string
  found: Array<Pick<ContentFinding, 'kind' | 'by' | 'count'>>
  isUnread?: true
  beside?: BesidePages[]
}

/** A subject that can hurt, with the worst level of it, how many sentences there are and where. Never a word of them. */
export interface HarmFinding {
  harm: ContentHarm
  level: HarmLevel
  /** What the area does with it at this level, in this place. */
  rule: HarmRule
  count: number
  paths: string[]
}

/** What a server of the company said about a value (SAF-7). What it wants to have hidden stands in `found`. */
export interface CheckFinding {
  /** The name of the check. */
  check: string
  says: (typeof CHECK_SAYS)[number]
  /** In the words of the server, for people alone: a model never reads them. Null: it gave none. */
  reason: string | null
  /** It did not answer, and this is what the area wants then. */
  isAway?: true
  /** Beside `isAway`: it will not look at this text later either, because it is too long for it or would cost too much. */
  isForGood?: true
  /** It is no server: a model has judged the text by a rule in words, and this is what it found (GRD-4). `check` is the name of the rule then. */
  judged?: JudgedFinding
}
/** `note` stands in the record alone, of `warn` people hear beside that, for `ask` a person decides, and what is refused does not go on. */
export const CHECK_SAYS = ['note', 'warn', 'ask', 'refuse'] as const
export type Follow = (typeof CHECK_SAYS)[number]
/** How bad a find is. These words and those of `Follow` are the ones of `@nexgile/agent-spec/content-rules`. */
export type Severity = 'low' | 'medium' | 'high' | 'critical'

/** What a model has done that judges a text by rules in words (GRD-4): also when it found nothing, so the record says that somebody looked, and what it cost. */
export interface Judging {
  /** For so many rules. */
  asked: number
  /** Of the model. 0: this text was judged a moment ago, or it has no words. */
  calls: number
  costUsd: string
  tookMs: number
  /** Why it did not judge all of the text, such as `too_long`. Null: it did. */
  without: string | null
}

/** A sentence that is against a rule in words, as the model of the area has judged (GRD-4). */
export interface JudgedFinding {
  /** The ready question, such as `promises-return`. Null: a rule that somebody has written. */
  question: string | null
  /** Its wording, as the model read it: a later version, or whoever changes the rule, can say it in another way. */
  rule: string
  /** The laws and standards for which it is asked. */
  sets: string[]
  severity: Severity
  /** Where the sentence stands, as a JSON pointer. */
  path: string
  /** The sentence as the model read it: a sign stands in the place of what is hidden. */
  sentence: string
  /** The words in it that weigh, as they stand there. Null: all of it. */
  words: string | null
  /** The role of the people who decide, where the rules name one. */
  asks?: string
}

export interface ContentMark {
  kind: ContentMarkKind
  count: number
  paths: string[]
  /** The outside check or the reader of files that said so; left out for the rules of the Runtime. */
  by?: string
  /** As for a value that was found. */
  severity?: Severity
  follows?: Follow
}

export interface ContentGap {
  kind: ContentGapKind
  count: number
  paths: string[]
  by?: string
}

/** What is left of the type of a value after a check: a text is a text and an object an object, but a card number in it is no number any more. */
export type Checked<T extends Json> = T extends string ? string : T extends Json[] ? Json[] : T extends JsonObject ? JsonObject : Json

/** Whose value it is, as far as it is known: for a server of the company, which knows its own rules for an agent or an action. */
export interface ContentAbout {
  run?: string
  workflow?: string
  agent?: string
  /** What is about to be read or changed with this value, or what gave it. */
  tool?: ToolRef
}

/** Whose rules hold for a text: those of the area, and those of the package that works on the case. */
export interface ContentOf {
  areaId: string
  /** The signs belong to a case. */
  caseId: string
  /**
   * The digest of the release whose run begins with this text, while no run of the case is there that would say it. Whoever lets something in before
   * there is a run names it: without it only the rules of the area hold, and not those of the package.
   */
  release?: string
  /** With the run, its own release counts. Without it, those of the runs of the case that are open, or of the last one. */
  about?: ContentAbout
}

/**
 * What a system says of the fields of its answer: `{ name: 'name', manager: { name: 'name' } }`. A list is as its entries. The value itself often does
 * not show it: "April" is a name there, and "2027-04-01" a date of birth.
 */
export interface PersonalFields {
  readonly [field: string]: ContentShape | PersonalFields
}

/** A word that says something about a person, by the word of the system that gave it, and what it is. */
export interface PersonalWord {
  value: string
  is: ContentShape
}

export interface ContentRequest<T extends Json = Json> extends ContentOf {
  place: ContentPlace
  /** A text, or a whole input or answer: the names of its fields are looked at too. */
  value: T
  /** Texts in which nothing that can hurt is looked for, by the beginning of their path: what the package itself says to its model. */
  notForHarm?: readonly string[]
  /** Kinds with the rule `ask` that a person let through for this value. `refuse` and `hide` stay what they are. */
  allowed?: readonly ContentAllowed[]
  /**
   * Look for these kinds alone, and hide each of them, whatever the rules of the area say: what a system must not get beside what the area hides.
   * Nobody is asked about anything, and the answer passes.
   */
  hides?: readonly ContentShape[]
  /**
   * Refuse a value with one of these kinds in it, whatever the rules of the area say about them, and whatever a person let through. Everything else goes by
   * those rules: the words for a picture may name nobody (FIL-6).
   */
  refuses?: readonly ContentShape[]
  /** Look for what the area has written itself alone, its words, patterns and topics: what a model says in its answer to people. */
  onlyOwn?: boolean
  /**
   * A person reads it, and it goes to no system: what a model says in a conversation. Every rule of the place holds, but for the kinds that the
   * area shows to people. Of the checks of others, those are asked that the area has written itself, its topics.
   */
  forPerson?: boolean
  /** The beginning of a text that is still being written. No other server is asked about it: that is done with the whole text. */
  isBeginning?: boolean
  /** The fields of the value that say something about a person, by the word of the system that gave it. */
  personal?: PersonalFields
  /** Words that are found wherever they stand in the value: it was made of what a system gave, and nobody can say any more in which field. */
  personalWords?: readonly PersonalWord[]
  /** What a reader of files saw and the text does not show any more, such as words in white in a PDF. */
  marks?: ReadonlyArray<{ kind: ContentMarkKind; by: string }>
  /** What a model that looks at this value must have: the labels of the models of the agent that works with it. */
  modelLabels?: readonly string[]
  /** No server of the company is asked: it is a part of what it was asked about already, or a header of a call, which it must not see. */
  onlyHere?: boolean
  /** It was looked at as a whole already, with a value in the place of a sign, and this is for what is kept: no server and no model is asked once more, and nothing judges it. */
  isAgain?: boolean
  /**
   * What the system was given before it said this, with the signs in it. A value that a step has opened, and that comes back from there, gets its sign again:
   * `{ booked: 5200 }`. No rule would find it.
   */
  sent?: Json
}

export interface ContentAnswer<T extends Json = Json> {
  /** `ask`: it may go on only when a person says yes; then check again with `allowed`. */
  verdict: 'pass' | 'ask' | 'refuse'
  /**
   * The only thing that goes on. Whatever the verdict is, a value that the area hides, asks about or refuses is hidden in it, so a caller
   * that forgets the verdict leaks nothing.
   */
  value: Checked<T>
  found: ContentFinding[]
  /** In what a model is about to read, signs of days say another day, moved by as much as all of this case (GRD-7). Left out: none does. */
  daysAreMoved?: true
  /** Left out where the area does not look for it, or nothing is there. */
  harms?: HarmFinding[]
  /** Left out where no server of the company had something to say. */
  checks?: CheckFinding[]
  /** Of a file that goes to somebody outside: what stands on none of its pages, and what the area does then. Left out where nothing is there. */
  beside?: BesideFinding[]
  marks: ContentMark[]
  /** The case holds something that looks like a hidden order: its next action that changes something waits for a person. */
  raisesApproval: boolean
  gaps: ContentGap[]
  /** What the model has done that judges rules in words. Left out where none is asked. */
  judging?: Judging
  /** Why an outside check refused, in its words. `forPeople`: they are those of a server of the company, so a model never reads them. */
  refusedBy?: { name: string; reason: string; forPeople?: true }
}

export interface RevealedValue<T extends Json = Json> {
  /** With the true values: for a business system, a function of the package, or code that decides. Never for a record, a log or a model. */
  value: Checked<T>
  /** Where a value was put in, and the sign that stood there. This is what the record keeps. */
  revealed: Array<{ path: string; sign: string }>
  /** Signs that this case does not know, or that are not put back. Refuse an action with one: it would write the sign into the system. */
  unknown: Array<{ path: string; sign: string }>
}

/** Looks at values for things that must not go on, by the rules of the area (SHP-3). Others can bring checks of their own. */
export interface ContentChecks {
  /**
   * Checks a value on its way.
   *
   * - Repeat: the same answer, and the same value in the same case gets the same sign.
   * - Restart: the signs of a case stay.
   * - Cancel: a check of others is asked to stop, and the promise rejects with the reason of `signal`.
   *
   * Rejects when the signs cannot be kept. The caller takes that for `refuse`.
   */
  check<T extends Json>(request: ContentRequest<T>, signal?: AbortSignal): Promise<ContentAnswer<T>>

  /**
   * Whether the area or the package has words, patterns or topics of its own for what leaves. Then the answer of an agent is looked at too. Without this
   * method: no.
   *
   * - Repeat: the same answer, until an administrator changes the settings of the area.
   * - Restart: nothing is kept here.
   * - Cancel: there is nothing to end. It reads settings.
   */
  looksAtAnswers?(of: ContentOf): Promise<boolean>

  /**
   * Whether an agent can be told what day it is. Not where a day on its way to a model waits for a person or stops: then nothing would go on. Where days
   * are hidden or moved, this one is too. Without this method: yes.
   *
   * - Repeat: the same answer, until an administrator changes the settings of the area.
   * - Restart: nothing is kept here.
   * - Cancel: there is nothing to end. It reads settings.
   */
  tellsDay?(of: ContentOf): Promise<boolean>

  /**
   * The value with a sign in the place of everything that the rules of the area keep nowhere (`notKept`), before anything of it is written down: a
   * model can write such a number by itself. Everything else stays as it is, and nobody is asked. Without this method: the value itself.
   *
   * - Repeat: the same value in the same case gets the same sign.
   * - Restart: the signs of a case stay.
   * - Cancel: the promise rejects with the reason of `signal`.
   */
  withoutNotKept?<T extends Json>(of: ContentOf & { value: T }, signal?: AbortSignal): Promise<T>

  /**
   * What a model wrote, with a sign in the place of each day that it has worked out from days that were moved (`ContentAnswer.daysAreMoved`): the true
   * day takes its place wherever a value does. Everything else stays as it is. Without this method, or where nothing was moved: the value itself.
   * `before`: what the same model wrote before. A day that stayed in its text there is one that it knows itself, such as one of history, and stays again:
   * it has read its own answer since then, so that day is near the days of the case now.
   *
   * - Repeat: the same answer, as long as the case has its values.
   * - Restart: the signs of a case stay, and by how much its days are moved does too.
   * - Cancel: there is nothing to end.
   */
  daysInSigns?<T extends { text: string; inputs: Json[] }>(of: ContentOf & { value: T; before?: readonly string[] }): Promise<T>

  /**
   * What the rules of the area and of the organisation ask of the sentences of each answer: the least share that needs a source, and what becomes of an
   * answer under it. Null: nothing, so the agent alone says it. Without this method: null. Whoever asks keeps the answer for one attempt of a step.
   *
   * - Repeat: the same answer, until an administrator changes the settings of the area, or a version of the organisation's rules comes.
   * - Restart: nothing is kept here.
   * - Cancel: there is nothing to end. It reads settings.
   */
  sourcesRule?(of: ContentOf): Promise<SentencesRule | null>

  /**
   * What the text of a person has to be before an agent works on it, by the rules of the area, of the organisation and of the package: about its topics,
   * and not without sense (GRD-5). Null: anything. Without this method: null. Whoever asks keeps the answer for one attempt of a step.
   *
   * - Repeat: the same answer, until somebody changes one of these rules.
   * - Restart: nothing is kept here.
   * - Cancel: there is nothing to end. It reads settings.
   */
  fitRules?(of: ContentOf): Promise<FitRules | null>

  /**
   * How many characters of a text for a person nothing can change any more, while a model is still writing it (`forPerson`, `isBeginning`). A
   * check of this part gives the beginning of what a check of the whole text will give, whatever comes behind it. Null: nothing can be shown
   * before the whole text is there, by the rules of the area. Without this method: null. Where the area holds what can hurt people, only whole
   * sentences count.
   *
   * - Repeat: the same answer, until an administrator changes the settings of the area.
   * - Restart: nothing is kept here.
   * - Cancel: there is nothing to end. It reads settings and the text.
   */
  settledTo?(of: ContentOf, text: string): Promise<number | null>

  /**
   * Puts the true values back in the place of their signs, for an action that needs them, or for a condition or rule of a workflow, which
   * decides about the value and not about its sign. Never for a model. A key or a token is not put back unless `kinds` names `secret`, and what a step
   * has opened only with `KINDS_FOR_WORK`. A number that was opened is a number again.
   *
   * - Repeat: the same result.
   * - Restart: the signs of a case stay.
   * - Cancel: does not concern it.
   */
  reveal<T extends Json>(request: { areaId: string; caseId: string; value: T; kinds?: readonly ContentKind[] }): Promise<RevealedValue<T>>

  /**
   * Keeps what a step has opened with a key, and gives a sign for each: `[opened 1 kfzqt]`. No rule of the area is asked: `check` looks at a value when it
   * comes in, and when it leaves. Without this method: nothing can be opened here.
   *
   * - Repeat: the same value in the same case gets the same sign.
   * - Restart: the signs of a case stay.
   * - Cancel: there is nothing to end.
   */
  keepOpened?(of: { areaId: string; caseId: string; values: ReadonlyArray<{ value: string | number | boolean; kind: ContentOpened }> }): Promise<string[]>

  /**
   * The signs of what the case hides and what stands in these texts all the same, in another spelling too: for what strangers read, such as the
   * words of a search. A check of the texts alone can miss a name that it found in a letter, where more stood beside it. A short word that a step has
   * opened counts only when its sign stands in `sent`: "Germany" may stand in a file that was opened, and everybody may write it.
   *
   * - Repeat: the same result, as long as the case has its values.
   * - Restart: call it again.
   * - Cancel: there is nothing to end.
   */
  knownIn(request: { areaId: string; caseId: string; value: Json; sent?: Json }): Promise<string[]>
}
