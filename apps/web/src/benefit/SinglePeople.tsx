/**
 * What Settings > Benefit says about single people (CTL-11): that there is no list of them, or that there is one and everybody was told. An owner or
 * administrator switches it on and off here, after reading what happens then.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BenefitSettings } from '@nexgile/platform-client'
import { SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { TALL } from './looks'
import { benefitProblem } from './model'

export function SinglePeople({ settings, mayShow, mayChange, onSet, onStale }: { settings: BenefitSettings; /** The organisation shows what single people do at all. */ mayShow: boolean; mayChange: boolean; onSet(isShown: boolean): Promise<void>; onStale(): void }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const isShown = settings.peopleShown && mayShow
  const describe = (error: unknown) => {
    const problem = benefitProblem(error)
    if (problem.isConflict) onStale()
    return problem
  }
  return (
    <div className="flex flex-col items-start gap-2 text-secondary" data-benefit-single-people={isShown ? 'shown' : 'hidden'}>
      <p>{t(isShown ? 'web.benefit.people.shown' : !mayShow ? 'web.benefit.people.notHere' : mayChange ? 'web.benefit.people.none' : 'web.benefit.people.noneToRead')}</p>
      {mayChange && (mayShow || settings.peopleShown) && (
        <SecondaryButton onClick={() => setOpen(true)} className={TALL} data-benefit-people-switch="">{t(settings.peopleShown ? 'web.benefit.people.hide' : 'web.benefit.people.show')}</SecondaryButton>
      )}
      {isOpen && (settings.peopleShown ? (
        <ConfirmDialog
          name="benefit-people-hide" title={t('web.benefit.people.hideTitle')} description={<p>{t('web.benefit.people.hideText')}</p>}
          confirmLabel={t('web.benefit.people.hideConfirm')} busyLabel={t('web.benefit.hoursCard.saving')} describe={describe} onClose={() => setOpen(false)}
          onConfirm={async () => { await onSet(false); setOpen(false) }}
        />
      ) : (
        <ConfirmDialog
          name="benefit-people-show" title={t('web.benefit.people.showTitle')}
          description={<><p>{t('web.benefit.people.showText')}</p><p>{t('web.benefit.people.showLaw')}</p></>}
          confirmLabel={t('web.benefit.people.showConfirm')} busyLabel={t('web.benefit.hoursCard.saving')} describe={describe} onClose={() => setOpen(false)}
          onConfirm={async () => { await onSet(true); setOpen(false) }}
        />
      ))}
    </div>
  )
}
