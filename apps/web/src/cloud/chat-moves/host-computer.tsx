/** CLI-6: **Go on on my computer** for the chats of one workspace (`HostComputer`): whether its organisation has it, and the question, which is loaded only then. */
import { lazy, Suspense } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import type { HostComputer } from '@/host/types'
import type { PlatformClient } from '@nexgile/platform-client'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'

const ToComputerQuestion = lazy(withCoworkStrings(i18n, () => import('./ToComputerQuestion')))

export interface ComputerPlace { client: PlatformClient; orgId: string; orgSlug: string; workspaceId: string }

export const hostComputer = (place: ComputerPlace): HostComputer => ({
  useIsOffered: () => useSetFlag('cloud.handoff', place.orgId),
  Question: ({ sessionId, onClose }) => <Suspense fallback={null}><ToComputerQuestion place={place} chatId={sessionId} onClose={onClose} /></Suspense>,
})
