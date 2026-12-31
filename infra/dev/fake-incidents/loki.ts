/**
 * The logs of a made-up incident, asked in LogQL as Loki is (https://grafana.com/docs/loki/latest/query/). No line is stored: each one is made again, the same, when somebody asks, so a day may hold two
 * million of them. It knows selectors, line filters, `logfmt`, filters of labels, and `count_over_time` and `rate` with `sum by`. What it does not know it refuses with a parse error, as Loki does.
 */
const MINUTE = 60_000

export interface LineOf {
  /** Minutes since the trouble began. */
  at: number
  /** Which line of its minute. */
  n: number
  /** The same number between 0 and 1 for the same line and the same key. */
  rnd(key: number): number
}
export interface LogKind {
  service: string
  level: 'info' | 'warn' | 'error' | 'fatal'
  perMinute(at: number): number
  line(of: LineOf): string
}
export interface Line {
  /** Milliseconds. */
  at: number
  line: string
  labels: Record<string, string>
}

export const hash = (...parts: number[]): number => {
  let h = 0x811c9dc5
  for (const part of parts) {
    h = Math.imul(h ^ (part | 0), 0x01000193)
    h ^= h >>> 15
    h = Math.imul(h, 0x2c1b3c6d)
    h ^= h >>> 12
  }
  return (h >>> 0) / 0x1_0000_0000
}
/** How many lines a minute has when there are 4.5 of them a minute. */
const countIn = (perMinute: number, minute: number, kind: number): number => Math.floor(perMinute) + (hash(minute, kind, 7) < perMinute % 1 ? 1 : 0)

export class QueryError extends Error {}

// ── LogQL ───────────────────────────────────────────────────────────────────
type Test = (labels: Record<string, string>, line: string) => boolean
interface LogQuery { streams: (labels: Record<string, string>) => boolean; stages: Array<{ test?: Test; parse?: true }> }
export interface MetricQuery { log: LogQuery; what: 'count_over_time' | 'rate'; rangeMs: number; by: string[] | null }

