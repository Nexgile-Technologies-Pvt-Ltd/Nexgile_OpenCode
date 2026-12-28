/** Where a person reads a part of a document in the original (KBS-6): below its heading on the page of a website, or on its page of a PDF file. */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { AboutBaseDocument } from '../store/index.ts'

type OfDocument = Partial<Pick<AboutBaseDocument, 'address' | 'source' | 'page' | 'type'>>

/** Null: nobody has said where the original is. A part without a place of its own has the address of the document. */
export function addressOfPart({ address = null, source = null, page, type }: OfDocument, place: string): string | null {
  // what a person has given as the address is taken as it is
  if (address === null || source === null) return address
  if (type === TYPES.pdf) {
    const number = /^Page (\d+)$/.exec(place)?.[1]
    return number === undefined ? address : `${address}#page=${number}`
  }
  // a heading without a name of its own stands below one that has one
  for (let path = place; path !== ''; path = path.slice(0, Math.max(0, path.lastIndexOf(' > ')))) {
    const anchor = Object.hasOwn(page?.anchors ?? {}, path) ? page!.anchors[path]! : undefined
    if (anchor === undefined) continue
    const url = new URL(address)
    url.hash = anchor
    return url.href
  }
  return address
}
