/** SRC-10 (#913): an original as a list of the relay names it. A text that is longer than the protocol takes is cut, and never the whole list refused for it. */
import type { RelayItem } from '@nexgile/platform-client/schemas/relay'
import type { SourceItem } from '../../platform-api/src/knowledge/connectors/connector.ts'

const cut = (text: string, max: number): string => text.slice(0, max).toWellFormed()
const cutOrNull = (text: string | null | undefined, max: number): string | null => (text ? cut(text, max) : null)

/** The names of a page's labels. */
export const labelsJson = (labels: SourceItem['labels']): { labels?: string[] } => (labels === undefined ? {} : { labels: labels.slice(0, 500).map((l) => cut(l.name, 255)) })

export function itemJson(item: SourceItem, links: boolean): RelayItem {
  return {
    externalId: item.externalId,
    name: cut(item.name, 1000),
    folderPath: (item.folderPath ?? []).slice(0, 200).map((f) => cut(f, 1000)),
    url: links && item.url && item.url.length <= 4000 ? item.url : null,
    version: item.version === null ? null : cut(item.version, 200),
    contentType: cut(item.contentType, 255),
    sizeBytes: item.sizeBytes === null ? null : Math.max(0, Math.trunc(item.sizeBytes)),
    ...(item.modifiedAt === undefined ? {} : { modifiedAt: item.modifiedAt?.toISOString() ?? null }),
    ...(item.attachedTo === undefined ? {} : { attachedTo: item.attachedTo }),
    ...(item.modifiedBy === undefined ? {} : { modifiedBy: cutOrNull(item.modifiedBy, 500) }),
    ...(item.stateWords === undefined ? {} : { stateWords: item.stateWords.slice(0, 50).map((w) => cut(w, 500)) }),
    ...labelsJson(item.labels),
    ...(item.owner === undefined ? {} : { owner: cutOrNull(item.owner?.name, 500) }),
    ...(item.leftOut ? { leftOut: item.leftOut } : {}),
  }
}
