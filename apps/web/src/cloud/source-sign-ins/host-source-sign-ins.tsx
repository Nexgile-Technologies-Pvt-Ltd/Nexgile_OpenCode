/**
 * What the web host adds to a workspace for sources with an account for each person (CTL-7, docs/cloud/personal-sign-ins.md): signing in from the card of a
 * chat, and **Whose sign-in** on the page of a source, behind `cloud.personal_sign_ins`. Their code loads with the first of each.
 */
import { lazy, Suspense, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import type { HostSourceSignIns } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import type { WorkspacePlace } from './CardSignIn'

const CardSignIn = lazy(withCoworkStrings(i18n, () => import('./CardSignIn').then((module) => ({ default: module.CardSignIn }))))
const OfSource = lazy(withCoworkStrings(i18n, () => import('./OfSource').then((module) => ({ default: module.OfSource }))))

export function hostSourceSignIns(place: WorkspacePlace): HostSourceSignIns {
  return {
    SignIn: function SignIn(props: ComponentProps<HostSourceSignIns['SignIn']>) {
      const { t } = useTranslation()
      return <Suspense fallback={<p role="status" className="mt-2.5 text-label-sm text-secondary">{t('web.shell.loading')}</p>}><CardSignIn place={place} {...props} /></Suspense>
    },
    OfSource: function WhoseSignIn(props: ComponentProps<HostSourceSignIns['OfSource']>) {
      return useSetFlag('cloud.personal_sign_ins', place.orgId) ? <Suspense fallback={null}><OfSource key={props.slug} place={place} {...props} /></Suspense> : null
    },
  }
}
