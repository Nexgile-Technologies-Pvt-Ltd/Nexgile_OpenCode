/**
 * What the web host adds to the browser of a workspace for a sign-in that holds for the whole organisation (SHW-9, docs/cloud/browser-sign-ins.md): whether this
 * person may share one, and the question for how long. Its code loads with the first press.
 */
import { lazy, Suspense } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import type { HostBrowserSignIns } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'

const ShareSignInDialog = lazy(withCoworkStrings(i18n, () => import('./ShareSignInDialog')))

export interface SignInsPlace { client: PlatformClient; orgId: string; orgName: string; isManager: boolean }

export const hostBrowserSignIns = ({ client, orgId, orgName, isManager }: SignInsPlace): HostBrowserSignIns => ({
  useMayShare: () => useSetFlag('cloud.org_sign_ins', orgId) && isManager,
  Question: ({ offerId, onClose }) => <Suspense fallback={null}><ShareSignInDialog client={client} orgId={orgId} orgName={orgName} offerId={offerId} onClose={onClose} /></Suspense>,
})
