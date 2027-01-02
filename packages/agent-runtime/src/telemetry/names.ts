/**
 * The names under which the Runtime sends something. Those for AI are not final in the standard: they stand here and nowhere else, with
 * the version that they come from, so that a new version is a change of this file. `docs/agents/telemetry.md` lists them.
 */

/** The version of the names below, which each span and number carries with it. Raise it when a name or its meaning changes. */
export const NAMES_VERSION = '1.2.0'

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
  /** A part of the output tokens. It is missing when the vendor does not tell it. */
  thinkingTokens: 'gen_ai.usage.reasoning.output_tokens',
  /** In seconds, from the request to the first piece of any kind: a thought and a call of a tool are pieces too. */
  firstPiece: 'gen_ai.response.time_to_first_chunk',
  finishReasons: 'gen_ai.response.finish_reasons',
  agent: 'gen_ai.agent.name',
  tool: 'gen_ai.tool.name',
  toolInput: 'gen_ai.tool.call.arguments',
  toolOutput: 'gen_ai.tool.call.result',
} as const

/** Values of `AI.operation`. */
export const AI_OPERATIONS = { model: 'chat', tool: 'execute_tool', helper: 'invoke_agent' } as const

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
  /** Of a program in a sealed box. The three times are seconds: for a free box, until its first line, and of the program itself. */
  codeLanguage: 'nexgile.code.language',
  codeWaited: 'nexgile.code.waited',
  codeStarted: 'nexgile.code.started',
  codeTook: 'nexgile.code.took',
  /** Of a question to a database: how many seconds it took there, how much it would read as the database said before, and how much it has read. */
  databaseTook: 'nexgile.database.took',
  databaseStated: 'nexgile.database.stated_bytes',
  databaseRead: 'nexgile.database.read_bytes',
  /** Of a question over several sources: so many of them were asked, and the seconds in the closed process that put their rows together. */
  acrossSources: 'nexgile.across.sources',
  acrossTogether: 'nexgile.across.together',
  /** The agent that asked, for what an agent does as its helper. */
  calledBy: 'nexgile.agent.called_by',
  /** Of the time of a tool, how many seconds it waited for a person. */
  waited: 'nexgile.waited',
  role: 'nexgile.role',
  /** The models of the list that did not answer before this one, each with its connection and the reason: `house/model-a:away`. */
  passedOver: 'nexgile.model.passed_over',
  level: 'nexgile.model.level',
  /** Of a call of a model: how many seconds until a person could read its first word, how many words it wrote in a second from there on, and which try it was that answered. */
  firstWord: 'nexgile.model.first_word',
  wordsInSecond: 'nexgile.model.words_per_second',
  tries: 'nexgile.model.tries',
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
  codeCalls: 'nexgile.code.calls',
  /** Of the program itself. */
  codeDuration: 'nexgile.code.duration',
  /** From the call to the first line of the program. */
  codeStart: 'nexgile.code.start.duration',
  /** Questions over several sources, those that got no answer too. */
  acrossQuestions: 'nexgile.across.questions',
  /** Of those that got an answer, from the question to it. */
  acrossDuration: 'nexgile.across.duration',
  /** Those without an answer, by their reason. */
  acrossRefusals: 'nexgile.across.refusals',
  approvals: 'nexgile.approvals.ended',
  approvalDuration: 'nexgile.approval.duration',
  modelCalls: 'nexgile.model.calls',
  modelDuration: 'nexgile.model.duration',
  /** From the request to the first word that a person could read. */
  modelFirstWord: 'nexgile.model.first_word.duration',
  /** The one that the standard has for it: until the first piece of any kind. */
  modelFirstPiece: 'gen_ai.client.operation.time_to_first_chunk',
  modelTokens: 'nexgile.model.tokens',
  /** A part of the output tokens, for the vendors that tell it. */
  modelThinking: 'nexgile.model.thinking_tokens',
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

