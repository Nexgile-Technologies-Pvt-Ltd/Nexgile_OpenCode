/** For a page of Studio that reads by itself: when Studio was turned off while it was open, it says so, and the shell reads its switches again. */
import { useEffect, type ReactElement } from 'react'
import { FeatureDisabledPage } from '../shell/FlagGate'
import { flagsStore } from '../shell/flags'
import { studioProblem } from './studio-errors'

export function useWhileOn(error: unknown, orgId: string): ReactElement | null {
  const isOff = error !== null && studioProblem(error).switchedOff === true
  useEffect(() => {
    if (isOff) void flagsStore.load(orgId)
  }, [isOff, orgId])
  return isOff ? <FeatureDisabledPage flag="studio.enabled" /> : null
}
