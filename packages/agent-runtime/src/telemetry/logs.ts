/**
 * The log of the program to the collector (CNS-5), beside the standard output. A line has names, ids and codes in it and never a text from
 * outside, as `apps/agent-runtime/src/log.ts` says. Lines wait in memory: when the collector is away for long, the oldest are given up, and
 * the standard output has them all.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { attributesOf, nanos, postOtlp, resourceOf, SCOPE, type Attributes, type Service } from './otlp.ts'
import type { Post, Target } from './post.ts'

export interface LogLine {
  at: Date
  level: 'info' | 'warn' | 'error'
  event: string
  fields: Attributes
}

const SEVERITY = { info: 9, warn: 13, error: 17 } as const
const MOST_WAITING = 5000
const AT_ONCE = 1000
const EVERY_MS = 5000
/** What is left at the end gets so long. */
const LAST_MS = 2000

export class LogSender {
  private readonly over = new AbortController()
  private waiting: LogLine[] = []
  private lost = 0
  private working: Promise<void> = Promise.resolve()

  constructor(private readonly options: { target: Target; service: Service; clock: Clock; send?: Post }) {}

  /** Never throws and never waits. */
  add(line: LogLine): void {
    if (this.over.signal.aborted) return
    this.waiting.push(line)
    if (this.waiting.length > MOST_WAITING) this.lost += this.waiting.splice(0, this.waiting.length - MOST_WAITING).length
  }

  start(send: Post): void {
    this.options.send ??= send
    this.working = this.run()
  }

  async stop(): Promise<void> {
    this.over.abort()
    await this.working
    await this.sendAll(AbortSignal.timeout(LAST_MS)).catch(() => {})
  }

  async sendAll(signal?: AbortSignal): Promise<void> {
    const { target, service, clock, send = fetch } = this.options
    while (this.waiting.length > 0) {
      const lines = this.waiting.slice(0, AT_ONCE)
      const { lost } = this
      const records = lines.map(({ at, level, event, fields }) => ({ timeUnixNano: nanos(at), severityNumber: SEVERITY[level], severityText: level, body: { stringValue: event }, attributes: attributesOf(fields) }))
      if (lost > 0) records.unshift({ timeUnixNano: nanos(clock.now()), severityNumber: SEVERITY.warn, severityText: 'warn', body: { stringValue: 'log_lines_given_up' }, attributes: attributesOf({ lines: lost }) })
      await postOtlp(send, target, 'logs', { resourceLogs: [{ resource: resourceOf(service), scopeLogs: [{ scope: SCOPE, logRecords: records }] }] }, signal)
      this.lost -= lost
      // Lines may have come, and the oldest gone, in the meantime
      const sent = new Set(lines)
      this.waiting = this.waiting.filter((line) => !sent.has(line))
    }
  }

  private async run(): Promise<void> {
    const { signal } = this.over
    const { clock } = this.options
    while (!signal.aborted) {
      // Nothing is said when it does not work: that would be another line, and the traces and the numbers go the same way and say it
      await this.sendAll(signal).catch(() => {})
      await pause(clock, EVERY_MS, signal).catch(() => {})
    }
  }
}
