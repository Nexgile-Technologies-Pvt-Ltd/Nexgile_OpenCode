/**
 * A version's own address (#1319): the page of its document with `?docVersion=<id>`, which the History tab copies. The
 * page opens the version in place of the editor, as a click on its row does. Once the person looks at something else
 * (another version, a comparison, the current text), the address no longer names it, so a reload does not go back to it.
 * With `&since=1` it is what changed since that version (PGE-6: a design is older than its requirements).
 */
import { useEffect } from 'react'
import { useShellSearch } from '../../shell/router'
import { asksForChanges, docVersionOf, documentAddress, docVersionHref } from '../paths'
import { onVersionView, setVersionView, type VersionView } from './store'

/** The address to send: absolute, from the page the person is on. */
export const versionLink = (location: Pick<Location, 'origin' | 'pathname'>, kind: string, versionId: string): string => docVersionHref(documentAddress(location, kind), versionId)

function leaveAddress(): void {
  const url = new URL(window.location.href)
  url.searchParams.delete('docVersion')
  url.searchParams.delete('since')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** Shows the version `search` names; returns what stops following it. */
export function followVersionLink(documentId: string, search: string, leave: () => void = leaveAddress): () => void {
  const linked = docVersionOf(search)
  if (linked === null) return () => {}
  const shown: VersionView = asksForChanges(search) ? { kind: 'compare', from: linked, to: 'current' } : { kind: 'preview', versionId: linked }
  setVersionView(documentId, shown)
  const stop = onVersionView(documentId, (view) => {
    if (JSON.stringify(view) === JSON.stringify(shown)) return
    stop()
    leave()
  })
  return stop
}

/**
 * Whether an address is that of the document of `kind`: it changes before the page does, and a design that sees the version of its
 * requirements there would ask for what is not its own (WLK-3).
 */
export const isAddressOf = (location: Pick<Location, 'origin' | 'pathname'>, kind: string): boolean =>
  documentAddress(location, kind).startsWith(`${location.origin}${location.pathname.replace(/\/$/, '')}`)

export function useLinkedVersion(documentId: string, kind: string): void {
  const search = useShellSearch()
  useEffect(() => (isAddressOf(window.location, kind) ? followVersionLink(documentId, search) : undefined), [documentId, kind, search])
}
