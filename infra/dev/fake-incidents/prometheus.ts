/**
 * The numbers of a made-up incident, asked in PromQL as Prometheus is (https://prometheus.io/docs/prometheus/latest/querying/basics/). A small part of the language: selectors with ranges and `offset`,
 * `rate`, `irate`, `increase`, `delta`, the `*_over_time` functions, `sum`, `avg`, `min`, `max`, `count` and `topk` with `by` and `without`, arithmetic, comparisons, `and`, `or`, `unless`, `absent`
 * and some others. What it does not know it refuses with an error of its parser.
 */
import { durationMs, matcher, QueryError } from './loki.ts'

const MINUTE = 60_000
/** Minutes before the beginning from which there are numbers. */
const FROM = -26 * 60
/** A number that is older than this is none any more, as in Prometheus. */
const STALE_MS = 5 * MINUTE

export type Series = { name: string; labels: Record<string, string>; /** Minutes between which it is there. */ since?: number; until?: number } & ({ value: (at: number) => number } | { perMinute: (at: number) => number })
type Labels = Record<string, string>
export type Sample = { labels: Labels; value: number }
type Points = { labels: Labels; at: number[]; values: number[] }
type Value = number | Sample[]

type Node =
  | { is: 'number'; value: number }
  | { is: 'text'; value: string }
  | { is: 'series'; test: (labels: Labels) => boolean; rangeMs: number | null; offsetMs: number }
  | { is: 'call'; name: string; args: Node[] }
  | { is: 'group'; name: string; args: Node[]; by: string[] | null; without: string[] | null }
  | { is: 'two'; op: string; left: Node; right: Node; bool: boolean; on: string[] | null; ignoring: string[] | null }

const RANGES: Record<string, (points: Points, rangeMs: number) => number | null> = {
  rate: (p, r) => grown(p, r, true), irate: (p, r) => grown(p, r, true), increase: (p, r) => grown(p, r, false),
  delta: (p) => (p.values.length < 2 ? null : p.values.at(-1)! - p.values[0]!), changes: (p) => p.values.filter((v, i) => i > 0 && v !== p.values[i - 1]).length, resets: (p) => p.values.filter((v, i) => i > 0 && v < p.values[i - 1]!).length,
  deriv: (p) => (p.values.length < 2 ? null : (p.values.at(-1)! - p.values[0]!) / ((p.at.at(-1)! - p.at[0]!) / 1_000)),
  avg_over_time: (p) => p.values.reduce((a, b) => a + b, 0) / p.values.length, min_over_time: (p) => Math.min(...p.values), max_over_time: (p) => Math.max(...p.values), sum_over_time: (p) => p.values.reduce((a, b) => a + b, 0),
  count_over_time: (p) => p.values.length, last_over_time: (p) => p.values.at(-1)!, present_over_time: () => 1,
}
const EACH: Record<string, (value: number, digits?: number) => number> = { abs: Math.abs, ceil: Math.ceil, floor: Math.floor, round: (v, to = 1) => Math.round(v / to) * to, sqrt: Math.sqrt, ln: Math.log, clamp_min: (v, low = 0) => Math.max(v, low), clamp_max: (v, high = 0) => Math.min(v, high) }
const GROUPS: Record<string, (values: number[]) => number> = { sum: (v) => v.reduce((a, b) => a + b, 0), avg: (v) => v.reduce((a, b) => a + b, 0) / v.length, min: (v) => Math.min(...v), max: (v) => Math.max(...v), count: (v) => v.length, group: () => 1 }
/** How much a counter grew: a value that is lower than the one before is a counter that began again. */
function grown({ at, values }: Points, rangeMs: number, perSecond: boolean): number | null {
  if (values.length < 2) return null
  let all = 0
  for (let i = 1; i < values.length; i++) all += values[i]! >= values[i - 1]! ? values[i]! - values[i - 1]! : values[i]!
  const seen = at.at(-1)! - at[0]!
  return perSecond ? all / (seen / 1_000) : (all * rangeMs) / seen
}

// ── the parser ──────────────────────────────────────────────────────────────
const LEVELS: RegExp[] = [/^(or)\b/i, /^(and|unless)\b/i, /^(==|!=|<=|>=|<|>)/, /^([+-])/, /^([*/%])/, /^(\^)/]

