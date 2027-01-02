/** What somebody has decided a moment ago, over every page until it counts. It lies above the page and moves nothing in it: the next request stands there already, with its own buttons. */
import { useSyncExternalStore } from 'react'
import { useConsole } from '../state/console.tsx'
import { HELD_BAR } from './held-bar.ts'
import { OpenPage } from './OpenPage.tsx'

export function HeldAnswers() {
  const { held } = useConsole()
  const isAny = useSyncExternalStore(held.subscribe, () => held.all.length > 0, () => false)
  return isAny ? <OpenPage page={HELD_BAR} isQuiet /> : null
}
