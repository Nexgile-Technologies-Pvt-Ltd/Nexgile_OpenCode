/**
 * AUTO-2.2: in development only (`NEXGILE_ENV=development`, deps.ts), the Recommended catalogue is the entries the app
 * ships plus the entries of the JSON files in `infra/.data/dev-recommended-automations/` (one entry a file, in the
 * format of `@nexgile/spec-model/automations/recommended`). A browser test or a developer can so show, add and update
 * an entry before the stories that ship the real ones land (SYNC-1.2, SYNC-2.2): write a file, and raise its `version`
 * to see **Update available**.
 *
 * The folder is read again whenever its files change (their names, sizes and modification times), so a change shows at
 * the next request. At most 20 files are read, in name order. A file that does not parse, an entry the API's schemas
 * refuse, one whose id the app or an earlier file has, or one the catalogue's own checks refuse is left out, with a
 * warning in the log. No folder: the shipped entries alone. Staging and production never read it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { catalogueProblems, entryNeedsRepository, RECOMMENDED_ENTRY_ID, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import type { Logger } from '../observability/logger.ts'
import { entryCreateBody, SHIPPED_CATALOGUE, type RecommendedCatalogue } from './recommended-catalogue.ts'

/** `infra/.data/dev-recommended-automations/` of this checkout (git ignores `infra/.data/`). */
export const DEV_RECOMMENDED_DIR = resolve(import.meta.dir, '../../../../infra/.data/dev-recommended-automations')

/** The most files the folder may hold that are read. */
export const DEV_RECOMMENDED_MAX_FILES = 20

/** Only to check a code push entry against the create schema: no repository has this id. */
const SAMPLE_REPOSITORY_ID = '00000000-0000-7000-8000-000000000000'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What is wrong with a development entry beside the entries before it (null: nothing). Pure. */
export function devEntryProblem(value: unknown, before: readonly RecommendedAutomationEntry[]): string | null {
  if (!isObject(value)) return 'not a JSON object'
  const e = value
  if (typeof e.id !== 'string' || !RECOMMENDED_ENTRY_ID.test(e.id)) return 'id: lower-case words joined by dashes'
  if (typeof e.version !== 'number' || typeof e.name !== 'string' || typeof e.description !== 'string' || typeof e.instructions !== 'string') {
    return 'version, name, description and instructions are required'
  }
  if (e.skill !== null && typeof e.skill !== 'string') return 'skill: a skill name or null'
  if (!isObject(e.trigger) || typeof e.trigger.type !== 'string') return 'trigger: an object with a type'
  if (!isObject(e.tools)) return 'tools: an object'
  if (e.restrictions !== undefined && !isObject(e.restrictions)) return 'restrictions: an object'
  const entry = e as unknown as RecommendedAutomationEntry
  const problems = catalogueProblems([...before, entry])
  if (problems.length > 0) return problems.join('; ')
  try {
    entryCreateBody(entry, entryNeedsRepository(entry) ? SAMPLE_REPOSITORY_ID : null)
  } catch (err) {
    return `the API refuses it: ${err instanceof Error ? err.message.slice(0, 500) : 'invalid'}`
  }
  return null
}

/** The shipped catalogue plus the folder's entries, read again when its files change. */
export function devRecommendedCatalogue(dir: string, log: Pick<Logger, 'warn'>, shipped: RecommendedCatalogue = SHIPPED_CATALOGUE): RecommendedCatalogue {
  let seen = ''
  let current: readonly RecommendedAutomationEntry[] = shipped.entries
  const read = (): readonly RecommendedAutomationEntry[] => {
    let names: string[]
    try {
      names = readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort()
        .slice(0, DEV_RECOMMENDED_MAX_FILES)
    } catch {
      names = []
    }
    const stamp = names
      .map((n) => {
        try {
          const s = statSync(join(dir, n))
          return `${n}:${s.size}:${s.mtimeMs}`
        } catch {
          return `${n}:gone`
        }
      })
      .join('|')
    if (stamp === seen) return current
    const entries = [...shipped.entries]
    for (const name of names) {
      let value: unknown
      try {
        value = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      } catch {
        log.warn('A development recommended automation was left out', { event: 'automations.dev_recommended_skipped', file: name, reason: 'not JSON' })
        continue
      }
      const problem = devEntryProblem(value, entries)
      if (problem) {
        log.warn('A development recommended automation was left out', { event: 'automations.dev_recommended_skipped', file: name, reason: problem })
        continue
      }
      entries.push(Object.freeze(value as RecommendedAutomationEntry))
    }
    seen = stamp
    current = Object.freeze(entries)
    return current
  }
  return {
    get entries() {
      return read()
    },
    skillShips: (name) => shipped.skillShips(name),
  }
}
