/** How far a hosted Runtime is (RDY-6): what Nexgile does by itself, and what somebody of the customer has to do. Once all of it is done, the card goes. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, Hand, LoaderCircle } from 'lucide-react'
import type { StudioHosted, StudioHostedStep } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioPath } from '../../paths'
import { type HostedHow, stepsOf } from './words'

const HOW: Readonly<Record<HostedHow, { icon: typeof Check; word: string; look: string }>> = {
  done: { icon: Check, word: 'studio.hosted.how.done', look: 'text-success' },
  ours: { icon: LoaderCircle, word: 'studio.hosted.how.ours', look: 'text-accent animate-spin motion-reduce:animate-none' },
  yours: { icon: Hand, word: 'studio.hosted.how.yours', look: 'text-info' },
  next: { icon: Circle, word: 'studio.hosted.how.next', look: 'text-tertiary' },
}

export function StepsCard({ hosted, orgSlug, mayManage, onSignIn }: { hosted: StudioHosted; orgSlug: string; mayManage: boolean; onSignIn(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const steps = stepsOf(hosted)
  const doing: Partial<Record<StudioHostedStep, ReactNode>> = {
    sign_in: mayManage && <SecondaryButton onClick={onSignIn} className="min-h-10 self-start" data-hosted-action="signIn">{t('studio.hosted.signIn.set')}</SecondaryButton>,
    administrator: <a href={hosted.address} target="_blank" rel="noopener" className={`${LINK} self-start wrap-anywhere`} data-hosted-link="administrator">{t('studio.hosted.open')}<span className="sr-only"> {t('studio.trial.newTab')}</span></a>,
    release: <ShellLink href={studioPath(orgSlug)} className={`${LINK} self-start`} data-hosted-link="release">{t('studio.hosted.step.releaseLink')}</ShellLink>,
  }
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-steps={steps.filter(({ how }) => how === 'done').length}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.steps')}</h2>
      <ol role="list" className="flex min-w-0 flex-col">
        {steps.map(({ step, name, text, how }) => {
          const { icon: Icon, word, look } = HOW[how]
          return (
            <li key={step} className="flex min-w-0 items-start gap-2 border-t border-border py-2.5 first:border-t-0 first:pt-0 last:pb-0" data-hosted-step={step} data-how={how}>
              <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className={`font-medium wrap-anywhere ${how === 'next' ? 'text-secondary' : ''}`}>
                  {t(name)}{how === 'yours' ? <span className="ms-2 rounded-full border border-info/50 bg-info-tint px-2 text-label-sm font-medium text-info">{t(word)}</span> : <span className="sr-only"> ({t(word)})</span>}
                </p>
                <p className="text-label-sm text-secondary wrap-anywhere">{t(text)}</p>
                {how === 'yours' && doing[step]}
              </div>
            </li>
          )
        })}
      </ol>
      {hosted.state === 'making' && <p className="text-label-sm text-secondary">{t('studio.hosted.steps.goesOn')}</p>}
    </section>
  )
}
