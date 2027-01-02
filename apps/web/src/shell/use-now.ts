/**
 * The server's time for what a page says of a time ("1 minute ago"). A page may stay open for a whole day without a change, so it goes on
 * by itself: each minute while somebody sees the page, and at once when they come back to it or the computer wakes up. What a page read just now is newer than the
 * last minute, so whoever reads sets it too, as with a state.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { MINUTE_MS, onEachMinute } from '@nexgile/ui/each-minute'
import { serverNow } from '../server-clock'

export { MINUTE_MS, onEachMinute }

export function useNow(): [number, Dispatch<SetStateAction<number>>] {
  const [now, setNow] = useState(serverNow)
  useEffect(() => onEachMinute(() => setNow(serverNow())), [])
  return [now, setNow]
}

/** For a part whose words take the time as they are drawn (`formatRelative`): it is drawn again when a minute is over, also when nothing else on the page changes. */
export { EachMinute, useDrawnEachMinute, useToday } from '@nexgile/ui/each-minute'
