/** What each run did, from its events: for a recording, and for the comparison of a replay with it. */
import { MISFIT, stepName, tapeLines, type InnerRun, type RecordedAnswer, type RecordedStep, type TapeLine } from '@nexgile/agent-spec/recording'
import { readFileSync } from 'node:fs'
import type { Place } from './place.ts'
import type { Event, Hear } from './runs.ts'

export interface Trace {
  id: string
  /** The key of its case, as it stands in the lines. */
  name: string
  workflow: string
  /** The runs that its steps started. */
  inner: InnerRun[]
  /** The address of the person who started it, or null: a program, an event or the clock did. */
  startedBy: string | null
  people: RecordedAnswer[]
  steps: RecordedStep[]
  result: string
  output: RecordedStep['output']
  /** In a replay: the first thing for which the recording had no answer. */
  misfit: string | null
}

type Decided = { person: string; answer: 'yes' | 'no'; reason: string | null; wanted?: Record<string, RecordedStep['output']> | null }

/** The Runtime writes it into the folder of its settings. */
export const TAPE = 'tape.jsonl'
export const tapeOf = (place: Place) => tapeLines(readFileSync(place.path(TAPE), 'utf8'))

/** What people gave in a run with their answers, by the name of the field: the last one, because it is the one that was taken. */
export function givenIn(lines: readonly TapeLine[], run: string): Array<Extract<TapeLine, { kind: 'file' }>> {
  return [...new Map(lines.flatMap((line) => (line.kind === 'file' && line.run === run ? [[line.name, line] as const] : []))).values()]
}

/** What the Runtime calls a run that a step of another run started. Nothing: it began before the recording, and stands in none. */
export const innerNameIn = (place: Place, id: string): string => tapeOf(place).flatMap((line) => (line.kind === 'inner' && line.id === id ? [line.name] : []))[0] ?? ''

export class Traces {
  /** By the id of a run, also of one that another run started: then it is the trace of that one. */
  private readonly traces = new Map<string, Trace>()
  /** By the id of a run that another run started. */
  private readonly names = new Map<string, string>()

  constructor(
    /** The address of a person. */
    private readonly emailOf: (person: string) => string,
    /** The name of a run that a step of another one started. */
    private readonly nameOfInner: (run: string) => string,
    /** With a run that nobody else started, when it ends. */
    private readonly onEnd: (trace: Trace) => void,
  ) {}

  traceOf(run: string): Trace | undefined {
    return this.traces.get(run)
  }

  /** The names of those that have not ended. */
  open(): string[] {
    return [...new Set(this.traces.values())].filter(({ result }) => result === '').map(({ name }) => name)
  }

  /** The name of a step in a recording: one of a run that another run started has the name of that run before it. */
  nameOf(run: string, step: string): string {
    return stepName(this.names.get(run) ?? '', step)
  }

  readonly hear: Hear = (run, event, step) => {
    if (event.type === 'run.started') this.begin(run, event)
    const trace = this.traces.get(run.id)
    // what a run does after its end, because a person let a step go again, nobody can play again
    if (!trace || trace.result !== '') return
    const place = step === null ? null : this.nameOf(run.id, step)
    const { message } = (event.problem ?? {}) as { message?: string }
    if (message?.includes(MISFIT)) trace.misfit ??= message.slice(message.indexOf(MISFIT) + MISFIT.length).trim()
    switch (event.type) {
      case 'step.finished':
        trace.steps.push({ step: place!, result: event.result, problem: event.problem?.code ?? null, output: event.output ?? null })
        break
      case 'approval.decided':
        trace.people.push({ step: place!, about: 'approval', decisions: (event.decisions as Decided[]).map(({ person, answer, reason, wanted }) => ({ by: this.emailOf(person), answer, reason, wanted: wanted ?? null })) })
        break
      case 'question.answered':
        trace.people.push({ step: place!, about: 'question', ...(event.result === 'answered' ? { by: this.emailOf(event.person), answer: event.answer } : { by: null, answer: null }) })
        break
      case 'run.finished':
        if (trace.id !== run.id) break
        trace.result = event.result
        trace.output = event.output ?? null
        this.onEnd(trace)
        break
    }
  }

  private begin({ id, name, workflow, parent, at }: Parameters<Hear>[0], { startedBy }: Event): void {
    const outer = parent === null ? undefined : this.traces.get(parent)
    if (outer?.result === '') {
      this.names.set(id, this.nameOfInner(id))
      outer.inner.push({ name: this.names.get(id)!, id, at })
    }
    this.traces.set(id, outer ?? { id, name, workflow, inner: [], startedBy: startedBy.kind === 'person' ? this.emailOf(startedBy.id) : null, people: [], steps: [], result: '', output: null, misfit: null })
  }
}
