/** What an open page of a project could not read, because no server answered, is read once more when there is one (`shell/missed-reads.ts`): as after a drop of the stream. */
import { useEffect } from 'react'
import { tellMissed } from '@nexgile/spec-editor/collab/events'
import { watchMissedReads } from '../../shell/missed-reads'

/** Once for the pages of a project. */
export function useMissedReads(): void {
  useEffect(() => watchMissedReads(() => tellMissed()), [])
}
