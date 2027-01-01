/**
 * `--replay`: starts the runs of a recording again, one after the other. The Runtime gives the answers of the models and of the business
 * systems. Here the people of the recording answer, and each run is compared with what it did then.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import { exampleSettings } from '@nexgile/agent-connectors/settings'
import { filledIn, isOfInput, MISFIT, nameOfFile, ordered, outcomeOf, ownValues, type RecordedAnswer, type RecordedRun, type RecordedStep, type Recording, type TapeLine, withoutNumbers } from '@nexgile/agent-spec/recording'
import type { AgentPackage, Connection } from '@nexgile/agent-spec/schema'
import { CommandError } from '../exit.ts'
import { count } from '../text.ts'
import type { Person } from './people.ts'
import { giveFile } from './input-files.ts'
import type { Place } from './place.ts'
import { startRun, type Event, type Hear, type Waiting } from './runs.ts'
import { modelRoles, topicRoles, type DevFile } from './settings.ts'
import { givenIn, innerNameIn, tapeOf, Traces, type Trace } from './traces.ts'

/** Nothing listens there, and nobody goes there. */
const NOWHERE = 'http://127.0.0.1:9'
const A2A = { kind: 'a2a', settings: { url: `${NOWHERE}/.well-known/agent-card.json`, sign_in: 'none' } }
const PLACEHOLDERS: Record<string, unknown> = {
  a2a: A2A,
  app: { kind: 'app', test: true, secret: { env: 'NEXGILE_DEV_KEY' } },
  git: { kind: 'git', settings: { server: 'github', url: NOWHERE, repositories: ['*'], sign_in: 'none' } },
  http: { kind: 'http', settings: { url: NOWHERE, sign_in: 'none' } },
  mcp: { kind: 'mcp', settings: { url: `${NOWHERE}/mcp`, sign_in: 'none' } },
  servicenow: { kind: 'servicenow', settings: { url: NOWHERE, sign_in: { header: 'x-sn-apikey' } }, secret: { env: 'NEXGILE_DEV_KEY' } },
  sftp: { kind: 'sftp', settings: { host: '127.0.0.1', port: 9, user: 'none', host_key: `SHA256:${'A'.repeat(43)}`, folder: '/', may_write: true }, secret: { env: 'NEXGILE_DEV_KEY' } },
  sql: { kind: 'sql', settings: { system: 'postgresql', host: '127.0.0.1', port: 9, database: 'none', user: 'none', tls: 'off' }, secret: { env: 'NEXGILE_DEV_KEY' } },
  web: { kind: 'web', settings: { sites: ['nothing.invalid'] } },
  worker: { kind: 'worker' },
}

/** Of a ready connection, the settings have to fit the system that the package names. Those of another agent name each skill that may be used. */
function placeholderOf(name: string, { kind, app }: Connection, { reads = {}, actions = {} }: Partial<AgentPackage>): unknown {
  if (kind === 'a2a') {
    const skills = [...Object.values(reads).map((one) => [one, 'reads'] as const), ...Object.values(actions).map((one) => [one, 'changes'] as const)]
      .flatMap(([{ connection, call }, way]) => (connection === name && 'skill' in call ? [[call.skill, way] as const] : []))
    return { ...A2A, settings: { ...A2A.settings, ...(skills.length > 0 && { skills: Object.fromEntries(skills) }) } }
  }
  if (kind !== 'app' || app === undefined || !Object.hasOwn(APPS, app)) return PLACEHOLDERS[kind]
  return { ...(PLACEHOLDERS.app as object), settings: { ...exampleSettings(APPS[app]!), made_up: NOWHERE } }
}

/** What a package needs, without a key and without an address: every answer comes from the recording. */
export function settingsOfReplay({ settings: { time_zone, content, exchange_rates, features: recorded = [] }, runs }: Recording, name: string, pkg: AgentPackage | null): DevFile {
  const connections = Object.entries(pkg?.connections?.connections ?? {}).flatMap(([name, connection]) => (Object.hasOwn(PLACEHOLDERS, connection.kind) ? [[name, placeholderOf(name, connection, pkg!)] as const] : []))
  const has = (kind: string) => connections.some(([, one]) => (one as { kind: string }).kind === kind)
  const features = [...new Set([
    ...recorded,
    ...(has('a2a') ? ['a2a'] : []),
    ...(has('app') || has('git') ? ['connections'] : []),
    ...(Object.values(pkg?.connections?.connections ?? {}).some(({ kind }) => kind === 'knowledge') ? ['knowledge'] : []),
    ...(has('sftp') || runs.some(({ files }) => files?.some(isOfInput)) ? ['files'] : []),
    ...(has('web') ? ['web'] : []),
    ...(Object.values(pkg?.workflows ?? {}).some(({ kept }) => kept !== undefined) ? ['memory'] : []),
  ])].sort()
  const value = {
    timeZone: time_zone,
    ...(content === undefined ? {} : { content }),
    connections: Object.fromEntries(connections),
    ...(features.length > 0 && { features }),
    models: {
      ...(exchange_rates === undefined ? {} : { exchangeRates: exchange_rates }),
      connections: { recorded: { kind: 'openai-compatible', address: `${NOWHERE}/v1`, key: 'none' } },
      roles: Object.fromEntries((pkg ? [...modelRoles(pkg), ...topicRoles(pkg)] : []).map((role) => [role, { connection: 'recorded', model: 'recorded', prices: { input: '0', output: '0' } }])),
    },
  }
  return { name, value, findings: [], state: ordered(value), findingFor: () => null }
}

