/**
 * The settings page of a step for the colleague it was handed to (docs/cloud/setup.md): who asked for it and until when it is
 * open, above the page itself, and the way to say that it is done. The page reads `useCurrentOrg().handedStep` and leaves out what stays with the organisation.
 */
import { HandHelping } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MySetupHandover } from '@nexgile/platform-client'
import { formatDate } from '../format'
import { HandedOrg } from '../shell/OrgRoute'
import { shortName } from '../shell/display'
import { FinishStep } from './FinishStep'

export function HandedStep({ handover, children }: { handover: MySetupHandover; children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const { orgName, askedBy, step } = handover
  return (
    <HandedOrg handover={handover}>
      <aside aria-label={t('web.setupStep.about')} className="border-b border-border bg-sunken px-4 py-3 md:px-8" data-handed-step={step}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
          <HandHelping aria-hidden="true" className="size-4 shrink-0 text-accent max-sm:self-start max-sm:mt-0.5" strokeWidth={1.75} />
          <p className="min-w-0 flex-1 basis-60 break-words">
            {t(askedBy ? 'web.setupStep.askedBy' : 'web.setupStep.asked', { name: shortName(askedBy ?? '', 80), org: shortName(orgName, 80) })}{' '}
            <span className="text-secondary">{t('web.setupStep.until', { date: formatDate(handover.expiresAt, { locale: i18n.language }) })}</span>
          </p>
          <FinishStep handover={handover} />
        </div>
      </aside>
      {children}
    </HandedOrg>
  )
}
