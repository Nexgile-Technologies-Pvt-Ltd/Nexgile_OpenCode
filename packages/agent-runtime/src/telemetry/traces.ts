/** The traces of the cases to the customer's own collector (CNS-5): the events of the record become spans, and go out when they end. */
import type { Json } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addSpanCounts, getTraceContent, listRunEventsBefore, readSpanCounts, type AreaTx, type RunEventRow, type RunOfEvent, type Store, type UnsentEvent } from '../store/index.ts'
import type { Receiver } from './follow.ts'
import { OUR } from './names.ts'
import { inParts, postOtlp, spansBody, type Service, type Span } from './otlp.ts'
import type { Post, Target } from './post.ts'
import { idsOf, spanOf, type Past, type SpanOptions } from './spans.ts'

export interface TracesOptions {
  store: Store
  target: Target
  service: Service
  /** Opens the personal part of an event, for the time for which an administrator lets an area's traces hold it. */
  keys: RuntimeKeys
  salt: Uint8Array
  /** The receiver took a request and refused spans in it. They are not sent again. */
  onRefused(refused: { areaId: string; spans: number }): void
  /** So many spans of one case go out. The runs themselves come all the same, and say how many are missing. */
  mostSpans?: number
  send?: Post
}

/** Of the thousands of steps that a run may have, a trace that a page can still show holds so many. */
const MOST_SPANS = 10_000
const AT_ONCE = 512
/** A trace is for finding what is slow now. What the collector did not take for a week is given up; the record has it all. */
const KEEP_MS = 7 * 86_400_000

type RunNote = UnsentEvent & { about: { kind: 'run' } }

export function traces(options: TracesOptions): Receiver {
  const { store, target, service, mostSpans = MOST_SPANS } = options
  return {
    name: 'traces',
    keepMs: KEEP_MS,
    async send(areaId, events, had, signal) {
      const runs = new Map<string, RunNote[]>()
      for (const one of events) if (one.about.kind === 'run') runs.set(one.about.runId, [...(runs.get(one.about.runId) ?? []), one as RunNote])
      const caseIds = [...new Set([...runs.values()].map(([one]) => one!.about.caseId))]
      const read = <T>(work: (tx: AreaTx) => Promise<T>) => store.inArea(areaId, work, 'telemetry.traces')
      const [before, allowed] = await read(async (tx) => [await readSpanCounts(tx, caseIds), await getTraceContent(tx)] as const)

      const spans: Span[] = []
      const added = new Map<string, number>()
      for (const notes of runs.values()) {
        const run: RunOfEvent = notes[0]!.about
        const past = new StoredPast(notes.map(({ about }) => about.event), (number) => read((tx) => listRunEventsBefore(tx, run.runId, number)))
        const spanOptions: SpanOptions = { areaId, salt: options.salt, past, content: null }
        const content = allowed && contentOf(options, areaId, run)
        for (const { about } of notes) {
          const { event } = about
          const isAllowed = allowed !== null && event.at >= allowed.from && event.at < allowed.until
          const span = await spanOf(run, event, { ...spanOptions, content: isAllowed ? content : null })
          if (!span) continue
          const isRun = event.type === 'run.finished'
          const number = (before.get(run.caseId) ?? 0) + (added.get(run.caseId) ?? 0) + 1
          added.set(run.caseId, number - (before.get(run.caseId) ?? 0))
          if (number > mostSpans && !isRun) {
            // Where the trace is cut, it says so: the run may go on for days before its own span comes
            if (number === mostSpans + 1) spans.push(cutSpan(span, idsOf(options.salt, areaId).part(run.runId, 'cut', '')))
            continue
          }
          if (number > mostSpans) span.attributes[OUR.leftOut] = number - mostSpans - 1
          spans.push(span)
        }
      }
      const refused = await inBatches(spans, (some) => postOtlp(options.send ?? fetch, target, 'traces', spansBody(service, some), signal))
      if (refused > 0) options.onRefused({ areaId, spans: refused })
      await had(events, (tx) => addSpanCounts(tx, added))
    },
  }
}

async function inBatches(spans: readonly Span[], sendSome: (some: readonly Span[]) => Promise<number>): Promise<number> {
  let refused = 0
  for (let at = 0; at < spans.length; at += AT_ONCE) refused += await inParts(spans.slice(at, at + AT_ONCE), sendSome)
  return refused
}

const cutSpan = (span: Span, spanId: string): Span => ({ ...span, spanId, name: 'more is left out', kind: 'internal', start: span.end, isError: false, attributes: Object.fromEntries([...[OUR.area, OUR.package, OUR.workflow, OUR.case, OUR.run].map((name) => [name, span.attributes[name]]), [OUR.leftOut, 1]]) })

/** The events of a run in the order in which they happened: those that are being sent, and as much of those before as somebody asks for. */
class StoredPast implements Past {
  /** The oldest first. */
  private known: RunEventRow[]
  constructor(
    events: RunEventRow[],
    private readonly before: (number: number) => Promise<RunEventRow[]>,
  ) {
    this.known = [...events].sort((a, b) => a.number - b.number)
  }

  async last(number: number, holds: (event: RunEventRow) => boolean): Promise<RunEventRow | null> {
    let from = this.known.findLastIndex((event) => event.number < number)
    for (;;) {
      for (; from >= 0; from--) if (holds(this.known[from]!)) return this.known[from]!
      const page = await this.earlier()
      if (page === 0) return null
      from = page - 1
    }
  }

  async first(): Promise<RunEventRow | null> {
    if (this.known[0]?.number === 1) return this.known[0]
    return (await this.before(2))[0] ?? null
  }

  /** How many came to those that are known. */
  private async earlier(): Promise<number> {
    const oldest = this.known[0]?.number ?? 1
    if (oldest <= 1) return 0
    const page = await this.before(oldest)
    this.known = [...page.reverse(), ...this.known]
    return page.length
  }
}

function contentOf({ store, keys }: TracesOptions, areaId: string, run: RunOfEvent): NonNullable<SpanOptions['content']> {
  let caseKey: Promise<Uint8Array | null> | undefined
  return async (event) => {
    caseKey ??= store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, ...run }), 'telemetry.case-key')
    try {
      const { input, output } = (await openRow(store, { areaId, ...run }, event, await caseKey)).event as { input?: Json; output?: Json }
      return { ...(input === undefined ? {} : { input }), ...(output === undefined ? {} : { output }) }
    } catch {
      // The bytes are lost, which the check of the record says. The span goes without them
      return {}
    }
  }
}
