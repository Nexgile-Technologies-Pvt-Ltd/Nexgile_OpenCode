/**
 * DGN-2: which pages of the system's design a long run writes beside its features (docs/specs/recovery-runs.md#the-pages-of-the-design), from the map
 * that it drew: one for each part that runs and one for each piece that parts share, once in a run whatever repositories show it, and one overview.
 *
 * - A store and a system of others have no page of their own: the parts that use them say what for, and the overview names them.
 * - A part that the agent concluded without a folder or a file has nothing to be read, so the overview alone names it.
 * - Where nothing runs there is no system to describe, and no page: a library has its features.
 *
 * Pure.
 */
import { nextFreeSpecName } from '@nexgile/spec-model/spec-names'
import type { RecoveryPath } from '@nexgile/platform-client'
import type { DesignPageKind } from '@nexgile/spec-model/design-pages'
import { projectDocNameOf } from '@nexgile/spec-model/project-docs'
import { RUN_MAP_LIMITS, type RunMap, type RunMapPart } from './run-map.ts'

/** What stands in `page_key` of the overview; the key of a part has letters and digits alone (`nameKey`). */
export const OVERVIEW_KEY = '*overview*'

export interface RunPage {
  kind: DesignPageKind
  key: string
  /** The part's name on the map; null for the overview, whose title is the document's. */
  title: string | null
  /** The repository that most of its code is in. */
  repository: string
  paths: RecoveryPath[]
}

const runs = (p: Pick<RunMapPart, 'kind'>) => p.kind === 'application' || p.kind === 'service' || p.kind === 'job'
/** A folder of the plan ends with `/`; a job of a database or a scheduler is one file. */
const placeOf = (path: string) => (path === '' ? '/' : /\/[^/]*\.[A-Za-z0-9]{1,8}$|^[^/]*\.[A-Za-z0-9]{1,8}$/.test(path) ? path : `${path}/`)
const PLACES = 20
const NAME_CHARS = 200

/** The repository named most often, the first of them that are named as often. */
function mostOf(names: readonly string[]): string {
  const count = Map.groupBy(names, (n) => n)
  return [...count].reduce((best, now) => (now[1].length > best[1].length ? now : best))[0]
}

function pageOf(part: RunMapPart): RunPage {
  const repository = mostOf(part.code.map((c) => c.repository))
  const places = part.code.slice(0, PLACES).map((c) => (c.repository === repository ? placeOf(c.path) : `${c.repository}//${c.path === '' ? '' : placeOf(c.path)}`))
  return { kind: part.kind === 'piece' ? 'piece' : 'part', key: part.key, title: [...part.name].slice(0, NAME_CHARS).join(''), repository, paths: [...new Set(places)].map((path) => ({ path, files: 0 })) }
}

/**
 * The pages for a map, in the order in which they are written: the parts that run, the pieces, the overview, which says something of all of them.
 * `repositories`: those that the run writes about (null: all); a part that is only in others has no page in this run. `left`: parts that had no
 * room any more.
 */
export function pagesOf(map: Pick<RunMap, 'parts'>, repositories: readonly string[] | null = null): { pages: RunPage[]; left: number } {
  const own = repositories && new Set(repositories.map((r) => r.toLowerCase()))
  const running = map.parts.filter(runs)
  const withCode = map.parts.flatMap((p) => {
    if (!runs(p) && p.kind !== 'piece') return []
    const code = own ? p.code.filter((c) => own.has(c.repository.toLowerCase())) : p.code
    return code.length === 0 ? [] : [{ ...p, code }]
  })
  if (running.length === 0 || withCode.length === 0) return { pages: [], left: 0 }
  const parts = [...withCode.filter(runs), ...withCode.filter((p) => p.kind === 'piece')].map(pageOf)
  const kept = parts.slice(0, RUN_MAP_LIMITS.pages - 1)
  return { pages: [...kept, { kind: 'overview', key: OVERVIEW_KEY, title: null, repository: mostOf(kept.map((p) => p.repository)), paths: [{ path: '/', files: 0 }] }], left: parts.length - kept.length }
}

const SUFFIX: Record<DesignPageKind, string> = { overview: 'overview', part: 'part', piece: 'piece' }
/**
 * The file name of a new page: with a word of its own, so that a part and the feature that is called the same have two names. `isTaken`: a document
 * of the project has it, or another page.
 */
export function newPageName(page: Pick<RunPage, 'kind' | 'title'>, isTaken: (name: string) => boolean): string {
  if (page.kind === 'overview') return nextFreeSpecName('system-overview', isTaken)
  const slug = projectDocNameOf(page.title ?? '')
  return nextFreeSpecName(slug === null ? `system-${SUFFIX[page.kind]}` : `${slug.slice(0, 56).replace(/-+$/, '')}-${SUFFIX[page.kind]}`, isTaken)
}