class Parser {
  constructor(private rest: string) {}
  private space = () => void (this.rest = this.rest.trimStart())
  private take(pattern: RegExp): RegExpExecArray | null {
    this.space()
    const m = pattern.exec(this.rest)
    if (m) this.rest = this.rest.slice(m[0].length)
    return m
  }
  private fail(wanted?: string): never {
    throw new QueryError(`invalid parameter "query": parse error: unexpected ${this.rest.trim() ? `"${this.rest.trim().slice(0, 16)}"` : 'end of input'}${wanted ? `, expected ${wanted}` : ''}`)
  }
  private names(): string[] {
    const m = this.take(/^\(([^)]*)\)/) ?? this.fail('a list of labels')
    return m[1]!.split(',').map((name) => name.trim()).filter(Boolean)
  }
  whole(): Node {
    const node = this.level(0)
    this.space()
    return this.rest === '' ? node : this.fail()
  }
  private level(n: number): Node {
    if (n === LEVELS.length) return this.one()
    let left = this.level(n + 1)
    for (let m = this.take(LEVELS[n]!); m; m = this.take(LEVELS[n]!)) {
      const bool = this.take(/^bool\b/) !== null
      const how = this.take(/^(on|ignoring)\b/)?.[1]
      const names = how ? this.names() : null
      if (this.take(/^group_(left|right)\b/)) this.take(/^\(([^)]*)\)/)
      left = { is: 'two', op: m[1]!.toLowerCase(), left, right: this.level(n + 1), bool, on: how === 'on' ? names : null, ignoring: how === 'ignoring' ? names : null }
    }
    return left
  }
  private one(): Node {
    if (this.take(/^\(/)) {
      const node = this.level(0)
      if (!this.take(/^\)/)) this.fail('")"')
      return this.behind(node)
    }
    if (this.take(/^-(?=\s*[\w(])/)) return { is: 'two', op: '*', left: { is: 'number', value: -1 }, right: this.one(), bool: false, on: null, ignoring: null }
    const number = this.take(/^(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)(?![\w.])/i)
    if (number) return { is: 'number', value: Number(number[1]) }
    const text = this.take(/^"((?:[^"\\]|\\.)*)"/)
    if (text) return { is: 'text', value: text[1]! }
    const name = this.take(/^[a-zA-Z_:][\w:]*/)?.[0]
    this.space()
    if (name && (name in GROUPS || name === 'topk' || name === 'bottomk' || name === 'quantile') && /^(\(|by\b|without\b)/.test(this.rest)) return this.group(name)
    if (name && this.rest.startsWith('(')) {
      if (!(name in RANGES) && !(name in EACH) && !['absent', 'absent_over_time', 'scalar', 'vector', 'sort', 'sort_desc', 'time', 'histogram_quantile'].includes(name)) throw new QueryError(`invalid parameter "query": parse error: unknown function with name "${name}"`)
      return { is: 'call', name, args: this.args() }
    }
    if (!name && !this.rest.startsWith('{')) this.fail()
    return this.behind(this.series(name ?? null))
  }
  private args(): Node[] {
    this.take(/^\(/)
    const args: Node[] = []
    if (this.take(/^\)/)) return args
    do args.push(this.level(0))
    while (this.take(/^,/))
    if (!this.take(/^\)/)) this.fail('")"')
    return args
  }
  private group(name: string): Node {
    let how = this.take(/^(by|without)\b/)?.[1]
    let names = how ? this.names() : null
    const args = this.args()
    if (!how) {
      how = this.take(/^(by|without)\b/)?.[1]
      names = how ? this.names() : null
    }
    return { is: 'group', name, args, by: how === 'by' ? names : null, without: how === 'without' ? names : null }
  }
  private series(name: string | null): Node {
    const tests: Array<(labels: Labels) => boolean> = name ? [(labels) => labels.__name__ === name] : []
    if (this.take(/^\{/)) {
      while (!this.take(/^\}/)) {
        this.space()
        const [test, rest] = matcher(this.rest)
        tests.push(test)
        this.rest = rest
        if (!this.take(/^,/) && !/^\s*\}/.test(this.rest)) this.fail('"}"')
      }
    }
    return { is: 'series', test: (labels) => tests.every((test) => test(labels)), rangeMs: null, offsetMs: 0 }
  }
  private behind(node: Node): Node {
    const range = this.take(/^\[([^\]]*)\]/)?.[1]
    if (range !== undefined) {
      if (node.is !== 'series') throw new QueryError('invalid parameter "query": parse error: subqueries are not supported by this server')
      node.rangeMs = durationMs(range.trim())
    }
    const offset = this.take(/^offset\s+(-?\w+)/i)?.[1]
    if (offset && node.is === 'series') node.offsetMs = offset.startsWith('-') ? -durationMs(offset.slice(1)) : durationMs(offset)
    return node
  }
}
export const parsePromQL = (query: string): Node => new Parser(query).whole()

