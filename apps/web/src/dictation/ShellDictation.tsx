import { useCallback } from 'react'
import { FieldDictation } from '@/dictation/FieldDictation'
import { dictationHere } from './host'
import './fields.css'

export function ShellDictation({ orgId, inWorkspace }: { orgId: string; inWorkspace: boolean }) {
  return <FieldDictation hostOf={useCallback(() => dictationHere(orgId, inWorkspace), [orgId, inWorkspace])} />
}
