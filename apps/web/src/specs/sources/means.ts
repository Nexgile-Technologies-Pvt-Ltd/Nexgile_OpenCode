/**
 * #2547: a day or an amount in the passage of a source that can be read in two ways ("03/04/2027"), and the place of the open document that says one
 * of the two: for the checks, and for the person who says which one is meant (docs/specs/sources.md#when-a-passage-can-be-read-in-two-ways).
 */
import type { RequirementSource } from '@nexgile/platform-client'
import type { SourceWithValues } from '@nexgile/spec-model/source-readings'
import { flagsStore } from '../../shell/flags'
import { groupSources, isSource } from './model'
import { sourcesStoreFor, type SourcesClient, type SourcesSnapshot, type SourcesStore } from './store'

export type SourceValueOfTwo = NonNullable<RequirementSource['twoWays']>['values'][number]

/** The sources with such values, each at the place where it stands in the text on the screen. */
export function sourceValuesIn(snapshot: Pick<SourcesSnapshot, 'status' | 'active' | 'anchors' | 'places'>): SourceWithValues[] {
  if (snapshot.status !== 'ready') return []
  const sources = snapshot.active.filter((source) => source.twoWays && isSource(source))
  return groupSources(sources, snapshot.anchors ? snapshot.places : null, snapshot.anchors ?? []).flatMap(({ anchor, sources: here }) =>
    here.map(({ id, name, twoWays }) => ({
      sourceId: id,
      anchor,
      name: name ?? '',
      values: twoWays!.values.map(({ kind, written, readings, values, meant, like }) => ({ kind, written, readings, values, ...(meant === undefined ? {} : { meant: meant === values[0] ? (0 as const) : (1 as const) }), ...(like === undefined ? {} : { like }) })),
    })),
  )
}

/** For the checks: `values` answers them as they are now; `changed` is called when they are others. */
export function followSourceValues(client: SourcesClient, { orgId, documentId, kind, part }: { orgId: string; documentId: string; kind: string; part?: boolean }, changed: () => void): { values(): SourceWithValues[]; stop(): void } | null {
  if (kind === 'skill' || part || !flagsStore.isOn(orgId, 'specs.requirement_sources')) return null
  const store = sourcesStoreFor(client, orgId, documentId)
  const values = () => sourceValuesIn(store.snapshot())
  let last = JSON.stringify(values())
  const stop = store.subscribe(() => {
    const now = JSON.stringify(values())
    if (now === last) return
    last = now
    changed()
  })
  return { values, stop }
}

/** Says which of the two is meant; the other sources that quote the same file have the answer as well, so they are read again. */
export async function saySourceMeans(client: SourcesClient, store: SourcesStore, source: Pick<RequirementSource, 'id'>, { written, values, meant }: SourceValueOfTwo, which: 0 | 1): Promise<void> {
  const { orgId, documentId } = store
  try {
    store.put(await client.call('specs.sources.confirm', { params: { orgId, documentId, sourceId: source.id }, body: { reading: { written, value: values[which], ...(meant === undefined ? {} : { instead: meant }) } } }))
  } finally {
    void store.refresh()
  }
}

/** Whether an answer about `of` is the first for its file, and there are other values of the same kind in it: they have it too (`meantLike`). */
export function settlesOthers(sources: readonly RequirementSource[], { kind, fileId, fileVersion }: Pick<RequirementSource, 'kind' | 'fileId' | 'fileVersion'>, of: SourceValueOfTwo): boolean {
  if (kind !== 'knowledge' || fileId === null) return false
  const others = sources.flatMap((one) => (one.fileId === fileId && one.fileVersion === fileVersion ? (one.twoWays?.values ?? []) : [])).filter((one) => one.kind === of.kind && one.written !== of.written)
  return others.length > 0 && others.every(({ meant }) => meant === undefined)
}

/**
 * Somebody chose on the page which of two a value is (`copiedFrom` of its finding): the sources that say it in the same way are not asked about it once more.
 * One that cannot be told keeps its question.
 */
export async function sayOfCopied(client: SourcesClient, store: SourcesStore, sourceIds: readonly string[], written: string, which: 0 | 1): Promise<void> {
  for (const id of sourceIds) {
    const source = store.snapshot().active.find((one) => one.id === id)
    const value = source?.twoWays?.values.find((one) => one.written === written && one.meant === undefined)
    if (source && value) await saySourceMeans(client, store, source, value, which).catch(() => {})
  }
}