const [ofWork, ofTool, ofModel, ofCode] = [
  [OUR.package, OUR.workflow],
  [OUR.package, AI.tool, OUR.toolKind],
  [OUR.package, AI.provider, AI.requestModel],
  [OUR.package, OUR.codeLanguage],
]

/** Which attributes a number may have. Charts and alerts of `infra/observability` are checked against this. */
export const ATTRIBUTES_OF: Readonly<Record<(typeof NUMBERS)[keyof typeof NUMBERS], readonly string[]>> = {
  [NUMBERS.runsFinished]: [OUR.area, ...ofWork, OUR.result],
  [NUMBERS.runDuration]: [OUR.area, ...ofWork],
  [NUMBERS.stepsFinished]: [OUR.area, ...ofWork, OUR.stepKind, OUR.result],
  [NUMBERS.toolCalls]: [OUR.area, ...ofTool, OUR.result],
  [NUMBERS.toolDuration]: [OUR.area, ...ofTool],
  [NUMBERS.refusals]: [OUR.area, ...ofTool, LABELS.code],
  [NUMBERS.codeCalls]: [OUR.area, ...ofCode, OUR.result, ERROR_TYPE],
  [NUMBERS.codeDuration]: [OUR.area, ...ofCode],
  [NUMBERS.codeStart]: [OUR.area, ...ofCode],
  [NUMBERS.acrossQuestions]: [OUR.area, OUR.package, OUR.result],
  [NUMBERS.acrossDuration]: [OUR.area, OUR.package],
  [NUMBERS.acrossRefusals]: [OUR.area, OUR.package, LABELS.code],
  [NUMBERS.approvals]: [OUR.area, OUR.package, OUR.result],
  [NUMBERS.approvalDuration]: [OUR.area, OUR.package],
  [NUMBERS.modelCalls]: [OUR.area, ...ofModel, ERROR_TYPE],
  [NUMBERS.modelDuration]: [OUR.area, ...ofModel],
  [NUMBERS.modelFirstWord]: [OUR.area, ...ofModel],
  [NUMBERS.modelFirstPiece]: [OUR.area, ...ofModel, AI.operation],
  [NUMBERS.modelTokens]: [OUR.area, ...ofModel, LABELS.tokenType],
  [NUMBERS.modelThinking]: [OUR.area, ...ofModel],
  [NUMBERS.modelCost]: [OUR.area, ...ofModel, OUR.workflow],
  [NUMBERS.runsOpen]: [OUR.area, LABELS.state],
  [NUMBERS.approvalsWaiting]: [OUR.area],
  [NUMBERS.approvalsAge]: [OUR.area],
  [NUMBERS.questionsWaiting]: [OUR.area],
  [NUMBERS.questionsAge]: [OUR.area],
  [NUMBERS.unknownOpen]: [OUR.area],
  [NUMBERS.unknownAge]: [OUR.area],
  [NUMBERS.troubles]: [OUR.area, LABELS.code],
  [NUMBERS.scheduleLate]: [OUR.area],
  [NUMBERS.watchAge]: [OUR.area],
  [NUMBERS.unsent]: [LABELS.receiver],
  [NUMBERS.unsentAge]: [LABELS.receiver],
}

const COUNTED: ReadonlySet<string> = new Set([NUMBERS.runsFinished, NUMBERS.stepsFinished, NUMBERS.toolCalls, NUMBERS.refusals, NUMBERS.codeCalls, NUMBERS.acrossQuestions, NUMBERS.acrossRefusals, NUMBERS.approvals, NUMBERS.modelCalls, NUMBERS.modelTokens, NUMBERS.modelThinking, NUMBERS.modelCost])

/** The name that Prometheus gives a number or an attribute that comes to it over OpenTelemetry. A duration has `_bucket`, `_count` and `_sum` behind it. */
export const inPrometheus = (name: string): string => `${name.replaceAll('.', '_')}${isInSeconds(name) ? '_seconds' : ''}${COUNTED.has(name) ? '_total' : ''}`

export const isInSeconds = (name: string): boolean => name === NUMBERS.modelFirstPiece || /(?:_age|\.late|\.duration)$/.test(name)
