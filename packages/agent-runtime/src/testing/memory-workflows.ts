import { withAsked } from '@nexgile/agent-spec/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { agentRequests } from '../agent-step/index.ts'
import { CodeDesk } from '../code/index.ts'
import type { ActionGateway, AskedBoxes, ContentChecks, Json, JsonObject, ModelClient, Stops } from '../contracts/index.ts'
import {
  cancelRun, CannotRun, checkedWorkflow, type EventWaits, eventSignal, type Functions, type HashKeys, type InnerRuns, type InterpreterServices, lookAtEvent, placeOfKey, PROGRAM, registerInterpreter, type RepeatSupport, type RunResult, type RunStart,
  startedBefore, takenOver, trialInside,
} from '../interpreter/index.ts'
import { spelled } from '../ledger/key.ts'
import { chooseOthers } from '../others/index.ts'
import { sameCall } from '../runs/inner-runs.ts'
import { MadeUpPictures } from '../pictures/index.ts'
import type { ProtectKeys } from '../protect/index.ts'
import type { Store } from '../store/index.ts'
import { ManualClock, turn } from './manual-clock.ts'
import type { MemoryBases } from './memory-bases.ts'
import { MemoryEngine, type RunEnd } from './memory-engine.ts'
import { MemoryGateway } from './memory-gateway.ts'
import { MemoryJournal } from './memory-journal.ts'
import { MemoryQuestions } from './memory-people.ts'
import { MemoryPlanTalk } from './memory-plan-talk.ts'
import { MemoryRecord } from './memory-record.ts'
import { MemoryRules } from './memory-rules.ts'
import { MemoryCaseFiles } from './memory-files.ts'
import { MadeUpAgentMemory } from './made-up-agent-memory.ts'
import { MadeUpKeptValues } from './made-up-kept-values.ts'
import { MadeUpProtectKeys } from './made-up-protect-keys.ts'
import { MemorySourceAnswers } from './memory-sources.ts'
import { MemoryBudgets, MemoryRights } from './memory-teams.ts'
import { MemoryWrittenFiles } from './memory-written-files.ts'
import { ScriptedModel } from './scripted-model.ts'

export interface MemoryWorkflowsOptions {
  gateway?: ActionGateway
  models?: ModelClient
  functions?: Functions['call']
  hashKeys?: HashKeys
  /** The keys of steps that encrypt and sign. Left out: each name has the made-up one of the tests. */
  protectKeys?: ProtectKeys
  /** What runs the scripts of the package. Left out: there is no box here. `isAllowed`: whether an administrator has turned it on; yes when nothing is said. */
  boxes?: AskedBoxes & { isAllowed?: () => boolean }
  content?: Partial<ContentChecks>
  stops?: Stops
  tries?: InterpreterServices['tries']
  /** The computers on which agents work. Left out: there are none. */
  computers?: InterpreterServices['computers']
  /** The workbenches on which agents work. Left out: there are none. */
  workbenches?: InterpreterServices['workbenches']
  agents?: InterpreterServices['agents']
  /** Where steps keep documents. Left out: this area has no knowledge bases. */
  bases?: MemoryBases
  /** What people gave with an answer, by the number of the file. */
  files?: MemoryCaseFiles['all']
  /** Files whose rows a step takes, written as CSV. */
  tables?: MemoryCaseFiles['tables']
  /** Who the person of a run is. Left out: nobody is known here. */
  people?: InterpreterServices['people']
  /** What became of the letter that had come before. Left out: nobody says it. */
  sameLetter?: InterpreterServices['sameLetter']
  /** People can say something to an agent that plans its work: `workflows.talk`. Left out: nobody can, and the clock does not go on for it. */
  hearsPeople?: boolean
  /** Before a release is read, for one that cannot be read at the moment. */
  onOpen?: () => void
  /** Releases of other packages, all of them installed here. Of each package, the first one is active and the others were before it. */
  others?: readonly AgentPackage[]
}

/** Finds nothing and changes nothing. */
export const letsAllThrough: ContentChecks = {
  check: async ({ value }) => ({ verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }),
  reveal: async ({ value }) => ({ value: value as never, revealed: [], unknown: [] }),
  knownIn: () => Promise.resolve([]),
}

/**
 * The interpreter with everything around it in memory: it runs the workflows of a package without a database, a model or a business system.
 * `restart()` is a stop of the process: the engine is a new one, and everything else is still there, as a database would be.
 */
