/**
 * What the process and the service that write a recording down are asked and answer (DRD-14). The request comes before
 * the recording's bytes in the same body: what was written down before is too long for a header.
 */
import type { KnowledgeRecordingReason } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { HeardLine, Speakers, Stretch } from './write-down.ts'

/** Why a recording cannot be written down, whoever tries. */
export type RecordingFailure = Exclude<KnowledgeRecordingReason, 'recording_deleted'> | 'convert_error' | 'timeout' | 'too_large'
const FAILURES: readonly RecordingFailure[] = ['no_speech', 'too_long', 'convert_error', 'timeout', 'too_large']

/** Where to go on: from which second, and the lines before it, without their text. */
export interface WriteDownRequest {
  from: number
  earlier: Omit<HeardLine, 'text'>[]
}

export type WorkerLine = { stretch: Stretch } | { speakers: Speakers } | { failed: RecordingFailure }

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isVoice = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

function earlierLine(value: unknown): Omit<HeardLine, 'text'> | null {
  const { start, end, voice } = (value ?? {}) as Partial<HeardLine>
  return isTime(start) && isTime(end) && end >= start && isVoice(voice) ? { start, end, voice } : null
}

export function parseRequest(value: unknown): WriteDownRequest | null {
  const { from, earlier } = (value ?? {}) as Partial<WriteDownRequest>
  if (!isTime(from) || !Array.isArray(earlier)) return null
  const lines = earlier.map(earlierLine)
  return lines.every((line) => line !== null) ? { from, earlier: lines } : null
}

/** A line of the worker, or null for anything else: a native library may print a line of its own. */
export function parseWorkerLine(line: string): WorkerLine | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  if ('failed' in value) return FAILURES.includes(value.failed as RecordingFailure) ? { failed: value.failed as RecordingFailure } : null
  if ('speakers' in value) {
    const speakers = Object.entries((value.speakers ?? {}) as object)
    return speakers.every(([voice, label]) => /^\d+$/.test(voice) && typeof label === 'string') ? { speakers: Object.fromEntries(speakers) } : null
  }
  if (!('stretch' in value)) return null
  const { from, to, seconds, lines } = (value.stretch ?? {}) as Partial<Stretch>
  if (!isTime(from) || !isTime(to) || to <= from || !isTime(seconds) || !Array.isArray(lines)) return null
  const heard: HeardLine[] = []
  for (const l of lines) {
    const known = earlierLine(l)
    if (!known || typeof l.text !== 'string') return null
    // PostgreSQL's jsonb holds no NUL
    heard.push({ ...known, text: l.text.replaceAll('\0', '') })
  }
  return { stretch: { from, to, seconds, lines: heard } }
}

const LENGTH_BYTES = 4
/** The most bytes of the request that come before the recording: some 60,000 lines. */
export const REQUEST_MAX_BYTES = 4 * 1024 * 1024

/** The request and then the recording, as one body. */
export function withRequest(request: WriteDownRequest, recording: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(request))
  const head = new Uint8Array(LENGTH_BYTES + json.byteLength)
  new DataView(head.buffer).setUint32(0, json.byteLength)
  head.set(json, LENGTH_BYTES)
  const reader = recording.getReader()
  let isFirst = true
  return new ReadableStream({
    async pull(controller) {
      if (isFirst) {
        isFirst = false
        return controller.enqueue(head)
      }
      const { value, done } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  })
}

/** The two halves of a body that `withRequest` wrote, or null for any other. */
export async function splitRequest(body: ReadableStream<Uint8Array>): Promise<{ request: WriteDownRequest; recording: ReadableStream<Uint8Array> } | null> {
  const reader = body.getReader()
  let held = new Uint8Array(0)
  const has = async (bytes: number) => {
    while (held.byteLength < bytes) {
      const { value, done } = await reader.read()
      if (done) return false
      const longer = new Uint8Array(held.byteLength + value.byteLength)
      longer.set(held)
      longer.set(value, held.byteLength)
      held = longer
    }
    return true
  }
  const length = (await has(LENGTH_BYTES)) ? new DataView(held.buffer).getUint32(0) : Infinity
  const end = LENGTH_BYTES + length
  let request: WriteDownRequest | null = null
  if (length <= REQUEST_MAX_BYTES && (await has(end))) {
    try {
      request = parseRequest(JSON.parse(new TextDecoder().decode(held.subarray(LENGTH_BYTES, end))))
    } catch {
      // not JSON: answered like any other body that is not ours
    }
  }
  if (!request) {
    await reader.cancel().catch(() => undefined)
    return null
  }
  let rest: Uint8Array | null = held.slice(end)
  return {
    request,
    recording: new ReadableStream({
      async pull(controller) {
        if (rest?.byteLength) {
          controller.enqueue(rest)
          rest = null
          return
        }
        const { value, done } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      },
      cancel: (reason) => reader.cancel(reason),
    }),
  }
}
