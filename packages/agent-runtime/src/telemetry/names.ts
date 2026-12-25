/**
 * The names under which the Runtime sends something. Those for AI are not final in the standard: they stand here and nowhere else, with
 * the version that they come from, so that a new version is a change of this file. `docs/agents/telemetry.md` lists them.
 */

/** The version of the names below, which each span and number carries with it. Raise it when a name or its meaning changes. */
export const NAMES_VERSION = '1.0.0'

/** The state of github.com/open-telemetry/semantic-conventions-genai from which the names of `AI` are. */
export const AI_NAMES_OF = '2e994c6d59a93bb4fc1752c5378eedb9b8e14d6b'

export const AI = {
  operation: 'gen_ai.operation.name',
  provider: 'gen_ai.provider.name',
  requestModel: 'gen_ai.request.model',
  responseModel: 'gen_ai.response.model',
  /** With those that were read from or written to a cache. */
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  cacheReadTokens: 'gen_ai.usage.cache_read.input_tokens',
  cacheWriteTokens: 'gen_ai.usage.cache_creation.input_tokens',
  agent: 'gen_ai.agent.name',
  tool: 'gen_ai.tool.name',
  toolInput: 'gen_ai.tool.call.arguments',
  toolOutput: 'gen_ai.tool.call.result',
} as const

/** Values of `AI.operation`. */
export const AI_OPERATIONS = { model: 'chat', tool: 'execute_tool' } as const

/** Names of the standard that are final. */
export const SERVICE = { name: 'service.name', version: 'service.version', instance: 'service.instance.id' } as const
export const ERROR_TYPE = 'error.type'

/** Our own. */
export const OUR = {
  area: 'nexgile.area',
  package: 'nexgile.package',
  workflow: 'nexgile.workflow',
  release: 'nexgile.release',
  case: 'nexgile.case.id',
  run: 'nexgile.run.id',
  parentRun: 'nexgile.run.parent_id',
  isTest: 'nexgile.run.is_test',
  startedBy: 'nexgile.run.started_by',
  result: 'nexgile.result',
  step: 'nexgile.step',
  stepKind: 'nexgile.step.kind',
  toolKind: 'nexgile.tool.kind',
  /** Of the time of a tool, how many seconds it waited for a person. */
  waited: 'nexgile.waited',
  role: 'nexgile.role',
  costUsd: 'nexgile.cost.usd',
  /** The number of the event in the record of the run with which the span ends. */
  event: 'nexgile.event.number',
  /** The case has more spans than a trace takes: so many of them were left out so far. */
  leftOut: 'nexgile.trace.left_out',
  input: 'nexgile.input',
  output: 'nexgile.output',
} as const

/** The numbers. Those that end in `_age`, `late` and `duration` are seconds. */
export const NUMBERS = {
  // counted since the setting is there
  runsFinished: 'nexgile.runs.finished',
  runDuration: 'nexgile.run.duration',
  stepsFinished: 'nexgile.steps.finished',
  toolCalls: 'nexgile.tool.calls',
  /** From the request to the answer, without the wait for a person. */
  toolDuration: 'nexgile.tool.duration',
  refusals: 'nexgile.tool.refusals',
  approvals: 'nexgile.approvals.ended',
  approvalDuration: 'nexgile.approval.duration',
  modelCalls: 'nexgile.model.calls',
  modelDuration: 'nexgile.model.duration',
  modelTokens: 'nexgile.model.tokens',
  modelCost: 'nexgile.model.cost.usd',
  // as it is now
  runsOpen: 'nexgile.runs.open',
  approvalsWaiting: 'nexgile.approvals.waiting',
  approvalsAge: 'nexgile.approvals.oldest_age',
  questionsWaiting: 'nexgile.questions.waiting',
  questionsAge: 'nexgile.questions.oldest_age',
  unknownOpen: 'nexgile.actions.unknown',
  unknownAge: 'nexgile.actions.unknown_oldest_age',
  troubles: 'nexgile.troubles.open',
  scheduleLate: 'nexgile.schedules.late',
  watchAge: 'nexgile.watch.last_look_age',
  unsent: 'nexgile.telemetry.waiting',
  unsentAge: 'nexgile.telemetry.oldest_age',
} as const

/** Labels that only numbers have. */
export const LABELS = { state: 'nexgile.state', code: 'nexgile.code', receiver: 'nexgile.receiver', tokenType: 'gen_ai.token.type' } as const