// ── the numbers ─────────────────────────────────────────────────────────────
export class Numbers {
  private readonly points: Points[]
  constructor(series: readonly Series[], readonly beganAt: number, readonly now: () => number) {
    this.points = series.map((one) => {
      const [at, values]: [number[], number[]] = [[], []]
      let all = 0
      // two hours are more than any of these incidents lasts; what is not yet is not told
      for (let minute = FROM; minute <= 120 + 26 * 60; minute++) {
        if (minute < (one.since ?? FROM) || minute >= (one.until ?? Infinity)) continue
        all += 'perMinute' in one ? Math.max(0, one.perMinute(minute)) : 0
        at.push(beganAt + minute * MINUTE)
        values.push('perMinute' in one ? Math.round(all * 100) / 100 : Math.round(one.value(minute) * 10_000) / 10_000)
      }
      return { labels: { __name__: one.name, ...one.labels }, at, values }
    })
  }
  names = (): string[] => [...new Set(this.points.map(({ labels }) => labels.__name__!))].sort()
  labelNames = (): string[] => [...new Set(this.points.flatMap(({ labels }) => Object.keys(labels)))].sort()
  labelValues = (name: string): string[] => [...new Set(this.points.flatMap(({ labels }) => labels[name] ?? []))].sort()

  private window(points: Points, from: number, to: number): Points {
    const end = Math.min(to, this.now())
    const first = Math.max(0, Math.ceil((from - points.at[0]!) / MINUTE))
    const last = Math.min(points.at.length - 1, Math.floor((end - points.at[0]!) / MINUTE))
    return { labels: points.labels, at: points.at.slice(first, last + 1), values: points.values.slice(first, last + 1) }
  }

