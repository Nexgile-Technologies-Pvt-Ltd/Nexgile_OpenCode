import type { InformationClass } from './classes.ts'
import type { Decimal, Json, JsonObject, Time } from './json.ts'

export interface ModelToolCall {
  /** Given by the model. Its result goes back under the same id. */
  callId: string
  name: string
  /** As the model wrote it. It is not checked yet. */
  input: JsonObject
  /** Only when what the model wrote was no JSON object: what was wrong with it. `input` is then empty, and the call must not be made. */
  inputProblem?: string
}

/** One page of a file as a picture, for a model that can see (FIL-2). */
export interface ModelPicture {
  file: string
  /** The first one is 1. */
  page: number
  /** What it is, for the model. It stands before the picture and holds nothing of the case. */
  about: string
  /** In base64. Only what goes to a model has it: in a message that is kept, the page is only named. */
  jpeg?: string
}

/** What was said so far. Texts from documents and systems are only ever in `tool` and `user` messages, never in the instructions. */
export type ModelMessage =
  | { role: 'user'; text: string; pictures?: ModelPicture[] }
  | {
      role: 'assistant'
      text: string
      toolCalls: ModelToolCall[]
      /** What the vendor wants to get back unchanged, such as a signed thought. Nobody else reads it. */
      vendor: Json
    }
  | { role: 'tool'; callId: string; name: string; text: string; isError: boolean }

export interface ModelTool {
  name: string
  /** The description from the package, never the one that a server sends. */
  description: string
  /** JSON Schema. */
  input: JsonObject
}

/** How hard a request is, for a role that has other models for easy and hard ones (MDL-3). Everything else is for the model of the role itself. */
export type RequestLevel = 'easy' | 'normal' | 'hard'

export interface ModelRequest {
  areaId: string
  /** The run that asks: it keeps the models that it began with. Missing: a question outside of a run, which gets the models of now. */
  runId?: string
  /**
   * Of a question outside of a run: the cases whose texts it holds. An empty list: of no case, such as made-up texts. Where the area has rules for classes
   * of information, a question that says neither `runId` nor this counts as one with texts of the highest class.
   */
  textsOf?: readonly string[]
  /** Beside that, or for texts that belong to no case: the class of information that stands in them, such as `au.protected`. The highest one counts. */
  ofClass?: InformationClass
  /** The release that asks. The reserve model is only taken when this release has passed its tests with it. */
  releaseDigest: string
  /** The name of the role in `models.yaml`: `main`, `reserve`, `judge`. The settings of the area say which model it is. */
  role: string
  instructions: string
  /**
   * So many letters at the beginning of the instructions are the same for every question of this kind, and what stands behind them is not. A vendor that
   * keeps what it has read is told to keep them by themselves. Missing: all of them.
   */
  shared?: number
  messages: ModelMessage[]
  tools: ModelTool[]
  /** False: the answer may call none of the tools. They stand there because the messages speak of them, and some vendors refuse a request without them. */
  mayCall?: false
  /** The most tokens that the answer may have. */
  maxOutputTokens: number
  /** False: the model answers at once, also when the settings of the area let it think. For a question whose answer matters little. */
  thinks?: false
  /** So many tokens fewer the texts have because of their short lists (STP-4). The answer says what they would have cost, and no vendor hears of it. */
  shorterBy?: number
  /** What the agent asks for in its package. What the settings of the area do not allow becomes the nearest value that they do. */
  temperature?: number
  topP?: number
  /**
   * The answer names one of a few words in this field of its JSON, and whoever asks wants to know how likely each of them was. A vendor that does not
   * say it is asked all the same, and the answer comes without `chances`.
   */
  chances?: { field: string; of: readonly string[] }
  /** What has to hold for a connection before a text of this agent goes there, such as `eu`. A model without one of them is never asked. */
  labels?: readonly string[]
  /** There is no money left for a second model when the first one took the question and gave no answer. */
  onePaid?: true
  /** Whoever ends the call by its signal wants to know what it has used until then: the answer is a failure `canceled` that says it, and no error. */
  tellsWhenCut?: true
  /** Somebody sits in front of a screen and waits for the answer: where the maker takes only so many questions in a minute, this one goes before the others. */
  isWatched?: true
  /** Of whoever asks the same again after a while: since when nothing has answered. It is for the operators, and no vendor sees it. */
  awaySince?: Date
  /**
   * In place of the model of the role: the one for easy or hard requests, or the one that says how hard a request is. Only for a role to which
   * `levelsFor` has given levels, and then no other model steps in for it.
   */
  level?: 'easy' | 'hard' | 'decides'
}

