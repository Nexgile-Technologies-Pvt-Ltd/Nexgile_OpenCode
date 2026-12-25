import { useMemo } from 'react'
import { useTexts } from '../../state/console.tsx'
import { timesIn, type Times } from '../times.ts'

/** Times in the zone of the person. `first` and `last` are the ends of what is shown together. */
export function useTimes(first: string | undefined, last: string | undefined): Times {
  const { language } = useTexts()
  return useMemo(() => {
    const now = new Date().toISOString()
    return timesIn(language, new Intl.DateTimeFormat().resolvedOptions().timeZone, first ?? now, last ?? now)
  }, [language, first, last])
}