  ask(node: Node, at: number): Value {
    switch (node.is) {
      case 'number': return node.value
      case 'text': throw new QueryError('invalid parameter "query": a string is no query')
      case 'series': {
        if (node.rangeMs !== null) throw new QueryError('invalid parameter "query": invalid expression type "range vector" for this query, must be Scalar or instant Vector')
        return this.points.filter(({ labels }) => node.test(labels)).flatMap((points) => {
          const seen = this.window(points, at - node.offsetMs - STALE_MS, at - node.offsetMs)
          return seen.values.length > 0 ? [{ labels: points.labels, value: seen.values.at(-1)! }] : []
        })
      }
      case 'call': return this.call(node, at)
      case 'group': return this.group(node, at)
      case 'two': return this.two(node, at)
    }
  }
  private vector(node: Node, at: number): Sample[] {
    const value = this.ask(node, at)
    if (typeof value === 'number') throw new QueryError('invalid parameter "query": parse error: expected type instant vector, got scalar')
    return value
  }
  private call({ name, args }: Node & { is: 'call' }, at: number): Value {
    const [first, second] = args
    if (name === 'time') return at / 1_000
    if (!first) throw new QueryError(`invalid parameter "query": parse error: expected argument in call to "${name}"`)
    if (name in RANGES || name === 'absent_over_time') {
      if (first.is !== 'series' || first.rangeMs === null) throw new QueryError(`invalid parameter "query": parse error: expected type range vector in call to function "${name}", got instant vector`)
      const [end, range] = [at - first.offsetMs, first.rangeMs]
      const found = this.points.filter(({ labels }) => first.test(labels)).map((points) => this.window(points, end - range, end)).filter(({ values }) => values.length > 0)
      if (name === 'absent_over_time') return found.length === 0 ? [{ labels: {}, value: 1 }] : []
      return found.flatMap((points) => {
        const value = RANGES[name]!(points, range)
        const { __name__: _, ...labels } = points.labels
        return value === null || !Number.isFinite(value) ? [] : [{ labels, value }]
      })
    }
    if (name === 'histogram_quantile') throw new QueryError('this server has no histograms: ask for http_request_p95_seconds')
    if (name === 'vector') return [{ labels: {}, value: Number(this.ask(first, at)) }]
    if (name === 'absent') return this.vector(first, at).length === 0 ? [{ labels: {}, value: 1 }] : []
    if (name === 'scalar') {
      const found = this.vector(first, at)
      return found.length === 1 ? found[0]!.value : Number.NaN
    }
    if (name.startsWith('sort')) return this.vector(first, at).sort((a, b) => (name === 'sort' ? a.value - b.value : b.value - a.value))
    const by = second ? Number(this.ask(second, at)) : undefined
    return this.vector(first, at).map(({ labels: { __name__: _, ...labels }, value }) => ({ labels, value: EACH[name]!(value, by) }))
  }
  private group({ name, args, by, without }: Node & { is: 'group' }, at: number): Sample[] {
    const samples = this.vector(args.at(-1)!, at)
    const labelsOf = (labels: Labels): Labels => (without ? Object.fromEntries(Object.entries(labels).filter(([key]) => key !== '__name__' && !without.includes(key))) : Object.fromEntries((by ?? []).filter((key) => labels[key] !== undefined).map((key) => [key, labels[key]!])))
    const groups = Map.groupBy(samples, ({ labels }) => JSON.stringify(labelsOf(labels)))
    if (name in GROUPS) return [...groups].map(([key, all]) => ({ labels: JSON.parse(key) as Labels, value: GROUPS[name]!(all.map(({ value }) => value)) }))
    const n = Number(this.ask(args[0]!, at))
    if (name === 'quantile') return [...groups].map(([key, all]) => ({ labels: JSON.parse(key) as Labels, value: all.map(({ value }) => value).sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(n * all.length))]! }))
    return [...groups.values()].flatMap((all) => all.sort((a, b) => (name === 'topk' ? b.value - a.value : a.value - b.value)).slice(0, n))
  }
  private two({ op, left, right, bool, on, ignoring }: Node & { is: 'two' }, at: number): Value {
    const [a, b] = [this.ask(left, at), this.ask(right, at)]
    const keyOf = ({ __name__: _, ...labels }: Labels) => JSON.stringify(Object.entries(labels).filter(([key]) => (on ? on.includes(key) : !ignoring?.includes(key))).sort(([x], [y]) => (x < y ? -1 : 1)))
    if (op === 'or' || op === 'and' || op === 'unless') {
      if (typeof a === 'number' || typeof b === 'number') throw new QueryError(`invalid parameter "query": parse error: set operator "${op}" not allowed in binary scalar expression`)
      const [mine, theirs] = [new Set(a.map(({ labels }) => keyOf(labels))), new Set(b.map(({ labels }) => keyOf(labels)))]
      return op === 'or' ? [...a, ...b.filter(({ labels }) => !mine.has(keyOf(labels)))] : a.filter(({ labels }) => theirs.has(keyOf(labels)) === (op === 'and'))
    }
    const compares = /[=<>!]/.test(op)
    const work = (x: number, y: number): number => {
      switch (op) {
        case '+': return x + y
        case '-': return x - y
        case '*': return x * y
        case '/': return x / y
        case '%': return x % y
        case '^': return x ** y
        case '==': return Number(x === y)
        case '!=': return Number(x !== y)
        case '<': return Number(x < y)
        case '>': return Number(x > y)
        case '<=': return Number(x <= y)
        default: return Number(x >= y)
      }
    }
    if (typeof a === 'number' && typeof b === 'number') return work(a, b)
    // a comparison keeps the value of the series that fits
    const give = (labels: Labels, x: number, y: number, kept: number): Sample[] => {
      const value = work(x, y)
      const { __name__: _, ...rest } = labels
      return !compares ? [{ labels: rest, value }] : bool ? [{ labels: rest, value }] : value ? [{ labels, value: kept }] : []
    }
    if (typeof b === 'number') return (a as Sample[]).flatMap(({ labels, value }) => give(labels, value, b, value))
    if (typeof a === 'number') return b.flatMap(({ labels, value }) => give(labels, a, value, value))
    const others = new Map(b.map((sample) => [keyOf(sample.labels), sample.value]))
    return a.flatMap(({ labels, value }) => (others.has(keyOf(labels)) ? give(labels, value, others.get(keyOf(labels))!, value) : []))
  }
}
