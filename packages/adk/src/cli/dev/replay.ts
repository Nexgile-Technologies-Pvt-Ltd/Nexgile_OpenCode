/**
 * `--replay`: starts the runs of a recording again, one after the other. The Runtime gives the answers of the models and of the business
 * systems. Here the people of the recording answer, and each run is compared with what it did then.
 */
import { filledIn, MISFIT, named, ordered, ownValues, tapeLines, type OwnValues, type RecordedAnswer, type RecordedRun, type RecordedStep, type Recording } from '@nexgile/agent-spec/recording'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { readFileSync } from 'node:fs'
import { CommandError } from '../exit.ts'
import { count } from '../text.ts'
import type { Person } from './people.ts'
import type { Place } from './place.ts'
import { TAPE } from './recording.ts'
import { startRun, type Event, type Hear, type Waiting } from './runs.ts'
import { modelRoles, type DevFile } from './settings.ts'
import { Traces, type Trace } from './traces.ts'

/** Nothing listens there, and nobody goes there. */
const NOWHERE = 'http://127.0.0.1:9'
const PLACEHOLDERS: Record<string, unknown> = {
  http: { kind: 'http', settings: { url: NOWHERE, sign_in: 'none' } },
  mcp: { kind: 'mcp', settings: { url: `${NOWHERE}/mcp`, sign_in: 'none' } },
  sql: { kind: 'sql', settings: { system: 'postgresql', host: '127.0.0.1', port: 9, database: 'none', user: 'none', tls: 'off' }, secret: { env: 'NEXGILE_DEV_KEY' } },
  worker: { kind: 'worker' },
}

/** What a package needs, without a key and without an address: every answer comes from the recording. */
export function settingsOfReplay({ settings: { time_zone, content, exchange_rates } }: Recording, name: string, pkg: AgentPackage | null): DevFile {
  const connections = Object.entries(pkg?.connections?.connections ?? {}).flatMap(([connection, { kind }]) => (Object.hasOwn(PLACEHOLDERS, kind) ? [[connection, PLACEHOLDERS[kind]] as const] : []))
  const value = {
    timeZone: time_zone,
    ...(content === undefined ? {} : { content }),
    connections: Object.fromEntries(connections),
    models: {
      ...(exchange_rates === undefined ? {} : { exchangeRates: exchange_rates }),
      connections: { recorded: { kind: 'openai-compatible', address: `${NOWHERE}/v1`, key: 'none' } },
      roles: Object.fromEntries((pkg ? modelRoles(pkg) : []).map((role) => [role, { connection: 'recorded', model: 'recorded', prices: { input: '0', output: '0' } }])),
    },
  }
  return { name, value, findings: [], state: ordered(value), findingFor: () => null }
}

interface Outcome {
  outcome: 'taken' | 'late' | 'refused'
  problem: { message: string } | null
}

export interface ReplayOptions {
  recording: Recording
  place: Place
  people: readonly Person[]
  /** What waits for a person now. */
  waiting: ReadonlyMap<string, Waiting>
  tell(line: string): void
  /** Something waits for the person at the terminal, because the recording has no answer for it. */
  onLeft(): void
}

/** One run that replays one of the recording. */
interface Played {
  /** What the people and the events of the recording have not said yet. */
  answers: RecordedAnswer[]
  events: RecordedRun['events']
  /** A step waits, so its events are told. */
  isTelling: boolean
  end(trace: Trace): void
}

const LOOK_MS = 200

export class Replay {
  /** What the recording has no answer for. */
  readonly left = new Map<string, Waiting>()
  readonly hear: Hear
  private readonly traces: Traces
  private readonly played = new Map<string, Played>()
  private readonly seen = new Set<string>()
  private work: Promise<unknown> = Promise.resolve()
  private turn = new AbortController()

