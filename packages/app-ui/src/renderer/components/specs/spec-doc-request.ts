/**
 * `/spec view <name> <file>` (MSH-09): which document the spec's page should show. The route names
 * only the spec, so the request waits here for the page: a page that opens takes it when it mounts,
 * and one already open hears the event.
 */

import type { SpecDocKind } from '@nexgile/shared/specs/types'

export const SPEC_DOC_REQUEST_EVENT = 'nexgile:spec-doc-request'

let pending: { specName: string; kind: SpecDocKind } | null = null

/** Ask the spec's page to show `kind` (call before navigating to it). */
export function requestSpecDoc(specName: string, kind: SpecDocKind): void {
  pending = { specName, kind }
  window.dispatchEvent(new CustomEvent(SPEC_DOC_REQUEST_EVENT, { detail: { specName, kind } }))
}

/** The document asked for this spec, once (the page calls it when it mounts or hears the event). */
export function takeSpecDocRequest(specName: string): SpecDocKind | null {
  if (!pending || pending.specName !== specName) return null
  const { kind } = pending
  pending = null
  return kind
}
