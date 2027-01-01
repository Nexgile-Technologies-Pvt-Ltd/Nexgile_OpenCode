/** What the web host adds to a workspace for chats that began on a computer (USE-2, docs/desktop/company-map.md): a question that they asked the company map there is asked again here. */
import { Suspense, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostCompanyMap } from '@/host/types'
import { useSetFlag } from '../../shell/flags'
import { AskedOnComputer } from './from-the-map'

export function hostCompanyMap({ orgId, slug, userId }: { orgId: string; slug: string; userId: string | undefined }): HostCompanyMap {
  return {
    Asked: function Asked({ id, organisation }: ComponentProps<HostCompanyMap['Asked']>) {
      const { t } = useTranslation()
      const isOn = useSetFlag('cloud.company_map', orgId)
      const said = <p className="text-label text-secondary" data-asked-elsewhere="">{t('dataAnswer.askedElsewhere')}</p>
      // the map of another organisation is not asked from here
      return isOn && organisation === orgId && userId !== undefined ? <Suspense fallback={said}><AskedOnComputer orgId={orgId} slug={slug} userId={userId} id={id} /></Suspense> : said
    },
  }
}