/** The model that answered, by its exact name and version, for the record. */
export interface ModelName {
  /** The name of the connection of the area. */
  connection: string
  model: string
  /** The version that the vendor named in its answer, or null. */
  version: string | null
}

export interface ModelUsage {
  /** Tokens that were neither read from nor written to a cache. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** The vendor sent no numbers: they are the highest that are possible. */
  estimated: boolean
}

export type ModelFailure =
  | 'no_connection'
  | 'rate_limited'
  | 'server_error'
  /** The stream ended in the middle of the answer. What came is thrown away. */
  | 'broken_answer'
  /** The key or the right to use the model is missing. */
  | 'not_allowed'
  | 'model_gone'
  /** The messages are longer than the model can read. */
  | 'too_long'
  /** The vendor's own filter refused. */
  | 'filtered'
  | 'price_unknown'
  /** The settings of the area name no model for this role, or its key cannot be read. */
  | 'not_set_up'
  /** A person stopped this model or its connection (RTM-10). */
  | 'stopped'
  /** The connection of the model lacks a label that the agent asks for, or the rules of the organisation do not allow the model (SAF-1). Nothing was sent. */
  | 'not_for_agent'
  | 'bad_request'
  /** Whoever asked has broken it off: its run was canceled, or the time of its step was over. Only for a request with `tellsWhenCut`. */
  | 'canceled'

/** One request that was sent to a vendor. */
export interface ModelTry {
  connection: string
  model: string
  /** Null for the one that gave the answer. */
  failure: ModelFailure | null
}

/**
 * How a call went, as this program has measured it and as the vendor has counted it (SEE-1). What nobody has said is null, which is not 0. There is no
 * word of the call in it.
 */
export interface ModelMeasured {
  /** When it began, by the clock of the machine. How long everything took is measured with another clock, which nobody can set. */
  beganAt: Time
  /** All of it, with the tries that failed and the pauses between them. */
  ms: number
  /** From the beginning until the last request was sent. Null: nothing was. The next ones count from there. */
  sentMs: number | null
  firstPieceMs: number | null
  /** Null: it wrote no word, such as when it only calls a tool. */
  firstWordMs: number | null
  /** From the first word to the last one. Null as well when all of them came at once. */
  writingMs: number | null
  words: number
  /** Tokens for thinking, which are a part of the output, and what they cost. */
  thinking: number | null
  thinkingUsd: Decimal | null
  /** Tokens that came from the cache of the vendor. */
  cached: number | null
  /** What that cache has saved, in US dollars (SEE-3). Below 0: the call wrote into it, which costs more, and read less from it. Null: the vendor tells nothing of a cache, or nobody set a price. */
  savedUsd: Decimal | null
  /** Why the model stopped, in the word that its vendor has for it. */
  stopped: string | null
  /** Every request that was sent, in their order. The last one belongs to the times above. */
  tries: ModelTry[]
}

/** Why a model of the list did not answer (MDL-2). The last ones: nobody asked it, because it may not or cannot step in. */
export type PassedOverReason = 'away' | 'slow' | 'limit' | 'stopped' | 'not_allowed' | 'not_set_up' | 'model_gone' | 'bad_request' | 'too_long' | 'not_tested' | 'not_for_agent' | 'price_unknown'

export interface PassedOver {
  connection: string
  model: string
  reason: PassedOverReason
  /** Since when it has not answered anybody. Null when that says nothing. */
  since: Time | null
}

/** A model that took the question, and was left before its answer was there. The vendor may count what it did. */
export interface LeftCall {
  model: ModelName
  failure: ModelFailure
  usage: ModelUsage
  costUsd: Decimal | null
  /** What the rest of the call cost, without this. */
  restUsd: Decimal | null
  /** Of its own request alone. */
  measured?: ModelMeasured
}

