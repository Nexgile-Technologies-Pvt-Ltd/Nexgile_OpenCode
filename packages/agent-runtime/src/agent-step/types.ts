/** What an agent step gets and gives back (RTM-4). */

import type { ObjectData } from '@nexgile/agent-spec/schema'
import type {
  ActionGateway,
  ContentChecks,
  Decimal,
  DurableContext,
  Json,
  JsonObject,
  ModelClient,
  ModelFailure,
  ModelMessage,
  Questions,
  RunRecord,
  RunScope,
  Stops,
  ToolRef,
} from '../contracts/index.ts'
import type { LimitCode, StepLimits, StepUse } from './limits.ts'
import type { RunTime, StepRule, StepSkill } from './own-tools.ts'
import type { KnowledgeEntry, SourceText, WithheldEntry, WrittenName } from './prompt.ts'

/** A read or an action that the agent's file names. */
export interface StepTool {
  ref: ToolRef
  /** The name by which the model calls it: the id of its file, or with its kind when another tool of the agent has the same id. */
  name: string
  description: string
  /** JSON Schema of the input. */
  input: JsonObject
}

export interface AgentStepRequest {
  /** Unique in the run: the step's id, with the item of an `each` and the round of a `repeat`. */
  key: string
  scope: RunScope
  workflowId: string
  agent: {
    id: string
    role: string
    instructions: string
    /** A role of `models.yaml`, such as `main`. */
    model: string
    /** Exactly the reads and actions that the agent's file names. */
    tools: readonly StepTool[]
    /** Exactly the rules that it names as tools. */
    rules: readonly StepRule[]
    skills: readonly StepSkill[]
    /** The names of tools as the instructions write them, where the model knows them by another one. */
    writtenNames: readonly WrittenName[]
    outputSchema: JsonObject
    /** The same as the package writes it: it also knows amounts, which a JSON Schema cannot compare. */
    output?: ObjectData
    maxOutputTokens: number
    limits: StepLimits
  }
  /** The person in whose name the agent acts, or null. */
  forPerson: string | null
  /** The approved entries of the business map that the agent needs. */
  knowledge: readonly KnowledgeEntry[]
  /** Entries that the agent's file names and that are not in use on this day. */
  withheld: readonly WithheldEntry[]
  time: RunTime
  input: Json
  documents: readonly SourceText[]
  /** What the input and the documents rest on. */
  observationIds: readonly string[]
  /** When the time of the run is over. From then on the step waits for nobody and starts nothing, and ends with `overdue`. */
  until?: Date | null
}

export interface AgentStepServices {
  ctx: DurableContext
  models: ModelClient
  /** Looks at everything before a model gets it, and hides what the area hides (SHP-3). */
  content: ContentChecks
  /** For an area that wants a person to decide whether a kind of value may go to a model. */
  questions: Questions
  gateway: ActionGateway
  record: RunRecord
  stops: Stops
}

export type AgentStepFailure =
  | LimitCode
  | Exclude<ModelFailure, 'too_long' | 'stopped'>
  /** The provider could not answer, also not after several tries over some minutes. */
  | 'model_unavailable'
  /** The messages are longer than the model can read. */
  | 'step_too_large'
  /** The answer did not fit the output schema, also not after two repairs. */
  | 'answer_invalid'
  /** The answer was cut at its highest length, also after two repairs. */
  | 'answer_cut'
  /** The rules of the area do not let a value go to a model, or a person said no to it. */
  | 'content_refused'
  /** An action was started and nobody knows its result. A person has to look before the work goes on. */
  | 'action_unknown'
  /** The time of the run was over. What was under way came to its end. */
  | 'overdue'

export type AgentStepResult = {
  use: StepUse
  costUsd: Decimal
  /** Every message of the step, in order: what the model was told, what it said and what the tools answered. */
  messages: ModelMessage[]
  /** Everything the model saw in this step, by the numbers of the observations. The output rests on all of it (KDL-4). */
  observationIds: string[]
  /** The receipts of the actions that were done, in the order of the answers. */
  receipts: string[]
} & (
  | { kind: 'done'; output: Json }
  /** `attemptId` is set for `action_unknown`. */
  | { kind: 'failed'; code: AgentStepFailure; message: string; attemptId: string | null }
)
