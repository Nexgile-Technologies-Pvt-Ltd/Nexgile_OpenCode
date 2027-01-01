import * as React from 'react'
import { getAllModes, listedModes, type ModeConfig } from '@nexgile/shared/modes'
import { useDatabasesOffered } from '@/host'

/** The modes a person can pick here: without the hidden ones, and without Data where there is no database that they may ask (WIS-5). */
export function useListedModes(customModes: readonly ModeConfig[]): ModeConfig[] {
  const databases = useDatabasesOffered()
  return React.useMemo(() => listedModes(getAllModes(customModes), { databases }), [customModes, databases])
}