export class MemoryWorkflows {
  readonly clock = new ManualClock()
  readonly record = new MemoryRecord(this.clock)
  readonly journal = new MemoryJournal(this.record)
  readonly rules = new MemoryRules(this.clock)
  readonly rights = new MemoryRights()
  readonly budgets = new MemoryBudgets(this.clock)
  readonly sources = new MemorySourceAnswers()
  readonly memory = new MadeUpAgentMemory()
  readonly kept = new MadeUpKeptValues((runId) => this.repeated(runId))
  readonly files: MemoryCaseFiles
  readonly talk = new MemoryPlanTalk(this.record)
  readonly writtenFiles = new MemoryWrittenFiles()
  readonly questions = new MemoryQuestions(() => this.engine)
  readonly bases: MemoryBases | null
  readonly gateway: ActionGateway
  readonly waits: Array<Parameters<EventWaits['expect']>[0]> = []
  engine: MemoryEngine
  /** By their digests. A test may put another one in, or take one away. */
  readonly others: Map<string, AgentPackage>
  private readonly services: InterpreterServices
  /** What a person wrote for the step with which a repeat begins, by the run. */
  private readonly asked = new Map<string, JsonObject>()

  constructor(
    readonly pkg: AgentPackage,
    options: MemoryWorkflowsOptions = {},
  ) {
    this.files = new MemoryCaseFiles(options.files, options.tables)
    this.others = new Map((options.others ?? []).map((one) => [digestOfOther(one), withAsked(one)]))
    this.gateway = options.gateway ?? new MemoryGateway({ clock: this.clock })
    this.engine = new MemoryEngine({ clock: this.clock })
    this.services = {
      releases: {
        open: async (_areaId, digest) => {
          options.onOpen?.()
          const found = digest === DIGEST ? this.pkg : this.others.get(digest)
          if (!found) throw new CannotRun('There is no such release.')
          return found
        },
      },
      others: {
        choose: ({ workflow }) => {
          const all = [...this.others].map(([digest, { manifest: { name, version } }]) => ({ package: name, id: `release-${name}-${version}`, digest, version }))
          return chooseOthers({ pkg: this.pkg, kind: 'workflow', id: workflow }, {
            releasesOf: async (names) => all.filter((one) => names.includes(one.package)).map((one, index, its) => ({ ...one, isActive: its.findIndex((other) => other.package === one.package) === index })),
            open: async (digest) => this.others.get(digest) ?? null,
          })
        },
      },
      agents: options.agents ?? agentRequests({ dollarsFor: () => '1.10' }),
      models: options.models ?? new ScriptedModel([]),
      gateway: this.gateway,
      rules: this.rules,
      functions: { call: options.functions ?? (async () => ({ kind: 'failed', code: 'no_worker', message: 'No function was made up.', again: false })) },
      questions: this.questions,
      approvals: { withdraw: (areaId, runId) => this.questions.withdraw(areaId, runId) },
      content: { ...letsAllThrough, ...options.content },
      stops: options.stops ?? { covering: async () => null },
      ...(options.tries && { tries: options.tries }),
      ...(options.sameLetter && { sameLetter: options.sameLetter }),
      ...(options.hashKeys && { hashKeys: options.hashKeys }),
      protectKeys: options.protectKeys ?? new MadeUpProtectKeys(pkg),
      rights: this.rights,
      budgets: this.budgets,
      sources: this.sources,
      files: this.files,
      writtenFiles: this.writtenFiles,
      pictureModels: new MadeUpPictures(),
      memory: this.memory,
      kept: this.kept,
      record: this.record,
      journal: this.journal,
      runs: this.innerRuns(),
      repeats: this.repeats(),
      events: {
        expect: async wait => {
          if (!this.waits.some(one => one.scope.runId === wait.scope.runId && one.step === wait.step)) this.waits.push(wait)
        },
        forget: async ({ scope, step }) => {
          const at = this.waits.findIndex(one => one.scope.runId === scope.runId && one.step === step)
          if (at >= 0) this.waits.splice(at, 1)
        },
      },
      engine: { signal: input => this.engine.signal(input) },
      clock: this.clock,
      ...(options.hearsPeople && { plans: this.talk }),
      ...(options.computers && { computers: options.computers }),
      ...(options.workbenches && { workbenches: options.workbenches }),
      ...(options.people && { people: options.people }),
      ...(options.bases && { bases: options.bases }),
    }
    this.bases = options.bases ?? null
    if (this.bases) this.bases.engine = () => this.engine
    const { boxes } = options
    if (boxes) {
      const { clock, record, content, stops } = this.services
      const store = { inArea: async () => ({ isOn: boxes.isAllowed?.() ?? true }) } as unknown as Store
      this.services.code = new CodeDesk({ store, clock, record, content, stops, boxes, isHere: () => true })
    }
    registerInterpreter(this.engine, this.services)
  }

