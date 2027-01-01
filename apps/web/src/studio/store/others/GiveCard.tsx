/**
 * On the page of the app store, below the projects (LIB-4): whether projects of the organisation may go to others, what of them waits for the check by Nexgile, and the way to the page with all of it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioGivingProject } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { TAG } from '../../hosted/TrialCard'
import { GOOD, WAITS } from '../../hosted/trial-words'
import { studioGivingPath } from '../../paths'
import { sentWords } from './given-words'
import { AskGiving, type AskedOfGiving, useGiving } from './parts'

/** The card says the first ones. The page has all of them. */
const MOST = 3
const isOpen = ({ open }: StudioGivingProject): boolean => open !== null

export function GiveCard({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const { giving, error, again, onChanged } = useGiving(client, org.orgId, true)
  const [asked, setAsked] = useState<AskedOfGiving | null>(null)
  const [mayAllow, mayApprove] = [memberAllows(org, 'studio.store.give'), memberAllows(org, 'studio.store.approve')]
  // The store is there without it: nothing of it stands in the way while it is read
  if (!giving && error === null) return null
  const waiting = giving?.projects.filter(isOpen) ?? []
  const name = giving ? written(giving.maker) : ''
  return (
    <section aria-labelledby={id} className={`${CARD} max-w-5xl`} data-give-card={giving ? (giving.allowed ? 'on' : 'off') : 'error'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className={SECTION_TITLE}>{t('studio.gift.card.title')}</h2>
        {giving && <span className={`${TAG} ${giving.allowed ? GOOD : WAITS}`} data-give-badge="">{giving.allowed ? t('studio.gift.card.on') : t('studio.gift.card.off')}</span>}
      </div>
      {!giving && <Problem error={error} onRetry={again} />}
      {giving && waiting.length === 0 && <p className="text-label-sm text-secondary">{t('studio.gift.card.about', { name })}</p>}
      {giving && waiting.slice(0, MOST).map((project) => {
        const { number, title, state, sentAt } = project.open!
        const values = { number: formatNumber(number), title: written(title), name }
        return (
          <div key={project.id} className="flex min-w-0 flex-col gap-2 text-label-sm" data-give-open={state}>
            <p id={`${id}-${project.id}`} dir="auto" className="text-secondary wrap-anywhere">{state === 'waiting' ? t('studio.gift.card.waiting', values) : t('studio.gift.card.refused', values)}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              {mayApprove && <SecondaryButton aria-describedby={`${id}-${project.id}`} onClick={() => setAsked({ ask: 'takeBack', project, number })} data-give-take-back="">{t('studio.gift.takeBack.button')}</SecondaryButton>}
              <span dir="auto" className="text-secondary wrap-anywhere">{sentWords(t, project.open!, formatDate(sentAt))}</span>
            </div>
          </div>
        )
      })}
      {waiting.length > MOST && <p className="text-label-sm text-secondary" data-give-more={waiting.length - MOST}>{t('studio.asFile.more', { count: waiting.length - MOST, number: formatNumber(waiting.length - MOST) })}</p>}
      {giving && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {!giving.allowed && (mayAllow ? <PrimaryButton onClick={() => setAsked({ ask: 'allow' })} data-give-allow="">{t('studio.gift.allow.button')}</PrimaryButton> : <p className="text-label-sm">{t('studio.gift.allow.onlyOwner')}</p>)}
          <ShellLink href={studioGivingPath(org.slug)} className={LINK} data-give-page="">{t('studio.gift.card.page')}</ShellLink>
          {giving.checks && <ShellLink href="/given-projects" className={LINK} data-give-check="">{t('studio.gift.card.check')}</ShellLink>}
        </div>
      )}
      {giving && asked && <AskGiving client={client} giving={giving} asked={asked} onClose={() => setAsked(null)} onChanged={onChanged} />}
    </section>
  )
}
