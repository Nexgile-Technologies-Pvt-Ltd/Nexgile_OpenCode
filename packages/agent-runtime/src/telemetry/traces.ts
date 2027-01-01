/** The traces of the cases to the customer's own collector (CNS-5): the events of the record become spans, and go out when they end. */
import type { Json } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addSpanCounts, getTraceContent, listRunEventsBefore, readSpanCounts, type AreaTx, type RunOfEvent, type Store } from '../store/index.ts'
import type { Receiver } from './follow.ts'
import { OUR } from './names.ts'
import { inParts, postOtlp, spansBody, type Service, type Span } from './otlp.ts'
import type { Post, Target } from './post.ts'
import { byRun, StoredPast } from './past.ts'
import { idsOf, spanOf, type SpanOptions } from './spans.ts'

export interface TracesOptions {
  store: Store
  target: Target
  service: Service
  /** Opens the personal part of an event, for the time for which an administrator lets an area's traces hold it. */
  keys: RuntimeKeys
  salt: Uint8Array
  /** Whether nothing that a case holds may go to the system that gets the telemetry, because of its class (GRD-3). */
  staysHere?(tx: AreaTx, caseId: string): Promise<boolean>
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

export function traces(options: TracesOptions): Receiver {
  const { store, target, service, mostSpans = MOST_SPANS } = options
  return {
    name: 'traces',
    keepMs: KEEP_MS,
    async send(areaId, events, had, signal) {
      const runs = byRun(events)
      const caseIds = [...new Set(runs.map(({ run }) => run.caseId))]
      const read = <T>(work: (tx: AreaTx) => Promise<T>) => store.inArea(areaId, work, 'telemetry.traces')
      const [before, allowed, kept] = await read(async (tx) => {
        const content = await getTraceContent(tx)
        const stay = new Set<string>()
        if (content !== null) for (const id of caseIds) if (await options.staysHere?.(tx, id)) stay.add(id)
        return [await readSpanCounts(tx, caseIds), content, stay] as const
      })

      const spans: Span[] = []
      const added = new Map<string, number>()
      for (const { run, events: ofRun } of runs) {
        const past = new StoredPast(ofRun, (number) => read((tx) => listRunEventsBefore(tx, run.runId, number)))
        const spanOptions: SpanOptions = { areaId, salt: options.salt, past, content: null }
        const content = allowed && !kept.has(run.caseId) ? contentOf(options, areaId, run) : null
        for (const event of ofRun) {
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

function contentOf({ store, keys }: TracesOptions, areaId: string, run: RunOfEvent): NonNullable<SpanOptions['content']> {
  let caseKey: Promise<Uint8Array | null> | undefined
  return async (event) => {
    caseKey ??= store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, ...run }), 'telemetry.case-key')
    try {
      const { program, input = program, output } = (await openRow(store, { areaId, ...run }, event, await caseKey)).event as { input?: Json; output?: Json; program?: Json }
      return { ...(input === undefined ? {} : { input }), ...(output === undefined ? {} : { output }) }
    } catch {
      // The bytes are lost, which the check of the record says. The span goes without them
      return {}
    }
  }
}
