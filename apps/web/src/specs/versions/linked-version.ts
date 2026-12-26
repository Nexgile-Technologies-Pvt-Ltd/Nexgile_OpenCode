/**
 * A version's own address (#1319): the page of its document with `?docVersion=<id>`, which the History tab copies. The
 * page opens the version in place of the editor, as a click on its row does. Once the person looks at something else
 * (another version, a comparison, the current text), the address no longer names it, so a reload does not go back to it.
 */
import { useEffect } from 'react'
import { useShellSearch } from '../../shell/router'
import { docVersionOf, documentAddress, docVersionHref } from '../paths'
import { onVersionView, setVersionView } from './store'

/** The address to send: absolute, from the page the person is on. */
export const versionLink = (location: Pick<Location, 'origin' | 'pathname'>, kind: string, versionId: string): string => docVersionHref(documentAddress(location, kind), versionId)

function leaveAddress(): void {
  const url = new URL(window.location.href)
  url.searchParams.delete('docVersion')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** Shows the version `search` names; returns what stops following it. */
export function followVersionLink(documentId: string, search: string, leave: () => void = leaveAddress): () => void {
  const linked = docVersionOf(search)
  if (linked === null) return () => {}
  setVersionView(documentId, { kind: 'preview', versionId: linked })
  const stop = onVersionView(documentId, (view) => {
    if (view.kind === 'preview' && view.versionId === linked) return
    stop()
    leave()
  })
  return stop
}

export function useLinkedVersion(documentId: string): void {
  const search = useShellSearch()
  useEffect(() => followVersionLink(documentId, search), [documentId, search])
}
