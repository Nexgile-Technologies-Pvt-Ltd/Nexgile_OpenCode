/** Made-up code and a small set of made-up open projects for the tests of the check of public code (SCN-7), also for those in the browser. */
import { type OpenProject, writeSet } from '@nexgile/shared/public-code/compare'
import { languageOf, printsOf, tokensOf } from '@nexgile/shared/public-code/fingerprints'

/** Code that was made up for these tests: long enough to be a passage. */
export const WAITING_LINE = `export class WaitingLine {
  constructor(size) {
    this.size = size
    this.items = new Array(size)
    this.head = 0
    this.count = 0
  }
  push(item) {
    if (this.count === this.size) throw new Error('full')
    const at = (this.head + this.count) % this.size
    this.items[at] = item
    this.count += 1
    return this.count
  }
  take() {
    if (this.count === 0) return undefined
    const item = this.items[this.head]
    this.items[this.head] = undefined
    this.head = (this.head + 1) % this.size
    this.count -= 1
    return item
  }
  drain(work) {
    let done = 0
    while (this.count > 0 && done < this.size) {
      work(this.take(), done)
      done += 1
    }
    return done
  }
}
`
export const READ_PAIRS = `export function readPairs(text, options = {}) {
  const pairs = {}
  const sign = options.sign || '='
  for (const part of text.split(options.between || '&')) {
    const at = part.indexOf(sign)
    const key = at < 0 ? part : part.slice(0, at)
    const value = at < 0 ? '' : part.slice(at + 1)
    if (!key && !options.keepsEmpty) continue
    if (Object.hasOwn(pairs, key)) {
      if (Array.isArray(pairs[key])) pairs[key].push(value)
      else pairs[key] = [pairs[key], value]
    } else pairs[key] = value
  }
  return pairs
}
`
/** What only the outside service knows. */
export const SPREAD = `export function spread(tasks, width, onDone) {
  const waiting = tasks.map((task, place) => ({ task, place }))
  const results = new Array(tasks.length)
  let running = 0
  return new Promise((finish, fail) => {
    const next = () => {
      if (waiting.length === 0 && running === 0) return finish(results)
      while (running < width && waiting.length > 0) {
        const { task, place } = waiting.shift()
        running += 1
        Promise.resolve(task()).then((result) => {
          results[place] = result
          running -= 1
          if (onDone) onDone(place, result)
          next()
        }, fail)
      }
    }
    next()
  })
}
`
export const OWN = `export async function openOrders(db, { shopId, since, limit = 50 }) {
  const { rows } = await db.query('select id, total, placed_at from orders where shop_id = $1 and placed_at > $2 and state = $3 order by placed_at limit $4', [shopId, since, 'open', limit])
  return rows.map((row) => ({ id: row.id, total: Number(row.total), placedAt: new Date(row.placed_at) }))
}
export function sumOf(orders) {
  let sum = 0
  for (const { total } of orders) sum += total
  return Math.round(sum * 100) / 100
}
export const isLate = (order, now = Date.now()) => now - order.placedAt.getTime() > 48 * 3_600_000
`

const project = (name: string, licence: string): OpenProject => ({ name, version: '2.1.0', from: 'npm', licence, url: `https://${name}.example.test` })
export const PROJECTS = { line: project('waiting-line', 'GPL-3.0-only'), pairs: project('read-pairs', 'MIT') } as const
export const USUAL_SET = [{ project: PROJECTS.line, path: 'lib/waiting-line.js', text: WAITING_LINE }, { project: PROJECTS.pairs, path: 'index.js', text: READ_PAIRS }]

/** A set with these files of these projects. */
export function setOf(files: ReadonlyArray<{ project: OpenProject; path: string; text: string }>, made = '2026-12-01'): Uint8Array {
  const projects = [...new Set(files.map((f) => f.project))]
  const rows = files.flatMap(({ path, text }, file) => {
    const p = printsOf(tokensOf(text, languageOf(path)!))
    return Array.from(p.hash, (hash, i) => ({ hash, file, from: p.from[i]!, more: Math.min(255, p.to[i]! - p.from[i]!) }))
  }).sort((a, b) => a.hash - b.hash || a.file - b.file)
  return writeSet({ made, projects, files: files.map((f): [number, string] => [projects.indexOf(f.project), f.path]) }, {
    hash: Float64Array.from(rows, (r) => r.hash), file: Uint32Array.from(rows, (r) => r.file), from: Uint32Array.from(rows, (r) => r.from), more: Uint8Array.from(rows, (r) => r.more),
  })
}
