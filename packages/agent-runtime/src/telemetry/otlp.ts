/** OpenTelemetry's protocol over HTTP with JSON (OTLP 1.x), as much of it as the Runtime sends. Whole numbers of 64 bits are texts in it, and ids are hex. */
import { AI, NAMES_VERSION, OUR, SERVICE } from './names.ts'
import { NotSent, post, type Post, type Target } from './post.ts'

export type AttributeValue = string | number | boolean | readonly string[]
/** An attribute without a value is left out. */
export type Attributes = Record<string, AttributeValue | null | undefined>

export interface Span {
  /** 32 letters of hex, and 16 for the ids of spans. */
  traceId: string
  spanId: string
  parentSpanId: string | null
  name: string
  /** `client`: it waited for another system. */
  kind: 'internal' | 'client' | 'server'
  start: Date
  end: Date
  attributes: Attributes
  isError: boolean
}

export interface Service {
  version: string
  /** Of several programs, which one. */
  instance: string
}

const KINDS = { internal: 1, server: 2, client: 3 } as const
export const SCOPE = { name: 'nexgile.agent-runtime', version: NAMES_VERSION }

export const nanos = (at: Date): string => `${BigInt(at.getTime()) * 1_000_000n}`

const valueOf = (value: AttributeValue): object => (typeof value === 'object' ? { arrayValue: { values: value.map(valueOf) } } : typeof value === 'string' ? { stringValue: value } : typeof value === 'boolean' ? { boolValue: value } : Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value })

/** Numbers that are seldom whole. One that is whole by chance must not have another type in the system that gets it. */
const NEVER_WHOLE: ReadonlySet<string> = new Set([AI.firstPiece, OUR.firstWord, OUR.wordsInSecond])

export const attributesOf = (attributes: Attributes): object[] =>
  Object.entries(attributes).flatMap(([key, value]) => (value === null || value === undefined ? [] : [{ key, value: NEVER_WHOLE.has(key) ? { doubleValue: value } : valueOf(value) }]))

export const resourceOf = ({ version, instance }: Service): object => ({ attributes: attributesOf({ [SERVICE.name]: 'nexgile-agent-runtime', [SERVICE.version]: version, [SERVICE.instance]: instance }) })

export function spansBody(service: Service, spans: readonly Span[]): object {
  return {
    resourceSpans: [
      {
        resource: resourceOf(service),
        scopeSpans: [
          {
            scope: SCOPE,
            spans: spans.map(({ traceId, spanId, parentSpanId, name, kind, start, end, attributes, isError }) => ({
              traceId,
              spanId,
              ...(parentSpanId === null ? {} : { parentSpanId }),
              name,
              kind: KINDS[kind],
              startTimeUnixNano: nanos(start),
              endTimeUnixNano: nanos(end),
              attributes: attributesOf(attributes),
              ...(isError ? { status: { code: 2 } } : {}),
            })),
          },
        ],
      },
    ],
  }
}

export type Signal = 'traces' | 'metrics' | 'logs'
const REJECTED = { traces: 'rejectedSpans', metrics: 'rejectedDataPoints', logs: 'rejectedLogRecords' } as const

/** Sends one body, and gives how many things in it the receiver did not want. It says yes all the same then, and they are not sent again. */
export async function postOtlp(send: Post, target: Target, signal: Signal, body: object, end?: AbortSignal): Promise<number> {
  const answer = await post(send, { ...target, url: `${target.url.replace(/\/+$/, '')}/v1/${signal}` }, 'application/json', JSON.stringify(body), end)
  try {
    const { partialSuccess } = JSON.parse(answer || '{}') as { partialSuccess?: Record<string, unknown> }
    return Number(partialSuccess?.[REJECTED[signal]] ?? 0) || 0
  } catch {
    return 0
  }
}

/**
 * Sends a list in parts that the receiver takes. What it refuses even alone is given up, and counted: one span that a receiver cannot
 * read must not hold back all that come after it.
 */
export async function inParts<T>(things: readonly T[], sendSome: (some: readonly T[]) => Promise<number>): Promise<number> {
  if (things.length === 0) return 0
  try {
    return await sendSome(things)
  } catch (err) {
    if (!(err instanceof NotSent && err.isRefused)) throw err
    if (things.length === 1) return 1
    const half = things.length >> 1
    return (await inParts(things.slice(0, half), sendSome)) + (await inParts(things.slice(half), sendSome))
  }
}
