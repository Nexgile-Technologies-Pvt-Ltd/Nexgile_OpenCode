/**
 * The record as a stream of lines, for the system in which a company keeps its logs (CNS-5): the same lines as in an export
 * (docs/agents/record.md), one for each event, at least once. Within a run they come in the order of their numbers.
 */
import { open } from 'node:fs/promises'
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { areaEventLine, PrivatePartLost, openCase, type OpenedCase, runEventLine, type RuntimeKeys } from '../record/index.ts'
import { type AreaTx, StoreError, type Store, type UnsentEvent } from '../store/index.ts'
import type { Receiver } from './follow.ts'
import { NotSent, post, type Post, type Target } from './post.ts'

export interface RecordStreamOptions {
  store: Store
  to: { kind: 'https'; target: Target } | { kind: 'file'; path: string }
  /** With them, the lines hold the personal data of the cases. Without them it is left out, and each line says so. */
  keys: RuntimeKeys | null
  /** Whether nothing that a case holds may go there, because of its class (GRD-3). Then it is left out as without `keys`. */
  staysHere?(tx: AreaTx, caseId: string): Promise<boolean>
  send?: Post
}

/** What goes out at once. One event alone may be larger. */
const MAX_BYTES = 1024 * 1024

interface Entry {
  event: UnsentEvent
  /** Empty for an event that is gone. */
  line: string
}

export function recordStream(options: RecordStreamOptions): Receiver {
  const { store, to } = options
  const write = async (lines: string, signal: AbortSignal): Promise<void> => {
    if (lines === '') return
    if (to.kind === 'file') await append(to.path, lines)
    else await post(options.send ?? fetch, to.target, 'application/x-ndjson', lines, signal)
  }
  return {
    name: 'record',
    async send(areaId, events, had, signal) {
      const sendEntries = async (entries: Entry[]): Promise<void> => {
        try {
          await write(entries.map(({ line }) => line).join(''), signal)
        } catch (err) {
          if (!(err instanceof NotSent && err.code === 'http_413')) throw err
          // Too much for the receiver at once: half of it, down to one event, and of that one what it is about
          const [first] = entries
          if (entries.length === 1) await write(textOf(shortLine(areaId, first!.event, 'too_large')), signal)
          else {
            const half = entries.length >> 1
            await sendEntries(entries.slice(0, half))
            return sendEntries(entries.slice(half))
          }
        }
        await had(entries.map(({ event }) => event))
      }

      let entries: Entry[] = []
      let bytes = 0
      const cases = new Map<string, OpenedCase | null>()
      for (const event of events) {
        const line = textOf(await lineOf(options, areaId, event, cases))
        const size = Buffer.byteLength(line)
        if (bytes > 0 && bytes + size > MAX_BYTES) {
          await sendEntries(entries)
          entries = []
          bytes = 0
        }
        entries.push({ event, line })
        bytes += size
      }
      if (entries.length > 0) await sendEntries(entries)
    },
  }
}

const textOf = (line: Json | null): string => (line === null ? '' : `${canonicalJson(line)}\n`)

async function lineOf({ store, keys, staysHere }: RecordStreamOptions, areaId: string, unsent: UnsentEvent, cases: Map<string, OpenedCase | null>): Promise<Json | null> {
  const { about } = unsent
  if (about.kind === 'gone') return null
  if (about.kind === 'area') return areaEventLine(areaId, about.event)
  const run = { areaId, runId: about.runId, caseId: about.caseId }
  if (keys && !cases.has(run.caseId)) cases.set(run.caseId, await store.inArea(areaId, async (tx) => ((await staysHere?.(tx, run.caseId)) ? null : openCase(keys, tx, run)), 'telemetry.case-key'))
  try {
    return await runEventLine(store, run, about.event, keys ? cases.get(run.caseId)! : null)
  } catch (err) {
    // The bytes of a large value are lost. The other events go on, and an operator hears of it from the check of the record
    if (err instanceof PrivatePartLost || (err instanceof StoreError && err.code === 'value_lost')) return shortLine(areaId, unsent, 'value_lost')
    throw err
  }
}

/** The line of an event whose content cannot be sent: that it happened, and what is missing. */
function shortLine(areaId: string, { about }: UnsentEvent, problem: 'value_lost' | 'too_large'): Json | null {
  if (about.kind === 'gone') return null
  const { number, at, actor, type, v, previousDigest, digest } = about.event
  const both = { areaId, number, at: at.toISOString(), actor: { ...actor }, previousDigest, digest, problem }
  if (about.kind === 'area') return { kind: 'area-event', type, v, ...both }
  const { key, releaseDigest } = about.event
  return { kind: 'run-event', key, runId: about.runId, caseId: about.caseId, releaseDigest, event: { type, v }, ...both }
}

/** Adds lines to a file and waits until they are on the disk. The file is opened each time, so another program may take it away and keep it. */
async function append(path: string, lines: string): Promise<void> {
  try {
    const file = await open(path, 'a+', 0o600)
    try {
      const { size } = await file.stat()
      const last = Buffer.alloc(1)
      // The machine stopped in the middle of a line: that one comes again below, whole
      const isTorn = size > 0 && (await file.read(last, 0, 1, size - 1)).bytesRead === 1 && last[0] !== 0x0a
      await file.appendFile(isTorn ? `\n${lines}` : lines)
      await file.datasync()
    } finally {
      await file.close()
    }
  } catch (err) {
    throw new NotSent(`file_${String((err as NodeJS.ErrnoException).code ?? 'error').toLowerCase()}`, false)
  }
}