/** A value between quotes or backticks at the beginning of `text`, and what is behind it. */
function quoted(text: string): [value: string, rest: string] {
  const m = /^\s*(?:"((?:[^"\\]|\\.)*)"|`([^`]*)`)/.exec(text)
  if (!m) throw new QueryError(`parse error : syntax error: unexpected ${text.trim().slice(0, 12) || 'end of input'}, expecting STRING`)
  return [m[2] ?? JSON.parse(`"${m[1]}"`.replaceAll(/\\([^"\\/bfnrtu])/g, '\\\\$1')) as string, text.slice(m[0].length)]
}
const compiled = (pattern: string): RegExp => {
  const flags = /^\(\?i\)/.test(pattern) ? 'i' : ''
  try {
    return new RegExp(pattern.replace(/^\(\?i\)/, ''), flags)
  } catch {
    throw new QueryError(`parse error : error parsing regexp: ${pattern}`)
  }
}
/** `name="value"` and what is like it; a regular expression has to fit the whole value. */
export function matcher(text: string): [test: (labels: Record<string, string>) => boolean, rest: string] {
  const m = /^\s*([a-zA-Z_][\w]*)\s*(=~|!~|!=|=)/.exec(text)
  if (!m) throw new QueryError(`parse error : syntax error: unexpected ${text.trim().slice(0, 12) || 'end of input'}`)
  const [value, rest] = quoted(text.slice(m[0].length))
  const [, name, how] = m as unknown as [string, string, string]
  if (how === '=' || how === '!=') return [(labels) => ((labels[name] ?? '') === value) === (how === '='), rest]
  const whole = compiled(value.startsWith('(?i)') ? `(?i)^(?:${value.slice(4)})$` : `^(?:${value})$`)
  return [(labels) => whole.test(labels[name] ?? '') === (how === '=~'), rest]
}
/** `{a="b", c=~"d"}` and what is behind it. */
export function selector(text: string): [test: (labels: Record<string, string>) => boolean, rest: string] {
  let rest = text.trimStart()
  if (!rest.startsWith('{')) throw new QueryError(`parse error : syntax error: unexpected ${rest.slice(0, 12) || 'end of input'}, expecting {`)
  rest = rest.slice(1).trimStart()
  const tests: Array<(labels: Record<string, string>) => boolean> = []
  while (!rest.startsWith('}')) {
    const [test, after] = matcher(rest)
    tests.push(test)
    rest = after.trimStart()
    if (rest.startsWith(',')) rest = rest.slice(1).trimStart()
    else if (!rest.startsWith('}')) throw new QueryError(`parse error : syntax error: unexpected ${rest.slice(0, 12) || 'end of input'}, expecting } or ,`)
  }
  return [(labels) => tests.every((test) => test(labels)), rest.slice(1)]
}

/** One filter of a label: `level="error"`, `status>=500`, `took_ms > 1000`. */
function labelFilter(text: string): [Test, string] {
  const number = /^\s*([a-zA-Z_]\w*)\s*(>=|<=|>|<|==|!=|=)\s*(-?\d+(?:\.\d+)?)(ms|s)?(?![\w"])/.exec(text)
  if (number) {
    const [whole, name, how, given, unit] = number as unknown as [string, string, string, string, string | undefined]
    const value = Number(given) * (unit === 's' ? 1_000 : 1)
    const fits: Record<string, (n: number) => boolean> = { '>=': (n) => n >= value, '<=': (n) => n <= value, '>': (n) => n > value, '<': (n) => n < value, '==': (n) => n === value, '=': (n) => n === value, '!=': (n) => n !== value }
    return [(labels) => labels[name] !== undefined && fits[how]!(Number(labels[name])), text.slice(whole.length)]
  }
  const [test, rest] = matcher(text)
  return [(labels) => test(labels), rest]
}

function logQuery(text: string): [LogQuery, string] {
  const [streams, after] = selector(text)
  const stages: LogQuery['stages'] = []
  let rest = after.trimStart()
  for (;;) {
    const filter = /^(\|=|!=|\|~|!~)/.exec(rest)?.[1]
    if (filter) {
      const values: string[] = []
      let more = rest.slice(2)
      do {
        const [value, behind] = quoted(more.replace(/^\s*or(?=\s*["`])/, ''))
        values.push(value)
        more = behind
      } while (/^\s*or\s*["`]/.test(more))
      const patterns = filter.endsWith('~') ? values.map(compiled) : null
      const has = (line: string) => (patterns ? patterns.some((pattern) => pattern.test(line)) : values.some((value) => line.includes(value)))
      stages.push({ test: (_labels, line) => has(line) === filter.startsWith('|') })
      rest = more.trimStart()
      continue
    }
    if (!rest.startsWith('|')) return [{ streams, stages }, rest]
    const stage = rest.slice(1).trimStart()
    if (/^(logfmt|json|unpack|pattern|regexp)\b/.test(stage)) {
      // these lines are no JSON: Loki gives them an error label and goes on, here they are read as they are
      stages.push({ parse: true })
      rest = stage.replace(/^\w+\s*(?:["`][^"`]*["`])?/, '').trimStart()
      continue
    }
    if (/^(line_format|label_format|unwrap|decolorize|drop|keep)\b/.test(stage)) throw new QueryError(`parse error : stage '${/^\w+/.exec(stage)![0]}' is not supported by this server`)
    let [test, behind] = labelFilter(stage)
    for (let word = /^\s*(and|or|,)\s*/.exec(behind); word; word = /^\s*(and|or|,)\s*/.exec(behind)) {
      const [one, before] = [test, word[1]]
      const [next, later] = labelFilter(behind.slice(word[0].length))
      test = before === 'or' ? (labels, line) => one(labels, line) || next(labels, line) : (labels, line) => one(labels, line) && next(labels, line)
      behind = later
    }
    stages.push({ test })
    rest = behind.trimStart()
  }
}

export const durationMs = (text: string): number => {
  let all = 0
  if (!/^(?:\d+(?:ms|s|m|h|d|w))+$/.test(text)) throw new QueryError(`parse error : not a valid duration string: "${text}"`)
  for (const [, n, unit] of text.matchAll(/(\d+)(ms|s|m|h|d|w)/g)) all += Number(n) * { ms: 1, s: 1_000, m: MINUTE, h: 60 * MINUTE, d: 1_440 * MINUTE, w: 10_080 * MINUTE }[unit as 'ms']
  return all
}

export function parseLogQL(text: string): { log: LogQuery } | MetricQuery {
  const query = text.trim()
  if (query === '') throw new QueryError('parse error : queries require at least one regexp or equality matcher that does not have an empty-compatible value')
  if (query.startsWith('{')) {
    const [log, rest] = logQuery(query)
    if (rest.trim()) throw new QueryError(`parse error : syntax error: unexpected ${rest.trim().slice(0, 12)}`)
    return { log }
  }
  const sum = /^sum\s*(?:by\s*\(([^)]*)\)\s*)?\(([\s\S]*)\)\s*(?:by\s*\(([^)]*)\))?$/.exec(query)
  const inner = (sum ? sum[2]! : query).trim()
  const counted = /^(count_over_time|rate)\s*\(([\s\S]*)\)$/.exec(inner)
  if (!counted) throw new QueryError('parse error : this server knows count_over_time(...), rate(...) and sum by (...) of them, and log queries that begin with {')
  const [log, rest] = logQuery(counted[2]!)
  const range = /^\s*\[(\w+)\]\s*$/.exec(rest)?.[1]
  if (!range) throw new QueryError('parse error : syntax error: a range such as [5m] is missing at the end')
  const names = sum ? (sum[1] ?? sum[3] ?? '') : null
  return { log, what: counted[1] as 'rate', rangeMs: durationMs(range), by: names === null ? null : names.split(',').map((name) => name.trim()).filter(Boolean) }
}

// ── the lines ───────────────────────────────────────────────────────────────
const LOGFMT = /([a-zA-Z_]\w*)=(?:"((?:[^"\\]|\\.)*)"|(\S*))/g
const fieldsOf = (line: string): Record<string, string> => Object.fromEntries([...line.matchAll(LOGFMT)].map(([, name, inQuotes, plain]) => [name, inQuotes ?? plain ?? '']))

export class Logs {
  /** Lines that were made to answer, for the size of a query. */
  made = 0
  constructor(readonly kinds: readonly LogKind[], readonly beganAt: number, readonly now: () => number) {}

  private labelsOf = (kind: LogKind): Record<string, string> => ({ service: kind.service, level: kind.level, env: 'production' })
  streams(): Array<Record<string, string>> {
    return this.kinds.map(this.labelsOf)
  }

  /** The lines of a query in the order of their time. Both ends in milliseconds, the last one is not in it. */
  *lines(query: LogQuery, from: number, to: number, backwards = false): Generator<Line> {
    const end = Math.min(to, this.now())
    const kinds = this.kinds.map((kind, index) => ({ kind, index, labels: this.labelsOf(kind) })).filter(({ labels }) => query.streams(labels))
    if (kinds.length === 0 || from >= end) return
    const [first, last] = [Math.floor((from - this.beganAt) / MINUTE), Math.floor((end - 1 - this.beganAt) / MINUTE)]
    for (let step = 0; step <= last - first; step++) {
      const minute = backwards ? last - step : first + step
      const found: Line[] = []
      for (const { kind, index, labels } of kinds) {
        const count = countIn(Math.max(0, kind.perMinute(minute)), minute, index)
        for (let n = 0; n < count; n++) {
          const at = this.beganAt + minute * MINUTE + Math.floor(((n + hash(minute, index, n, 3)) / count) * MINUTE)
          if (at < from || at >= end) continue
          this.made++
          const line = kind.line({ at: minute, n, rnd: (key) => hash(minute, index, n, key + 10) })
          let fields = labels
          if (query.stages.every(({ test, parse }) => {
            if (parse) fields = { ...fieldsOf(line), ...labels }
            return test ? test(fields, line) : true
          })) found.push({ at, line, labels: fields })
        }
      }
      found.sort((a, b) => (backwards ? b.at - a.at : a.at - b.at))
      yield* found
    }
  }

  /** What a metric query gives: for each group of labels its values, one for each step. */
  numbers(query: MetricQuery, from: number, to: number, stepMs: number): Array<{ labels: Record<string, string>; values: Array<{ timestamp: number; value: number }> }> {
    const steps = Math.floor((to - from) / stepMs) + 1
    const groups = new Map<string, { labels: Record<string, string>; counts: Float64Array }>()
    for (const { at, labels } of this.lines(query.log, from - query.rangeMs, to + 1)) {
      const own = query.by === null ? labels : Object.fromEntries(query.by.filter((name) => labels[name] !== undefined).map((name) => [name, labels[name]!]))
      const key = JSON.stringify(own)
      const group = groups.get(key) ?? { labels: own, counts: new Float64Array(steps) }
      groups.set(key, group)
      if (groups.size > 500) throw new QueryError('maximum of series (500) reached for a single query')
      // it counts for every step whose range holds it
      const [first, last] = [Math.max(0, Math.ceil((at - from) / stepMs)), Math.min(steps - 1, Math.ceil((at + query.rangeMs - from) / stepMs) - 1)]
      for (let step = first; step <= last; step++) group.counts[step]!++
    }
    const by = query.what === 'rate' ? query.rangeMs / 1_000 : 1
    return [...groups.values()].map(({ labels, counts }) => ({ labels, values: [...counts].flatMap((count, step) => (count === 0 ? [] : [{ timestamp: from + step * stepMs, value: count / by }])) }))
  }
}