  constructor(private readonly options: ReplayOptions) {
    this.traces = new Traces(
      (id) => options.people.find((person) => person.id === id)?.email ?? id,
      (trace) => this.played.get(trace.id)?.end(trace),
    )
    this.hear = (run, event, step) => {
      this.traces.hear(run, event, step)
      if (event.type === 'step.started' && event.kind === 'wait') void this.bringEvents(run.id)
    }
  }

  /** All runs of the recording, from the first one. A turn that is under way ends: the package is another one now. */
  async play(pkg: AgentPackage): Promise<void> {
    const { recording: { runs }, tell } = this.options
    this.turn.abort()
    const { signal } = (this.turn = new AbortController())
    let others = 0
    for (const run of runs) {
      const isAsThen = await this.playOne(pkg, run, signal)
      if (signal.aborted) return
      if (!isAsThen) others++
    }
    tell(`Replayed ${count(runs.length, 'run')}: ${others === 0 ? 'as in the recording' : `${others === runs.length ? '' : `${others} of them `}not as in the recording`}.`)
  }

  private async playOne(pkg: AgentPackage, of: RecordedRun, signal: AbortSignal): Promise<boolean> {
    const { tell } = this.options
    const ended = Promise.withResolvers<Trace | null>()
    // what this run asks is answered once it is known which one it is
    const starting = startRun(this.starterOf(of), pkg, of.workflow, of.input).then((id) => {
      this.played.set(id, { answers: [...of.people], events: [...of.events], isTelling: false, end: ended.resolve })
      return id
    })
    this.work = Promise.allSettled([this.work, starting])
    let id: string
    try {
      id = await starting
    } catch (err) {
      if (!(err instanceof CommandError)) throw err
      const fields = (err.more.fields as Array<{ field: string; message: string }> | undefined) ?? []
      tell([`${MISFIT} Its run of the workflow ${of.workflow} cannot begin. ${err.message}`, ...fields.map(({ field, message }) => `${field}: ${message}`)].join(' '))
      return false
    }
    signal.addEventListener('abort', () => ended.resolve(null), { once: true })
    const known = this.traces.traceOf(id)
    if (known && known.result !== '') ended.resolve(known)
    const trace = await ended.promise
    this.played.delete(id)
    if (!trace) return false
    const other = trace.misfit ?? difference(of, named({ steps: trace.steps, result: trace.result, output: trace.output }, this.ownOf(trace)))
    tell(`${trace.name}: ${other === null ? `as in the recording, ${count(of.steps.length, 'step')}.` : `not as in the recording. ${other}`}`)
    return other === null
  }

  /** Whoever started a run may not approve what it does. When the clock or an event did, it is one who said nothing in it. */
  private starterOf({ started_by, people }: RecordedRun): Person {
    const said = new Set(people.flatMap((one) => (one.about === 'approval' ? one.decisions.map(({ by }) => by) : [])))
    const all = this.options.people
    return all.find(({ email }) => email === started_by) ?? all.find(({ email }) => !said.has(email)) ?? all[0]!
  }

  private ownOf({ id, inner }: Pick<Trace, 'id' | 'inner'>): OwnValues {
    const start = tapeLines(readFileSync(this.options.place.path(TAPE), 'utf8')).find((line) => line.kind === 'start' && line.run === id)
    return start?.kind === 'start' ? ownValues({ id, caseId: start.case, at: start.at }, inner) : {}
  }

  /** Something else waits for a person now. */
  look(): void {
    this.work = this.work.then(async () => {
      const { waiting, onLeft, tell } = this.options
      for (const id of this.left.keys()) if (!waiting.has(id)) this.left.delete(id)
      for (const one of [...waiting.values()]) {
        if (this.seen.has(one.id)) continue
        this.seen.add(one.id)
        try {
          if (await this.answer(one)) continue
        } catch (err) {
          if (!(err instanceof CommandError)) throw err
          tell(`${one.place}: ${err.message}`)
        }
        this.left.set(one.id, one)
      }
      onLeft()
    })
  }