interface Outcome {
  outcome: 'taken' | 'late' | 'refused'
  problem: { message: string } | null
}
/** `file` is null when it is not taken. */
type Given = Omit<Outcome, 'outcome'> & { file: { id: string } | null }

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
  /** What the people of the recording gave with their answers. */
  files: NonNullable<RecordedRun['files']>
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
      (id) => innerNameIn(options.place, id),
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
    const starting = this.begin(pkg, of).then((id) => {
      this.played.set(id, { files: of.files ?? [], answers: [...of.people], events: [...of.events], isTelling: false, end: ended.resolve })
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
    // the package was changed while this run began
    if (signal.aborted) ended.resolve(null)
    const known = this.traces.traceOf(id)
    if (known && known.result !== '') ended.resolve(known)
    const trace = await ended.promise
    this.played.delete(id)
    if (!trace) return false
    const other = trace.misfit ?? difference(of, outcomeOf(trace, this.startOf(trace), trace.inner, givenIn(tapeOf(this.options.place), trace.id)))
    tell(`${trace.name}: ${other === null ? `as in the recording, ${count(of.steps.length, 'step')}.` : `not as in the recording. ${other}`}`)
    return other === null
  }

  /** The files first: in the input stand the numbers that they get now. */
  private async begin(pkg: AgentPackage, of: RecordedRun): Promise<string> {
    const starter = this.starterOf(of)
    const numbers: Record<string, string> = {}
    for (const { name, file, type, base64 } of (of.files ?? []).filter(isOfInput)) numbers[nameOfFile(name)] = await giveFile(starter, { name: file, type, bytes: new Uint8Array(Buffer.from(base64, 'base64')) })
    return startRun(starter, pkg, of.workflow, filledIn(of.input, numbers))
  }

  /** Whoever started a run may not approve what it does. When the clock or an event did, it is one who said nothing in it. */
  private starterOf({ started_by, people }: RecordedRun): Person {
    const said = new Set(people.flatMap((one) => (one.about === 'approval' ? one.decisions.map(({ by }) => by) : [])))
    const all = this.options.people
    return all.find(({ email }) => email === started_by) ?? all.find(({ email }) => !said.has(email)) ?? all[0]!
  }

  /** The Runtime writes it down before the run begins. */
  private startOf({ id }: Trace): Parameters<typeof ownValues>[0] {
    const [{ case: caseId, at }] = tapeOf(this.options.place).flatMap((line) => (line.kind === 'start' && line.run === id ? [line] : [])) as [Extract<TapeLine, { kind: 'start' }>]
    return { id, caseId, at }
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
    const step = this.traces.nameOf(one.run, one.step)
    const at = run.answers.findIndex((answer) => answer.step === step && answer.about === one.about)
    if (at === -1) {
      root.misfit ??= `At the step ${step}, nobody was asked then.`
      tell(`${one.place}: ${MISFIT} ${root.misfit}`)
      return false
    }
    const [said] = run.answers.splice(at, 1) as [RecordedAnswer]
    const own = ownValues(this.startOf(root), root.inner)
    const personOf = (by: string): Person | null => {
      const person = people.find(({ email }) => email === by) ?? null
      if (!person) tell(`${one.place}: ${by} of the recording is not here, so somebody else has to answer.`)
      return person
    }
    const isTaken = ({ problem }: Pick<Outcome, 'problem'>, taken: boolean): boolean => {
      if (!taken) tell(`${one.place}: the answer of the recording is not taken. ${problem?.message ?? ''}`.trim())
      return taken
    }
    const say = async (by: string, route: string, body: Record<string, unknown>, more = own): Promise<boolean> => {
      const said = await personOf(by)?.call<Outcome>(route, { method: 'POST', params: { id: one.id }, body: filledIn(body, more) })
      return said !== undefined && isTaken(said, said.outcome !== 'refused')
    }
    if (said.about === 'question') {
      if (said.by === null) return true
      // the files first: in the answer stand the numbers that they get now
      const numbers: Record<string, string> = {}
      for (const [field, value] of Object.entries(said.answer ?? {})) {
        const given = run.files.find(({ name }) => value === `\${${nameOfFile(name)}}`)
        if (!given) continue
        const added = await personOf(said.by)?.call<Given>('/api/v1/areas/:area/questions/:id/files', { method: 'POST', params: { id: one.id }, query: { field, name: given.file, type: given.type }, body: new Uint8Array(Buffer.from(given.base64, 'base64')), contentType: 'application/octet-stream' })
        if (!added || !isTaken(added, added.file !== null)) return false
        numbers[nameOfFile(given.name)] = added.file!.id
      }
      return say(said.by, '/api/v1/areas/:area/questions/:id/answer', { answer: said.answer }, { ...own, ...numbers })
    }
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
        const { event, key, value } = filledIn(one, ownValues(this.startOf(trace), trace.inner))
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

const isSame = (one: unknown, other: unknown): boolean => ordered(withoutNumbers(one)) === ordered(withoutNumbers(other))

/** Null: each step came to the same. */
export function difference(then: Pick<RecordedRun, 'steps' | 'result' | 'output'>, now: Pick<RecordedRun, 'steps' | 'result' | 'output'>): string | null {
  const [before, after] = [listOf(then.steps), listOf(now.steps)]
  for (const [name, { result, problem, output }] of before) {
    const other = after.get(name)
    if (!other) return `First at the step ${name}: it was ${result} then, and did not run now.`
    if (other.result !== result) return `First at the step ${name}: it is ${other.result} now, and was ${result} then.`
    if (other.problem !== problem) return `First at the step ${name}: it ${result} for another reason now.`
    if (!isSame(other.output, output)) return `First at the step ${name}: it has another output now.`
  }
  for (const name of after.keys()) if (!before.has(name)) return `The step ${name} ran now, and did not then.`
  if (then.result !== now.result) return `It is ${now.result} now, and was ${then.result} then.`
  return isSame(then.output, now.output) ? null : 'It has another output now.'
}
