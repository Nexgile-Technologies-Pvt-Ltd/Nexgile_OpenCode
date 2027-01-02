/**
 * Connects the interpreter of workflows with the other parts of the program. It has to happen before the engine opens, because that lets
 * open runs go on at once.
 */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { ConnectionChoices } from '@nexgile/agent-runtime/connection-choices'
import { type AgentMemoryOptions, StoredAgentMemory } from '@nexgile/agent-runtime/agent-memory'
import { type KeptValues, StoredKeptValues } from '@nexgile/agent-runtime/kept-values'
import type { HarmDesk } from '@nexgile/agent-runtime/content-checks'
import { agentRequests, type CallRoom, type TopicsByMeaning } from '@nexgile/agent-runtime/agent-step'
import { LettersBefore } from '@nexgile/agent-runtime/came-again'
import type { Calculations } from '@nexgile/agent-runtime/calculations'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import type { ActionGateway, Approvals, Clock, ContentChecks, DurableEngine, ModelClient, Observations, Questions, Stops } from '@nexgile/agent-runtime/contracts'
import { type LiveTalks, StoredChatTurns } from '@nexgile/agent-runtime/conversations'
import { StoredDeeds } from '@nexgile/agent-runtime/deeds'
import type { OpensOldFiles, Printer } from '@nexgile/agent-runtime/documents'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import { peopleOfRuns, type RulesInUseParts, StoredRulesInUse, ValuesOfPapers } from '@nexgile/agent-runtime/gateway'
import type { BaseDesk } from '@nexgile/agent-runtime/knowledge-bases'
import type { StoredComputers } from '@nexgile/agent-runtime/computers'
import type { StoredWorkbenches } from '@nexgile/agent-runtime/workbenches'
import { cancelRun, registerInterpreter, type CancelRequest, type Functions, type HashKeys, type InnerRuns, type InterpreterServices, type Releases } from '@nexgile/agent-runtime/interpreter'
import { dollarsFor, type ModelSettings } from '@nexgile/agent-runtime/models'
import { type CasePicturesOptions, type PicturesOfCases, type StoredCaseFiles, StoredCasePictures } from '@nexgile/agent-runtime/people'
import type { StoredOthers } from '@nexgile/agent-runtime/others'
import { StoredPlanTalk } from '@nexgile/agent-runtime/plans'
import type { PageShower } from '@nexgile/agent-runtime/recognition'
import type { RuntimeKeys, StoredRunRecord } from '@nexgile/agent-runtime/record'
import { StoredRepeatSupport, type RepeatSupportOptions } from '@nexgile/agent-runtime/repeats'
import { StoredSourceAnswers } from '@nexgile/agent-runtime/knowledge'
import { StoredCallsAtWork, StoredEventWaits, type InnerRunsOptions, StoredInnerRuns, StoredJournal } from '@nexgile/agent-runtime/runs'
import type { Store } from '@nexgile/agent-runtime/store'
import type { PictureModels } from '@nexgile/agent-runtime/pictures'
import { StoredTrySupport } from '@nexgile/agent-runtime/tries'
import { StoredBudgets, StoredRights } from '@nexgile/agent-runtime/teams'
import { WorkerFunctions, type WorkerFunctionsDeps } from '@nexgile/agent-runtime/workers'
import { type ProtectedFilesOptions, type ProtectKeys, StoredProtectedFiles } from '@nexgile/agent-runtime/protect'
import { StoredWrittenFiles, type WrittenFilesOptions } from '@nexgile/agent-runtime/written-files'
import { errorWords, type Log } from './log.ts'