/** What a model does not take, and so did not get. */
export type LeftOutValue = 'temperature' | 'top_p'

interface OfList {
  /** The models of the list that did not answer in this call, in their order. Missing when there is none. */
  passedOver?: PassedOver[]
  /** Its cost is a part of `costUsd`. At most one in a call. */
  left?: LeftCall
}

interface OfLevel {
  /**
   * The model of another level than the usual one was asked (`level` of the request): what the same tokens cost with the model of the role, in US
   * dollars. `"0"` for a question how hard a request is, which nobody asks without levels. Null: nobody set a price for one of the two.
   */
  normalUsd?: Decimal | null
}

interface WithPictures {
  /** Pictures went along to a model. Missing: there were none, or no model that was asked can see. */
  hadPictures?: true
}

interface Shorter {
  /** What the tokens of `ModelRequest.shorterBy` would have cost beside the others of this call, in US dollars. Null: nobody set a price for the model. */
  shorterUsd?: Decimal | null
}

interface Measured {
  /** Missing: the area has the part `models` off, or the answer comes from a recording. */
  measured?: ModelMeasured
  /** The area says that what this model thinks is kept with the run. */
  keepsThinking?: true
}

export type ModelAnswer = OfList & OfLevel & WithPictures & Shorter & Measured & AnswerOfOne
type AnswerOfOne =
  | {
      kind: 'answer'
      message: Extract<ModelMessage, { role: 'assistant' }>
      /**
       * `length`: the answer is cut at `maxOutputTokens`. `enough`: whoever reads it while it comes wanted no more of it, and the message holds what
       * had come. Neither may be used as a whole one.
       */
      ended: 'finished' | 'tool_calls' | 'length' | 'enough'
      model: ModelName
      usage: ModelUsage
      /** In US dollars, or null when nobody set a price for the model. */
      costUsd: Decimal | null
      /** Every request that was sent, in their order. More than one: something was repeated, or another model of the list answered. */
      tries: ModelTry[]
      leftOut?: LeftOutValue[]
      /** How likely the model found each word of `ModelRequest.chances`, all together 1. Missing: the vendor did not say it. */
      chances?: Record<string, number>
    }
  | {
      kind: 'failed'
      code: ModelFailure
      message: string
      /** How long the vendor asks to wait, or null. */
      retryAfterMs: number | null
      /** For `rate_limited`: nothing was sent in the end, because the vendor takes the questions of others meanwhile, as many as it can. The turn of this one comes in about `retryAfterMs`. */
      inLine?: true
      model: ModelName | null
      /** What was used all the same, or null when the vendor did no work. */
      usage: ModelUsage | null
      /** What it cost all the same. `"0"` when the vendor did no work, null when nobody set a price for the model. */
      costUsd: Decimal | null
      tries: ModelTry[]
    }

/**
 * Somebody reads the words of an answer while the model writes them (CHT-2). An answer that breaks off behind its first words is a failure and is
 * not begun anew by the client: whoever calls knows what of it was shown.
 */
export interface ModelWatch {
  /**
   * The next piece of the words, as the vendor sent it. A vendor that sends no pieces gives all of them at once. It must not throw.
   *
   * - Repeat: a call that is made again gives its pieces from the beginning.
   * - Restart: the pieces are lost, and the call is made again.
   * - Cancel: no more pieces come once the signal has fired.
   */
  text(piece: string): void
  /** Fires when the reader wants no more. The call ends at once, with what came until then and what was used for it. */
  enough: AbortSignal
}

/** Whose texts somebody hands on, for the rules about classes of information such as PROTECTED (GRD-3). Without a word about it they count as of the highest class. */
export type OfTexts = Pick<ModelRequest, 'runId' | 'textsOf' | 'ofClass'>
/** Why the texts of a case, or of a run, may not go to a system of the area, by its name in the settings. Null: they may. */
export type WhyNotTo = (areaId: string, of: OfTexts, system: string) => Promise<string | null>

