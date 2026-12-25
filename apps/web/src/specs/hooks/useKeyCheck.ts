/**
 * The project key check of New project and Copy project (SPC-16 step 4, SPJ-1): once the key stopped changing for
 * `KEY_CHECK_DELAY_MS`, `GET …/spec-projects/by-key/:key` says whether another project of the organisation uses it
 * (an answer: `taken`; 404: `free`; anything else: unknown, the create or copy will tell). An answer for an older key
 * is dropped, and callers turn the check off while they create or copy: the project being made has the key by then, and
 * the page would call its own key taken. A project the person cannot see is found only by the create's or copy's 409, worded the same way.
 */
import { useEffect, useState } from 'react'
import { statusOf } from '../../shell/errors'
import { keyFault } from '../key-suggest'
import type { SpecsClient } from './useSpecsProject'

/** How long the key must stay unchanged before it is checked. */
export const KEY_CHECK_DELAY_MS = 350

export type KeyCheck = { key: string; state: 'checking' | 'free' | 'taken' } | null

export function useKeyCheck(client: SpecsClient, orgId: string, key: string, enabled: boolean): KeyCheck {
  const [keyCheck, setKeyCheck] = useState<KeyCheck>(null)
  useEffect(() => {
    if (!enabled || keyFault(key)) {
      setKeyCheck(null)
      return
    }
    let cancelled = false
    setKeyCheck({ key, state: 'checking' })
    const timer = setTimeout(() => {
      client.call('specs.projects.getByKey', { params: { orgId, key } }).then(
        () => { if (!cancelled) setKeyCheck({ key, state: 'taken' }) },
        // 404: no project with this key that the person can see; anything else: unknown, the server will tell
        (error: unknown) => { if (!cancelled) setKeyCheck(statusOf(error) === 404 ? { key, state: 'free' } : null) },
      )
    }, KEY_CHECK_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [client, key, enabled, orgId])
  return keyCheck
}
