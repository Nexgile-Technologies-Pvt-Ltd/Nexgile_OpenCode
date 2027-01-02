import { serverNow } from '@nexgile/ui/server-clock'
import { useMemo } from 'react'
import { useTexts } from '../../state/console.tsx'
import { formatOf } from '../../ui/time.ts'
import { tagOf } from '../lengths.ts'
import { timesIn, type Times } from '../times.ts'

/** Times in the zone of the person. `first` and `last` are the ends of what is shown together. */
export function useTimes(first: string | undefined, last: string | undefined): Times {
  const { language } = useTexts()
  return useMemo(() => {
    const now = new Date(serverNow()).toISOString()
    return timesIn(language, formatOf(tagOf(language), {}).resolvedOptions().timeZone, first ?? now, last ?? now)
  }, [language, first, last])
}
