/** What each run did, from its events: for a recording, and for the comparison of a replay with it. */
import { MISFIT, type RecordedAnswer, type RecordedStep } from '@nexgile/agent-spec/recording'
import type { Event, Hear } from './runs.ts'

export interface Trace {
  id: string
  /** The key of its case, as it stands in the lines. */
  name: string
  workflow: string
  /** The runs that its steps started. */
  inner: Array<{ workflow: string; id: string }>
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

export class Traces {
  /** By the id of a run, also of one that another run started: then it is the trace of that one. */
  private readonly traces = new Map<string, Trace>()

  constructor(
    /** The address of a person. */
    private readonly emailOf: (person: string) => string,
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

  /** The name of a step in a recording: one of a run that another run started has the workflow before it. */
  nameOf(run: { id: string; workflow: string }, step: string): string {
    return this.traces.get(run.id)?.id === run.id ? step : `${run.workflow}/${step}`
  }

  readonly hear: Hear = (run, event, step) => {
    if (event.type === 'run.started') this.begin(run, event)
    const trace = this.traces.get(run.id)
    // what a run does after its end, because a person let a step go again, nobody can play again
    if (!trace || trace.result !== '') return
    const place = step === null ? null : this.nameOf(run, step)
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

  private begin({ id, name, workflow, parent }: Parameters<Hear>[0], { startedBy }: Event): void {
    const outer = parent === null ? undefined : this.traces.get(parent)
    if (outer?.result === '') outer.inner.push({ workflow, id })
    this.traces.set(id, outer ?? { id, name, workflow, inner: [], startedBy: startedBy.kind === 'person' ? this.emailOf(startedBy.id) : null, people: [], steps: [], result: '', output: null, misfit: null })
  }
}
