/** In the place of each page of an organisation that the platform refuses from the address where this browser is (CTL-4, `address-refusals.ts`). */
import { lazy, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { addressRefusals } from './address-refusals'
import { wordsOfGone } from './kept-typing'
import { useShellPath } from './router'

const AddressRefusedPage = lazy(() => import('./AddressRefusedPage'))

export function AddressGate({ slug, children }: { slug: string; children: ReactNode }) {
  const path = useShellPath()
  const refusal = useSyncExternalStore(addressRefusals.subscribe, () => addressRefusals.of(slug), () => null)
  // the next page asks for itself: they may be somewhere else by then
  useEffect(() => () => addressRefusals.forget(slug), [slug, path])
  if (!refusal) return children
  // what was typed is read while its fields still stand
  wordsOfGone(path)
  return <AddressRefusedPage slug={slug} refusal={refusal} />
}