  startOf(workflow: string, input: JsonObject = {}, more: Partial<RunStart> = {}): RunStart {
    return {
      scope: { areaId: 'finance', runId: `run-${workflow}`, caseId: 'case-1', releaseDigest: DIGEST }, workflow, startedBy: { kind: 'person', id: 'mia' }, forPerson: null, input, content: null,
      startedAt: this.clock.now().toISOString(), level: 1, parentRunId: null, ...more,
    }
  }

  async start(workflow: string, input: JsonObject = {}, more: Partial<RunStart> = {}): Promise<string> {
    const start = this.startOf(workflow, input, more)
    await this.engine.start({ runId: start.scope.runId, program: PROGRAM, input: start as unknown as Json })
    return start.scope.runId
  }

  /** Runs a workflow to its end, and gives how the engine and the record saw it. */
  async run(workflow: string, input: JsonObject = {}, react?: (workflows: this) => Promise<boolean>): Promise<RunResult & { engine: RunEnd }> {
    return this.play(await this.start(workflow, input), react)
  }

  /** Repeats a run that is over, from this step on, as `Repeats` does it. `input`: what the step gets in place of what it got. */
  async repeat(before: string, from: readonly string[], { runId = `${before}~`, input, workflow, ...more }: { runId?: string; input?: JsonObject } & Partial<RunStart> = {}): Promise<string> {
    const { start } = this.journal.runs.get(before)!
    if (input) this.asked.set(runId, input)
    await this.start(workflow ?? start.workflow, start.input, {
      ...start, scope: { ...start.scope, runId }, startedAt: start.startedAt, begunAt: this.clock.now().toISOString(), repeats: { runId: before, origin: start.repeats?.origin ?? before, askedIn: runId, from }, ...more,
    })
    return runId
  }

  /** This run, those that it repeats, and then the others that repeat one of them, the newest first: what `listSameWork` of the store gives. */
  private repeated(runId: string): string[] {
    const { runs } = this.journal
    const chain = [runId]
    for (let before = runs.get(runId)?.start.repeats?.runId; before !== undefined; before = runs.get(before)?.start.repeats?.runId) chain.push(before)
    const origin = runs.get(runId)?.start.repeats?.origin ?? runId
    return [...chain, ...[...runs].flatMap(([id, { start }]) => (start.repeats?.origin === origin && !chain.includes(id) ? [id] : [])).toReversed()]
  }

  resultOf(runId: string): RunResult {
    const result = this.journal.runs.get(runId)?.result
    if (!result) throw new Error(`The run ${runId} is open`)
    return structuredClone(result)
  }

  cancel(runId: string, reason = 'A person canceled it.'): Promise<boolean> {
    const parentRunId = this.journal.runs.get(runId)?.start.parentRunId ?? null
    return cancelRun({ ...this.services, engine: this.engine }, { areaId: 'finance', runId, parentRunId, reason })
  }

  /** An event arrives from outside. Gives how many steps waited for it. */
  async tell(event: string, key: string, value: Json, eventId = `${event}-${key}`): Promise<number> {
    const waiting = this.waits.filter(one => one.event === event && spelled(one.key) === spelled(key))
    for (const { scope, step, takes } of waiting) await this.engine.signal({ runId: scope.runId, name: eventSignal(step), signalId: `${eventId}:${step}`, value: await lookAtEvent(this.services.content, scope, takes, value) })
    return waiting.length
  }

  /** The process ended, and another one goes on with what was kept. */
  restart(): MemoryEngine {
    this.engine = this.engine.restart()
    return this.engine
  }

  /**
   * Lets a run go to its end, over every stop of the engine. Whenever nothing is at work, `react` may do what a person or another system
   * does, and says whether it did something; otherwise the clock goes to the next time that something waits for.
   */
  async play(runId: string, react: (workflows: this) => Promise<boolean> = async () => false): Promise<RunResult & { engine: RunEnd }> {
    let end: RunEnd | null = null
    void this.engine.over(runId).then(one => (end = one))
    for (let rounds = 0; end === null; rounds++) {
      if (rounds > 100_000) throw new Error(`The run ${runId} does not come to its end`)
      const { engine } = this
      let isStopped = false
      void engine.stopped.then(() => (isStopped = true))
      await engine.quiet()
      if (isStopped) this.restart()
      else if (end === null && !(await react(this))) {
        const next = this.clock.next
        if (next === null) throw new Error(`The run ${runId} waits for something that nobody brings`)
        await this.clock.advance(Math.max(0, next.getTime() - this.clock.now().getTime()))
      }
    }
    // A cancel ends the run in the engine first, and writes the end after that
    for (let turns = 0; turns < 1_000 && !this.journal.runs.get(runId)?.result; turns++) await turn()
    return { ...this.resultOf(runId), engine: end }
  }

