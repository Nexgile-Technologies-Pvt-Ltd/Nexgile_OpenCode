/** In the place of each page of an organisation whose own key was taken away, or does not answer (CTL-9, `key-refusals.ts`). */
import { lazy, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { keyRefusals } from './key-refusals'
import { wordsOfGone } from './kept-typing'
import { useShellPath } from './router'

const KeyRefusedPage = lazy(() => import('./KeyRefusedPage'))

export function KeyGate({ slug, children }: { slug: string; children: ReactNode }) {
  const path = useShellPath()
  const refusal = useSyncExternalStore(keyRefusals.subscribe, () => keyRefusals.of(slug), () => null)
  // the next page asks for itself: the key may be back by then
  useEffect(() => () => keyRefusals.forget(slug), [slug, path])
  if (!refusal) return children
  // what was typed is read while its fields still stand
  wordsOfGone(path)
  return <KeyRefusedPage slug={slug} refusal={refusal} />
}