  /** False: the person at the terminal has to. */
  private async answer(one: Waiting): Promise<boolean> {
    const { people, tell } = this.options
    const root = this.traces.traceOf(one.run)
    const run = root && this.played.get(root.id)
    // somebody started it in the Console
    if (!run || one.step === null) return false
    const step = this.traces.nameOf({ id: one.run, workflow: one.workflow }, one.step)
    const at = run.answers.findIndex((answer) => answer.step === step && answer.about === one.about)
    if (at === -1) {
      root.misfit ??= `At the step ${step}, nobody was asked then.`
      tell(`${one.place}: ${MISFIT} ${root.misfit}`)
      return false
    }
    const [said] = run.answers.splice(at, 1) as [RecordedAnswer]
    const own = this.ownOf(root)
    const say = async (by: string, route: string, body: Record<string, unknown>): Promise<boolean> => {
      const person = people.find(({ email }) => email === by)
      if (!person) {
        tell(`${one.place}: ${by} of the recording is not here, so somebody else has to answer.`)
        return false
      }
      const { outcome, problem } = await person.call<Outcome>(route, { method: 'POST', params: { id: one.id }, body: filledIn(body, own) })
      if (outcome !== 'refused') return true
      tell(`${one.place}: the answer of the recording is not taken. ${problem?.message ?? ''}`.trim())
      return false
    }
    if (said.about === 'question') return said.by === null || say(said.by, '/api/v1/areas/:area/questions/:id/answer', { answer: said.answer })
    for (const { by, answer, reason, wanted } of said.decisions) {
      if (!(await say(by, '/api/v1/areas/:area/approvals/:id/decide', { answer, ...(reason === null ? {} : { reason }), ...(wanted === null ? {} : { wanted }) }))) return false
    }
    return true
  }

  /** Nobody keeps an event for which no step waits, so they are told again and again until each is heard. */
  private async bringEvents(run: string): Promise<void> {
    const [person] = this.options.people
    const trace = this.traces.traceOf(run)
    const played = trace && this.played.get(trace.id)
    if (!played || played.isTelling) return
    played.isTelling = true
    while (this.played.has(trace.id) && played.events.length > 0) {
      for (const one of [...played.events]) {
        const { event, key, value } = filledIn(one, this.ownOf(trace))
        const { heard } = await person!.call<{ heard: number }>('/api/v1/areas/:area/events', { method: 'POST', body: { event, key, value } }).catch((err: unknown) => {
          if (err instanceof CommandError) return { heard: 0 }
          throw err
        })
        if (heard > 0) played.events.splice(played.events.indexOf(one), 1)
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    }
    played.isTelling = false
  }
}

const listOf = (steps: readonly RecordedStep[]): Map<string, RecordedStep> => {
  const seen = new Map<string, number>()
  return new Map(steps.map((step) => {
    const times = (seen.get(step.step) ?? 0) + 1
    seen.set(step.step, times)
    // steps beside each other can end in another order, and a step that was done again is there twice
    return [times === 1 ? step.step : `${step.step} (${times})`, step]
  }))
}

/** Null: each step came to the same. */
export function difference(then: Pick<RecordedRun, 'steps' | 'result' | 'output'>, now: Pick<RecordedRun, 'steps' | 'result' | 'output'>): string | null {
  const [before, after] = [listOf(then.steps), listOf(now.steps)]
  for (const [name, { result, problem, output }] of before) {
    const other = after.get(name)
    if (!other) return `First at the step ${name}: it was ${result} then, and did not run now.`
    if (other.result !== result) return `First at the step ${name}: it is ${other.result} now, and was ${result} then.`
    if (other.problem !== problem) return `First at the step ${name}: it ${result} for another reason now.`
    if (ordered(other.output) !== ordered(output)) return `First at the step ${name}: it has another output now.`
  }
  for (const name of after.keys()) if (!before.has(name)) return `The step ${name} ran now, and did not then.`
  if (then.result !== now.result) return `It is ${now.result} now, and was ${then.result} then.`
  return ordered(then.output) === ordered(now.output) ? null : 'It has another output now.'
}
