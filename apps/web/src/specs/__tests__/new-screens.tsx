/** What the tests of a piece need to draw it on the new screens (`hooks/useNewScreens.ts`). */
import type { ReactElement } from 'react'
import type { FlagKey, MySetupHandover } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { HandedOrg } from '../../shell/OrgRoute'
import { NEW_SCREENS_FLAG } from '../hooks/useNewScreens'
import { render } from './fixtures'

const HANDED = { orgId: '00000000-0000-4000-8000-0000000000a1', slug: 'acme', orgName: 'Acme', step: 'ai' } as unknown as MySetupHandover

/** The markup of a piece in an organisation that has the new screens. */
export function renderNew(piece: ReactElement): string {
  const before = flagsStore.isSetOn
  flagsStore.isSetOn = (_scope, key: FlagKey) => key === NEW_SCREENS_FLAG
  try {
    return render(<HandedOrg handover={HANDED}>{piece}</HandedOrg>)
  } finally {
    flagsStore.isSetOn = before
  }
}
