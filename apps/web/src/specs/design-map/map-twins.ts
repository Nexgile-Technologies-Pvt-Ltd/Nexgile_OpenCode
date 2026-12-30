/**
 * Two boxes of one name on the map, in its list and in the tree beside it: whoever draws an arrow or opens one sees which is which, by the
 * short name of its document as in the tree of the documents ("Checkout service" and "Checkout service (…-2)"). So are two features and
 * two documents. It is done once, as the map is read, so that all that shows a name shows the same one.
 */
import type { DesignMap, DesignMapBox, DesignMapDocument } from '@nexgile/platform-client'
import { tellTwins } from '../by-name'
import { restOfName } from '../contents/names-apart'

interface ToldBox extends DesignMapBox {
  /** The name as it is written, where `name` says more. */
  ownName?: string
}

/** The name of a box as it is written: what a form changes. */
export const ownNameOf = (box: DesignMapBox): string => (box as ToldBox).ownName ?? box.name

const shortNameOf = (doc: DesignMapDocument | undefined): string => doc?.name ?? doc?.spec ?? ''

/** The names of those of `entries` that share one, by what is shown for them. */
function told<T>(entries: readonly T[], nameOf: (entry: T) => string, shortOf: (entry: T) => string, keyOf: (entry: T) => string): ReadonlyMap<T, string> {
  return new Map([...tellTwins(entries, nameOf, [shortOf], keyOf)].map(([entry, short]) => [entry, short === '' ? nameOf(entry) : nameOf(entry) + restOfName(nameOf(entry), short)]))
}

const documentsTold = (documents: readonly DesignMapDocument[]): ReadonlyMap<DesignMapDocument, string> => told(documents, (doc) => doc.title, shortNameOf, (doc) => doc.id)

export function twinsApart(map: DesignMap): DesignMap {
  const boxes = told(map.boxes, (box) => box.name, (box) => shortNameOf(box.documents[0]) || (box.component ?? '').toLowerCase(), (box) => box.id)
  const features = told(map.features, (one) => one.feature, (one) => shortNameOf(one.document), (one) => one.document.id)
  const [documents, others, decisions] = [map.documents, map.others, map.decisions.map((one) => one.document)].map(documentsTold) as [ReadonlyMap<DesignMapDocument, string>, ReadonlyMap<DesignMapDocument, string>, ReadonlyMap<DesignMapDocument, string>]
  if (boxes.size + features.size + documents.size + others.size + decisions.size === 0) return map
  const named = (names: ReadonlyMap<DesignMapDocument, string>) => (doc: DesignMapDocument) => (names.has(doc) ? { ...doc, title: names.get(doc)! } : doc)
  return {
    ...map,
    boxes: map.boxes.map((box): ToldBox => (boxes.has(box) ? { ...box, name: boxes.get(box)!, ownName: box.name } : box)),
    features: map.features.map((one) => (features.has(one) ? { ...one, feature: features.get(one)! } : one)),
    documents: map.documents.map(named(documents)),
    others: map.others.map(named(others)),
    decisions: map.decisions.map((one) => ({ ...one, document: named(decisions)(one.document) })),
  }
}
