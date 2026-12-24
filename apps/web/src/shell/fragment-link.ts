/**
 * A second link opened in the tab that already shows its page. The links of our emails keep their token after `#`
 * (an invitation, a sign-in code), so that no server ever sees it. A browser that is given such a link where only the part
 * after `#` differs from the address it shows loads nothing: it changes the fragment and sends `hashchange`. A page
 * that read its fragment once, as it loaded, would go on showing the link from before.
 */
import { useEffect, useRef } from 'react'

type FragmentWindow = Pick<Window, 'location' | 'addEventListener' | 'removeEventListener'>

/** Calls `onLink` for every link that changes only the fragment; a fragment that was taken away is not one. */
export function listenForFragmentLinks(onLink: () => void, win: FragmentWindow = window): () => void {
  const onHashChange = () => {
    if (win.location.hash) onLink()
  }
  win.addEventListener('hashchange', onHashChange)
  return () => win.removeEventListener('hashchange', onHashChange)
}

export function useFragmentLinks(onLink: () => void): void {
  const latest = useRef(onLink)
  latest.current = onLink
  useEffect(() => listenForFragmentLinks(() => latest.current()), [])
}