export interface InterpreterBase {
  settings: { models: ModelSettings; encryptionKeys: RuntimeKeys; development: object | null }
  store: Store
  record: StoredRunRecord
  engine: PostgresEngine
  gateway: ActionGateway
  approvals: Approvals
  questions: Questions
  content: ContentChecks
  harm: HarmDesk
  models: ModelClient
  pictureModels: PictureModels
  stops: Stops
  releases: Releases & RulesInUseParts['releases'] & RepeatSupportOptions['releases']
  /** Chooses the releases of other packages when a run begins. */
  others: StoredOthers
  /** What the budgets of a package say when another one calls it. */
  budgetDesk: NonNullable<InnerRunsOptions['budgets']> & CallRoom
  /** For the functions of the customer, and for the rules that decide. */
  facts: WorkerFunctionsDeps['facts'] & RulesInUseParts['facts'] & Parameters<typeof peopleOfRuns>[0]
  workers: WorkerFunctionsDeps['exchange']
  /** Keeps the files that a function has made. */
  cameAlong: NonNullable<InterpreterServices['cameAlong']>
  /** Runs the scripts of a package, where an area has allowed it. */
  code: CodeDesk
  /** The folders of agents that calculate with code, and what is kept of their programs. */
  calculations: Calculations
  /** What was read before, for the numbers of a chart beside a chat. */
  observations: Pick<Observations, 'answers'>
  /** The computers on which agents work with a browser. */
  computers: StoredComputers
  /** The workbenches on which they work with a shell. */
  workbenches: StoredWorkbenches
  hashKeys: HashKeys
  /** Which connections of the area stand behind one name of a package. */
  choices(areaId: string): ConnectionChoices
  protectKeys: ProtectKeys
  /** The windows in which people read an answer while it is written, and stop it. */
  live: Pick<LiveTalks, 'onStop'>
  /** Who reads the text of scans and photos and shows them to models that can see, and who looks into every file before anybody has it. */
  files: PicturesOfCases & Pick<CasePicturesOptions, 'pages' | 'papers' | 'shower' | 'shownToModels'> & Required<Pick<WrittenFilesOptions, 'isOn' | 'lookOf'>> & WrittenFilesOptions['files'] & ProtectedFilesOptions['files'] & { office: OpensOldFiles | null; printer: Printer; shower: Pick<PageShower, 'count'> }
  /** What agents read. The gateway answers questions about the tables in the same files, so a file is read once for both. */
  caseFiles: StoredCaseFiles
  telephones: InterpreterServices['telephones']
  /** The same files with their bytes, for a knowledge base. */
  filesToSend: NonNullable<InterpreterServices['filesToSend']>
  /** Knows what somebody asks about their own data in what an agent works on. */
  ownData: NonNullable<InterpreterServices['ownData']>
  /** Knows what was promised in a case, and notes what an answer promises. */
  promises: NonNullable<InterpreterServices['promises']> & NonNullable<ConstructorParameters<typeof StoredChatTurns>[0]['promises']>
  /** And what says that somebody was hurt, or can be. */
  dangers: NonNullable<InterpreterServices['dangers']>
  /** Looks for all of that in the letters that came as files. */
  letters: NonNullable<InterpreterServices['letters']>
  /** Knows whether an answer confirms a promise of which only somebody else speaks. */
  confirmed: NonNullable<InterpreterServices['confirmed']>
  /** Knows whether an answer gives something away that nothing of the company allows. */
  grants: NonNullable<InterpreterServices['grants']>
  /** Knows whether an answer says that something is so of which only somebody outside says that. */
  theirWord: NonNullable<InterpreterServices['theirWord']>
  /** Knows whether an answer says that something stands otherwise than the records say it. */
  howItStands: NonNullable<InterpreterServices['howItStands']>
  notAttached: NonNullable<InterpreterServices['notAttached']>
  writtenHere: NonNullable<InterpreterServices['writtenHere']>
  passedOn: NonNullable<InterpreterServices['passedOn']>
  /** What steps put into knowledge bases. */
  bases: NonNullable<InterpreterServices['bases']>
  /** Finds what agents remember by its meaning, and hears of new entries. */
  search: { memory: NonNullable<AgentMemoryOptions['search']>; topics: TopicsByMeaning }
  memoryServices: NonNullable<AgentMemoryOptions['services']>
  memoryWritten(areaId: string): void
  /** What the rules say about classes such as PROTECTED (GRD-3). */
  classes: Pick<ClassDesk, 'closedRuns' | 'isOn' | 'raiseIn' | 'stateIn'>
  memoryRules: NonNullable<AgentMemoryOptions['rulesOf']>
  clock: Clock
  log: Log
  /** What stands around the calls of functions, the runs that a step starts and what is kept between runs, such as a recording. */
  around?: { functions(functions: Functions): Functions; runs?(runs: InnerRuns): InnerRuns; kept?(kept: KeptValues): KeptValues; bases?(bases: BaseDesk, engine: Pick<DurableEngine, 'signal'>): BaseDesk; topics?(topics: TopicsByMeaning): TopicsByMeaning }
}