  private repeats(): RepeatSupport {
    return {
      takenBy: async ({ workflow, repeats }) => {
        const { runId, from, askedIn } = repeats!
        const rows = [...this.journal.steps.values()].filter((row) => row.runId === runId).map(({ id, retries, ...row }) => ({ ...row, step: id, attempt: retries + 1 }))
        const rests = new Map<string, string[]>()
        for (const event of this.record.of(runId)) {
          if (event.type === 'step.finished') rests.set(event.step, event.observationIds)
          if (event.type === 'steps.taken') for (const { step, observationIds } of event.steps) rests.set(step, observationIds)
        }
        const { steps } = takenOver(checkedWorkflow(this.pkg, workflow), placeOfKey(from![0]!)!, rows)
        return {
          steps: [...steps].map(([key, { step, kind, state, output, key: old }]) => ({ key, id: step, kind, result: state as 'done', output, problem: state === 'failed' ? { code: 'failed_before', message: 'It has failed.' } : null, observationIds: rests.get(old) ?? [] })),
          input: this.asked.get(askedIn) ?? null,
        }
      },
      keptBefore: async ({ repeats }) => {
        const [found] = this.record.of(repeats!.runId, 'kept.found')
        return found ? { names: found.names, found: found.found, values: found.values } : null
      },
    }
  }

  private innerRuns(): InnerRuns {
    return {
      start: async ({ parent: { repeats, begunAt: _, ...parent }, key, workflow, input, rests, other, askedBy = [], content = null }) => {
        const runId = `${parent.scope.runId}>${key}`
        const startsOf = (id: string) => [...this.journal.steps.values()].filter((row) => row.runId === id && row.kind === 'workflow' && row.state !== 'skipped').map((row) => row.key)
        const there = repeats && startedBefore(repeats, key, this.repeated(parent.scope.runId).slice(1).map((id) => ({ runId: id, keys: startsOf(id) })))
        // the same call of an agent, in an earlier attempt of its step or in a run that this one repeats
        const asked = askedBy.length === 0 ? undefined : (repeats ? this.repeated(parent.scope.runId) : [parent.scope.runId]).flatMap((id) => [...this.journal.runs.keys()].filter((one) => one !== runId && sameCall(one) === sameCall(`${id}>${key}`)).toReversed())[0]
        const before = this.journal.runs.get(asked ?? `${there?.runId}>${there?.key}`)
        const { trial, ...above } = parent
        const start: RunStart = { ...above, ...(trial && { trial: trialInside(trial, key) }), scope: { ...parent.scope, runId, ...(other && { releaseDigest: other.digest }) }, workflow, input, rests, content, startedBy: { kind: 'workflow', id: parent.workflow, ...(other && { package: other.calledBy }), ...(askedBy[0] !== undefined && { agent: askedBy[0] }) }, startedAt: before?.start.startedAt ?? this.clock.now().toISOString(), level: parent.level + 1, parentRunId: parent.scope.runId, ...(before && { begunAt: this.clock.now().toISOString(), repeats: { runId: before.start.scope.runId, origin: before.start.repeats?.origin ?? before.start.scope.runId, askedIn: repeats?.askedIn ?? parent.scope.runId, ...(there?.from && { from: there.from }) } }) }
        await this.engine.start({ runId, program: PROGRAM, input: start as unknown as Json })
        return runId
      },
      resultOf: async (_areaId, runId) => {
        const run = this.journal.runs.get(runId)
        return run?.result ? { ...run.result, observationIds: run.observationIds } : null
      },
      cancelAll: async (_areaId, parentRunId, reason) => {
        for (const [runId, run] of this.journal.runs) if (run.start.parentRunId === parentRunId && !run.result) await this.cancel(runId, reason)
      },
    }
  }
}

const DIGEST = 'sha256-made-up'
export const digestOfOther = ({ manifest: { name, version } }: AgentPackage): string => `sha256-made-up-${name}-${version}`
