/**
 * The nights that are kept, one file for each: `<run>.json.gz` in a folder, with every sentence behind its numbers. A file
 * that cannot be read costs that night alone, and is named wherever the nights are shown.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { z } from 'zod'
import { ShapeError } from '../shape.ts'
import { NUMBERS, type NumberId } from '../targets.ts'
import type { Commit, Night } from './shape.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
/** Where a machine keeps them, and the page made of them. */
export const NIGHTS_DIR = join(ROOT, 'infra', '.data', 'specs-depth', 'nights')
/** The first real numbers, and those of 30 December 2026 before the work began. They have no sentences. */
export const RESULTS_FILE = join(ROOT, 'docs', 'test-scenarios', 'depth', 'results.json')
/** So many runs stand on the page, and a workflow keeps no more */
export const KEPT = 30

const END = '.json.gz'

const Value = z.object({ n: z.number(), of: z.number().nullable(), value: z.number().nullable() })
const NightNumber = Value.extend({
  unit: z.enum(['count', 'average', 'share', 'usd', 'minutes']),
  why: z.string().optional(),
  target: z.object({ words: z.string(), met: z.boolean().nullable() }).nullable(),
  parts: z.array(Value.extend({ run: z.string(), spread: z.number().optional() })),
  kinds: z.record(z.string(), z.number()).optional(),
})
const Shape = z.object({
  format: z.literal(1),
  id: z.string().regex(/^[\w-]+$/),
  at: z.iso.datetime(),
  by: z.enum(['night', 'hand']),
  commit: z.string().min(1),
  model: z.string(),
  judge: z.string().nullable(),
  switches: z.array(z.string()),
  usd: z.number(),
  judgeUsd: z.number(),
  parts: z.array(z.object({ part: z.enum(['new', 'existing', 'change', 'page']), title: z.string(), state: z.enum(['finished', 'stopped', 'failed', 'not begun']), at: z.string().nullable(), why: z.string().nullable(), code: z.string().nullable(), made: z.string(), usd: z.number(), minutes: z.number() })),
  products: z.array(z.object({ key: z.enum(['invoice', 'shop', 'page']), pages: z.number(), requirements: z.number(), criteria: z.number(), usd: z.number(), minutes: z.number(), part: z.enum(['new', 'existing', 'change', 'page']), product: z.string() })),
  numbers: z.record(z.string(), NightNumber),
  since: z.object({ run: z.string(), commit: z.string(), count: z.number(), commits: z.array(z.object({ sha: z.string(), title: z.string(), agent: z.boolean() })) }).nullable(),
  note: z.string().optional(),
  evidence: z.object({ words: z.array(z.string()), rows: z.record(z.string(), z.array(z.array(z.number()).min(9).max(10))) }).optional(),
})

/** A night from what JSON says. A number that this program does not know (any more) is left out. */
export function parseNight(value: unknown): Night {
  const read = Shape.safeParse(value)
  if (!read.success) {
    const [first] = read.error.issues
    throw new ShapeError(`${first!.path.join('.') || 'the file'}: ${first!.message}`)
  }
  const { numbers, ...night } = read.data
  return { ...night, numbers: Object.fromEntries(Object.entries(numbers).filter(([id]) => Object.hasOwn(NUMBERS, id))) as Partial<Record<NumberId, never>> } as Night
}

export interface Nights {
  /** The oldest first */
  nights: Night[]
  /** Files that nobody can read, with why */
  broken: Array<{ file: string; why: string }>
}

const byTime = (a: Night, b: Night) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1)

export function readNights(dir: string = NIGHTS_DIR): Nights {
  const out: Nights = { nights: [], broken: [] }
  if (!existsSync(dir)) return out
  for (const file of readdirSync(dir).filter((f) => f.endsWith(END) || f.endsWith('.json')).toSorted()) {
    try {
      const bytes = readFileSync(join(dir, file))
      out.nights.push(parseNight(JSON.parse((file.endsWith(END) ? gunzipSync(bytes) : bytes).toString('utf8'))))
    } catch (error) {
      out.broken.push({ file, why: error instanceof ShapeError ? error.message : 'it is no whole file' })
    }
  }
  out.nights.sort(byTime)
  return out
}

/** Writes one night, and takes away the oldest ones above {@link KEPT}. A file that cannot be read stays: somebody has to look at it. */
export function keepNight(night: Night, dir: string = NIGHTS_DIR): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${night.id}${END}`)
  writeFileSync(`${file}.new`, gzipSync(JSON.stringify(night)))
  renameSync(`${file}.new`, file)
  for (const old of readNights(dir).nights.slice(0, -KEPT)) rmSync(join(dir, `${old.id}${END}`), { force: true })
  return file
}

/** The nights that were written down in the repository. */
export function readResults(file: string = RESULTS_FILE): Night[] {
  if (!existsSync(file)) return []
  const value = JSON.parse(readFileSync(file, 'utf8')) as { nights?: unknown[] }
  return (value.nights ?? []).map(parseNight).sort(byTime)
}

export const withoutSentences = ({ evidence: _evidence, ...night }: Night): Night => night

// ── what went into the program between two runs ────────────────────────────

/** Where the agent of Specs is told what to do, gets its tools, and is read. */
export const OF_THE_AGENT = [
  'packages/spec-model/src/skills',
  'apps/platform-api/src/specs/agent-chat',
  'apps/platform-api/src/specs/recovery',
  'apps/platform-api/src/specs/rule-verdicts',
  'packages/platform-client/src/mcp-tools.ts',
  'packages/session-mcp-server',
  'packages/shared/src/agent',
  'apps/cloud-runner/src',
]
const COMMITS = 200

type Git = (args: readonly string[]) => string | null
const git: Git = (args) => {
  const done = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
  return done.status === 0 ? done.stdout : null
}

/** The commits after `from` up to `to`, the newest first. Null when git does not have one of them (a shallow copy). */
export function commitsBetween(from: string, to: string, ask: Git = git): { count: number; commits: Commit[] } | null {
  if (from === to) return { count: 0, commits: [] }
  const range = `${from}..${to}`
  const all = ask(['log', '--format=%h%x09%s', range])
  if (all === null) return null
  const lines = all.split('\n').filter(Boolean)
  const agent = new Set((ask(['log', '--format=%h', range, '--', ...OF_THE_AGENT]) ?? '').split('\n').filter(Boolean))
  const commits = lines.map((l): Commit => {
    const [sha, ...title] = l.split('\t') as [string, ...string[]]
    return { sha, title: title.join(' '), agent: agent.has(sha) }
  })
  // those that touch the agent are read first, so they are never the ones that are cut
  const shown = commits.length <= COMMITS ? commits : [...commits.filter((c) => c.agent), ...commits.filter((c) => !c.agent)].slice(0, COMMITS)
  return { count: commits.length, commits: shown }
}