/** What the rest of the program needs from the runs of workflows. */
export interface Workflows {
  /** Brings an event from outside to the steps that wait for it. */
  readonly events: StoredEventWaits
  /** Ends an open run with everything that belongs to it. False: it was over before. */
  cancel(request: CancelRequest): Promise<boolean>
}

export function connectInterpreter(base: InterpreterBase): Workflows {
  const { store, record, engine, approvals, releases, clock } = base
  const journal = new StoredJournal({
    store, record, clock, hasClasses: (areaId) => base.classes.isOn(areaId),
    onCallsTold: (areaId, runId, callKeys) => void Promise.all(callKeys.map((callKey) => base.budgetDesk.endCall({ areaId, runId, callKey }))).catch((error: unknown) => base.log.warn('budgets.call_not_ended', errorWords(error))),
  })
  const events = new StoredEventWaits({ store, engine, clock, content: base.content, keys: base.settings.encryptionKeys })
  const runs = new StoredInnerRuns({ store, choices: base.choices, clock, journal, releases, engine, approvals, budgets: base.budgetDesk, others: base.others, classes: base.classes })
  const functions = new WorkerFunctions({ exchange: base.workers, facts: base.facts, stops: base.stops, isTest: base.settings.development !== null })
  const { pages, papers, shower, shownToModels } = base.files
  const kept = new StoredKeptValues({ store, clock, classes: base.classes, content: base.content, keys: base.settings.encryptionKeys })
  const cancel: Workflows['cancel'] = (request) => cancelRun({ engine, journal, approvals, runs, computers: base.computers, workbenches: base.workbenches }, request)
  const services: InterpreterServices = {
    ...base,
    functions: base.around?.functions(functions) ?? functions,
    agents: agentRequests({ dollarsFor: dollarsFor(base.settings.models) }),
    rules: new StoredRulesInUse({ facts: base.facts, releases, clock }),
    rights: new StoredRights({ store, clock }),
    budgets: new StoredBudgets({ store, clock }),
    room: base.budgetDesk,
    callsAtWork: new StoredCallsAtWork({ store, clock }),
    sources: new StoredSourceAnswers({ store, clock }),
    files: base.caseFiles,
    ...(base.telephones && { telephones: base.telephones }),
    papers: new ValuesOfPapers({ files: base.caseFiles, observations: base.observations, store }),
    protectedFiles: new StoredProtectedFiles({ store, keys: base.settings.encryptionKeys, clock, files: base.files, isOn: (area) => base.files.isOn(area) }),
    writtenFiles: new StoredWrittenFiles({ store, keys: base.settings.encryptionKeys, clock, files: base.files, given: base.filesToSend, isOn: (area) => base.files.isOn(area), printer: base.files.printer, countPages: (pdf, signal) => base.files.shower.count(pdf, 'pdf', signal), office: base.files.office, lookOf: base.files.lookOf, isTest: base.settings.development !== null }),
    pictures: new StoredCasePictures({ store, keys: base.settings.encryptionKeys, clock, content: base.content, pages, papers, shower, shownToModels, linked: base.files.linked }),
    memory: new StoredAgentMemory({ store, clock, classes: base.classes, content: base.content, keys: base.settings.encryptionKeys, search: base.search.memory, services: base.memoryServices, onWritten: base.memoryWritten, rulesOf: base.memoryRules }),
    topicsByMeaning: base.around?.topics?.(base.search.topics) ?? base.search.topics,
    kept: base.around?.kept?.(kept) ?? kept,
    bases: base.around?.bases?.(base.bases, base.engine) ?? base.bases,
    deeds: new StoredDeeds({ store }),
    sameLetter: new LettersBefore({ store }),
    chats: new StoredChatTurns({ store, keys: base.settings.encryptionKeys, clock, live: base.live, promises: base.promises, cancel, observations: base.observations }),
    plans: new StoredPlanTalk({ store, record, keys: base.settings.encryptionKeys, clock }),
    people: peopleOfRuns(base.facts),
    journal, events, runs: base.around?.runs?.(runs) ?? runs,
    tries: new StoredTrySupport({ store, keys: base.settings.encryptionKeys, clock, releases, content: base.content }),
    repeats: new StoredRepeatSupport({ store, record, releases }),
    onProblem: (what, error) => base.log.warn(what, errorWords(error)),
  }
  registerInterpreter(engine, services)
  return { events, cancel }
}
