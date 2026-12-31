/** DPH-7: the address of a spec that was joined with its feature leads to the page of the feature, and to the same place in it. */
import type { SpecMovedTo } from '@nexgile/platform-client'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { detailsOf } from '../../shell/errors'
import { designDocPath, featurePath } from '../paths'

export interface SpecAddress {
  orgSlug: string
  projectKey: string
  /** The document of the spec that the address names; null: none. */
  documentKind: SpecDocKind | null
  /** What stands behind the path: a comment (`?thread=`), a place in the text (`#2.1`). */
  search: string
  hash: string
}

/** Null: the server does not say that the spec was joined with a feature. */
export function movedAddress(error: unknown, { orgSlug, projectKey, documentKind, search, hash }: SpecAddress): string | null {
  const to = detailsOf(error).movedTo as SpecMovedTo | undefined
  if (typeof to?.featureName !== 'string') return null
  if (documentKind === 'design' && to.design) return `${designDocPath(orgSlug, projectKey, to.design.name)}${search}${hash}`
  return `${featurePath(orgSlug, projectKey, to.featureName)}${search}${placeThere(hash, to.places ?? {})}`
}

/** `#2.1` is `#AC-MAT-002.1` on the page of the feature; what has the same name there, or none, stays. */
function placeThere(hash: string, places: Readonly<Record<string, string>>): string {
  let place: string
  try {
    place = decodeURIComponent(hash.slice(1))
  } catch {
    return hash
  }
  return Object.hasOwn(places, place) ? `#${encodeURIComponent(places[place]!)}` : hash
}
