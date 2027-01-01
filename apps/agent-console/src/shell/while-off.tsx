import { useRef } from 'react'
import { NoSuchPage } from './NoSuchPage.tsx'
import { OpenPage } from './OpenPage.tsx'
import { PART_OFF } from './part-off.ts'

/**
 * What stands in the place of a page below another one while the part is off to which it belongs: the page "Memory" is always there, and what waits to be
 * confirmed only with the part "More for the memory". Whoever was reading it reads that the part was turned off, and the page comes back with it. To everybody
 * else the address leads nowhere. Without this, the Runtime would be asked for something that is called "waiting", and say that there is no such thing.
 */
export function useWhileOff(isOn: boolean) {
  const wasOn = useRef(isOn)
  if (isOn) wasOn.current = true
  return wasOn.current ? <OpenPage page={PART_OFF} /> : <NoSuchPage />
}