/** Calls a model (RTM-5). Which one, with which key and at which price, stands in the settings of the area, not in a package. */
/** The wait of a run for its turn at a vendor that takes only so many questions in a minute has this name, and behind it the key of the step. No signal ends it: it is over at its time. */
export const IN_LINE = 'line:'

/** Is told that a question waits now for its turn at a vendor that takes only so many in a minute, and that it does not wait any more: that is no time of whoever asks. */
export type TellsOfLine = (isWaiting: boolean) => void

export interface ModelClient {
  /**
   * The most that this call can cost, for the check of a budget before it is made. `price_unknown` when the settings hold no price: an agent
   * with a limit of money then does not call. `0` when the call would end with `not_set_up`. `usdOfTwo`: when a model may be left for the next
   * one after it began to work, and both are paid. Who has no money for that asks with `onePaid`. `model`: the one that is asked first.
   *
   * - Repeat: the same request costs the same, until somebody changes the price.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  highestCost(request: ModelRequest): Promise<{ kind: 'cost'; usd: Decimal; usdOfTwo?: Decimal; model?: ModelName } | { kind: 'price_unknown'; model: ModelName }>

  /**
   * The most tokens that one picture counts, at the models that may answer this request. Null: none of them can see, so no picture has to be made.
   * Without this method: null.
   *
   * - Repeat: the same answer, until somebody changes the settings, or a vendor says that its model takes no pictures.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  takesPictures?(request: Pick<ModelRequest, 'areaId' | 'runId' | 'textsOf' | 'ofClass' | 'role' | 'labels'>): Promise<number | null>

  /**
   * Whether the settings name a model for this role. Without this method: yes, and a call says when there is none.
   *
   * - Repeat: the same answer, until somebody changes the settings.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  hasModel?(request: Pick<ModelRequest, 'areaId' | 'runId' | 'textsOf' | 'ofClass' | 'role' | 'labels'>): Promise<boolean>

  /**
   * The levels of a role that this agent may use (MDL-3). Null: all of its requests go to the model of the role, because the settings name no others,
   * its release has not proved that its answers stay as good, or one of the models may not work for it. Without this method: null.
   *
   * - Repeat: the same answer, until somebody changes the settings.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  levelsFor?(request: Pick<ModelRequest, 'areaId' | 'runId' | 'releaseDigest' | 'role' | 'labels'> & { agentId: string }): Promise<{ hasHard: boolean; sureFrom: number } | null>

  /**
   * The vendor takes only so many questions in a minute, and others stand before this one: the turn of this one comes in about so many milliseconds, and whoever can wait without
   * holding anything asks then. Null: it can be asked now, and waits some seconds at the most. Without this method: null.
   *
   * - Repeat: another number each time.
   * - Restart: nothing is kept. Who asks again stands in the line by the age of their run.
   * - Cancel: who does not come back is forgotten after two minutes.
   */
  comesBackIn?(request: ModelRequest): Promise<number | null>

  /**
   * This run has waited for somebody to repair what the settings say of its models. It began with others than those that hold now, and from
   * here on it works with the ones that hold now. Without this method, the run has them already.
   *
   * - Repeat: it takes what holds then.
   * - Restart: the run keeps it.
   * - Cancel: does not concern it.
   */
  takeRepair?(run: Pick<ModelRequest, 'areaId' | 'runId'>): Promise<void>

  /**
   * One call. A failure is an answer, not an exception; it rejects only for a cancel. It repeats what may pass (429, 5xx, no connection) by
   * itself for a short time, and takes another model of the list, or the reserve, only when the settings and the release allow it.
   *
   * `inLine`: hears that the question waits for its turn.
   *
   * - Repeat: a second call costs money again. The caller keeps the answer as a durable step.
   * - Restart: an answer that was not kept is lost and paid.
   * - Cancel: ends the call at the vendor and rejects with the reason of `signal`. With `tellsWhenCut`, it answers with the failure `canceled`, and
   *   `tries` is empty when nothing was sent.
   */
  call(request: ModelRequest, signal?: AbortSignal, watch?: ModelWatch, inLine?: TellsOfLine): Promise<ModelAnswer>
}
