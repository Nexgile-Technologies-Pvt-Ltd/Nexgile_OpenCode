/**
 * PAS-1: what an agent is shown of the pieces of work that wait, and of the project's features: the words of the history, the
 * places in the code, and whose code these are. Pure, but for the reading of the rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { FeatureToName, WorkToRead } from '@nexgile/spec-model/past-work'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { keptFeatures } from '../recovery/cut.ts'
import { readFeatures } from '../recovery/tree-store.ts'
import { takesBack } from './join.ts'
import { saysNothing } from './sources.ts'
import { featureCode, latestTreeOf, type WaitingSource } from './store.ts'

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** The values that come most often first. */
const byCount = (values: readonly string[]): string[] => [...Map.groupBy(values, (v) => v)].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1)).map(([v]) => v)

export interface KnownFeature extends FeatureToName {
  /** The feature's document; of one that is only agreed, its place in the tree of the run. */
  id: string
  name: string
}

export const low = (s: string) => s.trim().toLowerCase()

interface AgreedFeature {
  id: string
  title: string
  above: string | null
  code: Array<{ documentId: string; connectionId: string | null; path: string }>
}

/**
 * The features that somebody agreed to in the tree of the newest run, and whose pages nobody accepted yet: right after a run a project has no other
 * ones. Work that is put under such a name goes to its feature as soon as there is one (`linkFeature`).
 */
export async function agreedFeatures(tx: OrgTx, projectId: string, there: ReadonlySet<string>): Promise<AgreedFeature[]> {
  const runId = await latestTreeOf(tx, projectId)
  if (runId === null) return []
  const tree = keptFeatures(await readFeatures(tx, runId))
  const names = new Map(tree.map((f) => [f.id, f.name]))
  return tree
    .filter((f) => f.approvedAt !== null && f.documentId === null && !f.later && !there.has(low(f.name)))
    .map((f) => {
      const own = f.places.filter((p) => !p.alsoRead)
      return {
        id: f.id,
        title: f.name,
        above: f.parentId === null ? null : (names.get(f.parentId) ?? null),
        code: (own.length > 0 ? own : f.places).map((p) => ({ documentId: f.id, connectionId: p.repositoryId ?? null, path: p.path.replace(/\/?\*$/, '') })),
      }
    })
}

export class Features {
  readonly list: KnownFeature[]
  /** Features by the places of their code: `connection path`, and ` path` where a document does not say in which repository. */
  private readonly byPlace = new Map<string, Set<string>>()

  constructor(features: ReadonlyArray<{ id: string; title: string; above: string | null }>, code: ReadonlyArray<{ documentId: string; connectionId: string | null; path: string }>) {
    const of = Map.groupBy(code, (c) => c.documentId)
    this.list = features.map((f, i) => {
      const key = `F${i + 1}`
      const places = (of.get(f.id) ?? []).map((c) => ({ ...c, path: c.path.replace(/^\/+|\/+$/g, '') })).filter((c) => c.path !== '')
      for (const { connectionId, path } of places) {
        const place = `${connectionId ?? ''} ${path}`
        const known = this.byPlace.get(place)
        if (known) known.add(key)
        else this.byPlace.set(place, new Set([key]))
      }
      const folders = byCount(places.map((c) => (/\.[a-z0-9]{1,8}$/i.test(c.path) ? folderOf(c.path) : c.path)).filter((p) => p !== ''))
      return { id: f.id, key, name: f.title, title: f.above === null ? f.title : `${f.title} (part of ${f.above})`, places: folders.slice(0, 4) }
    })
  }

  /** The features whose code these files are, the ones with the most first: by the file itself, or by the nearest folder that a feature names. */
  near(files: ReadonlyArray<{ connectionId: string | null; path: string }>): string[] {
    const found: string[] = []
    for (const { connectionId, path } of files) {
      for (let at = path; at !== ''; at = folderOf(at)) {
        const keys = [...(this.byPlace.get(`${connectionId ?? ''} ${at}`) ?? []), ...(connectionId === null ? [] : (this.byPlace.get(` ${at}`) ?? []))]
        if (keys.length === 0) continue
        found.push(...keys)
        break
      }
    }
    return byCount(found).slice(0, 3)
  }

  static async of(tx: OrgTx, projectId: string): Promise<Features> {
    const arranged = arrangeFeatures(await liveFeatures(tx, projectId))
    const titles = new Map(arranged.map((f) => [f.id, f.title]))
    const agreed = await agreedFeatures(tx, projectId, new Set(arranged.map((f) => low(f.title))))
    return new Features(
      [...arranged.map((f) => ({ id: f.id, title: f.title, above: f.treeParentId === null ? null : (titles.get(f.treeParentId) ?? null) })), ...agreed],
      [...(await featureCode(tx, projectId)), ...agreed.flatMap((f) => f.code)],
    )
  }
}

/** Where a piece of work changed something: its files, or the folders of them when there are many. */
function placesOf(files: readonly string[]): string[] {
  const own = [...new Set(files)]
  if (own.length <= 4) return own
  return byCount(own.map((f) => folderOf(f) || f)).slice(0, 4)
}

/**
 * The parts of a piece of work that say what it is: not the "wip" that was joined with it, and not that it was taken back once,
 * where it was made again: it is there today.
 */
function speaking<S extends Pick<WaitingSource, 'title'>>(parts: readonly S[]): readonly S[] {
  const say = parts.filter((s) => !saysNothing(s.title) && !takesBack(s.title))
  return say.length > 0 ? say : parts
}

/** The pieces of work as an agent reads them, the oldest first, and which one each key means. */
export function worksToRead(sources: readonly WaitingSource[], features: Features): { works: WorkToRead[]; bundles: Map<string, string> } {
  const bundles = [...Map.groupBy(sources, (s) => s.bundle)].map(([bundle, of]) => ({ bundle, of, at: Math.min(...of.map((s) => s.at.getTime())) })).sort((a, b) => a.at - b.at || (a.bundle < b.bundle ? -1 : 1))
  const keys = new Map<string, string>()
  const works = bundles.map(({ bundle, of, at }, i): WorkToRead => {
    const key = `W${i + 1}`
    keys.set(key, bundle)
    const merged = of.filter((s) => s.kind !== 'ticket')
    const told = speaking(merged.length > 0 ? merged : of)
    const files = merged.flatMap((s) => s.files.map((path) => ({ connectionId: s.connectionId, path })))
    return {
      key,
      day: new Date(at).toISOString().slice(0, 10),
      titles: [...new Set(told.map((s) => s.title).filter(Boolean))].slice(0, 6),
      note: [...told, ...of.filter((s) => s.kind === 'ticket')].find((s) => s.note !== '')?.note ?? '',
      tickets: merged.length > 0 ? [...new Set(of.filter((s) => s.kind === 'ticket').map((s) => s.title))].slice(0, 2) : [],
      places: placesOf(files.map((f) => f.path)),
      near: features.near(files),
    }
  })
  return { works, bundles: keys }
}
