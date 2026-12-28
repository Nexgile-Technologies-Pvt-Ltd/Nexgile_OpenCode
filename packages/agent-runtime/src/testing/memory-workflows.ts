import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { agentRequests } from '../agent-step/index.ts'
import type { RemoteBoxes } from '../box/index.ts'
import { CodeDesk } from '../code/index.ts'
import type { ActionGateway, ContentChecks, Json, JsonObject, ModelClient, Stops } from '../contracts/index.ts'
import {
  cancelRun, CannotRun, type EventWaits, eventSignal, type Functions, type HashKeys, type InnerRuns, type InterpreterServices, lookAtEvent, PROGRAM, registerInterpreter, type RunResult, type RunStart,
} from '../interpreter/index.ts'
import { spelled } from '../ledger/key.ts'
import type { Store } from '../store/index.ts'
import { ManualClock, turn } from './manual-clock.ts'
import { MemoryEngine, type RunEnd } from './memory-engine.ts'
import { MemoryGateway } from './memory-gateway.ts'
import { MemoryJournal } from './memory-journal.ts'
import { MemoryQuestions } from './memory-people.ts'
import { MemoryRecord } from './memory-record.ts'
import { MemoryRules } from './memory-rules.ts'
import { MemoryCaseFiles } from './memory-files.ts'
import { MadeUpAgentMemory } from './made-up-agent-memory.ts'
import { MadeUpKeptValues } from './made-up-kept-values.ts'
import { MemorySourceAnswers } from './memory-sources.ts'
import { MemoryBudgets, MemoryRights } from './memory-teams.ts'
import { ScriptedModel } from './scripted-model.ts'

export interface MemoryWorkflowsOptions {
  gateway?: ActionGateway
  models?: ModelClient
  functions?: Functions['call']
  hashKeys?: HashKeys
  /** What runs the scripts of the package. Left out: there is no box here. `isAllowed`: whether an administrator has turned it on; yes when nothing is said. */
  boxes?: Pick<RemoteBoxes, 'run' | 'state'> & { isAllowed?: () => boolean }
  content?: Partial<ContentChecks>
  stops?: Stops
  tries?: InterpreterServices['tries']
  agents?: InterpreterServices['agents']
  /** What people gave with an answer, by the number of the file. */
  files?: MemoryCaseFiles['all']
  /** Files whose rows a step takes, written as CSV. */
  tables?: MemoryCaseFiles['tables']
  /** Before a release is read, for one that cannot be read at the moment. */
  onOpen?: () => void
}

/** Finds nothing and changes nothing. */
export const letsAllThrough: ContentChecks = {
  check: async ({ value }) => ({ verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }),
  reveal: async ({ value }) => ({ value: value as never, revealed: [], unknown: [] }),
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
  readonly kept = new MadeUpKeptValues()
  readonly files: MemoryCaseFiles
  readonly questions = new MemoryQuestions(() => this.engine)
  readonly gateway: ActionGateway
  readonly waits: Array<Parameters<EventWaits['expect']>[0]> = []
  engine: MemoryEngine
  private readonly services: InterpreterServices

  constructor(
    readonly pkg: AgentPackage,
    options: MemoryWorkflowsOptions = {},
  ) {
    this.files = new MemoryCaseFiles(options.files, options.tables)
    this.gateway = options.gateway ?? new MemoryGateway({ clock: this.clock })
    this.engine = new MemoryEngine({ clock: this.clock })
    this.services = {
      releases: {
        open: async (_areaId, digest) => {
          options.onOpen?.()
          if (digest !== DIGEST) throw new CannotRun('There is no such release.')
          return this.pkg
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
      ...(options.hashKeys && { hashKeys: options.hashKeys }),
      rights: this.rights,
      budgets: this.budgets,
      sources: this.sources,
      files: this.files,
      memory: this.memory,
      kept: this.kept,
      record: this.record,
      journal: this.journal,
      runs: this.innerRuns(),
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
    }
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

  private innerRuns(): InnerRuns {
    return {
      start: async ({ parent, key, workflow, input, rests }) => {
        const runId = `${parent.scope.runId}>${key}`
        const start: RunStart = { ...parent, scope: { ...parent.scope, runId }, workflow, input, rests, content: null, startedBy: { kind: 'workflow', id: parent.workflow }, startedAt: this.clock.now().toISOString(), level: parent.level + 1, parentRunId: parent.scope.runId }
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
