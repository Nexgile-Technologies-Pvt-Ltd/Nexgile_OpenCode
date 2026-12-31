/** One agent with which people without an account talk: the line of script for the website, the address of its page, how it goes, and what it could not answer. */
import { useId, type ReactNode } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { CopyText } from '../../ui/CopyText.tsx'
import { GuideLink } from '../../ui/GuideLink.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { cardOf, lineOf, nameOf, type OpenedAgent, pageOf } from '../words.ts'
import { ChangeAgent, CloseNow } from './Dialogs.tsx'
import { Doors, MayUse, StatePill, Today, Troubles, Walls } from './Parts.tsx'
import { LastChange } from './Record.tsx'
import { Unanswered } from './Unanswered.tsx'

const LINK = 'text-link underline underline-offset-2 hover:no-underline'

export function OneAgent({ area: { id: area, roles }, id }: { area: AreaOfMe; id: string }) {
  const { t } = useTexts()
  const known = useAnswer('public_agents.list', { params: { area } })
  const agent = known.data?.agents.find((one) => one.id === id)
  const mayChange = maySee({ needs: 'public_agents.change' }, roles)
  const isOpen = agent?.state === 'open'
  return (
    <Page
      title={agent ? visible(nameOf(agent)) : t('public.title')}
      known={known}
      above={
        <p className="mb-2">
          <Link to={areaPath(area, 'public-agents')} className={`text-label ${LINK}`}>
            {t('public.back')}
          </Link>
        </p>
      }
      actions={
        agent && (
          <div className="flex flex-wrap items-center gap-3">
            <StatePill agent={agent} />
            {mayChange && (isOpen || agent.release !== null) && <ChangeAgent area={area} known={known} agent={agent} />}
            {mayChange && isOpen && <CloseNow area={area} known={known} agent={agent} toHeading={() => document.querySelector<HTMLElement>('main h1')} />}
          </div>
        )
      }
    >
      {known.data && !agent && <Notice>{t('public.gone')}</Notice>}
      {known.data && agent && (
        <div className="space-y-4">
          <Troubles agent={agent} />
          <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-2">
            <div className={`${CARD} space-y-4`}>
              <Doors agent={agent} hasA2a={known.data.hasA2a} />
              <Today agent={agent} level="h2" />
              <Walls agent={agent} level="h2" />
              <MayUse agent={agent} level="h2" />
              <LastChange agent={agent} />
            </div>
            <div className="grid min-w-0 gap-6">
              {isOpen && <Addresses area={area} address={known.data.address} agent={agent} />}
              <Unanswered area={area} id={agent.id} />
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}

/** What a company does with it. */
function Addresses({ area, address, agent: { name, byWindow, byLink, byA2a, sites, refusedSites } }: { area: string; address: string; agent: OpenedAgent }) {
  const { t } = useTexts()
  const page = pageOf(address, area, name)
  const { origin } = new URL(address)
  return (
    <>
      {byWindow && (
        <Part title={t('public.window')}>
          <p className="text-label">{t('public.window.how')}</p>
          <CopyText text={lineOf(page)} name={t('public.window.line')} label={t('public.copy')} copied="public.window.copied" notCopied="public.copy.not" />
          <p className="text-label">{t('public.window.sites')}</p>
          <ul className="list-disc space-y-0.5 ps-5 text-label">
            {sites.map((site) => (
              <li key={site} className="wrap-anywhere">{visible(site)}</li>
            ))}
          </ul>
          {refusedSites.length > 0 && (
            <Notice title={t('public.window.others')}>
              <ul className="list-disc ps-5">
                {refusedSites.map(({ site, times }) => (
                  <li key={site} className="wrap-anywhere">{t('public.window.other', { site: visible(site), count: times })}</li>
                ))}
              </ul>
              <p>{t('public.window.others.next')}</p>
            </Notice>
          )}
          <p className="text-label text-secondary">
            {t('public.window.policy', { origin })} <GuideLink guide="public-agents#on-your-website">{t('public.guide')}</GuideLink>
          </p>
        </Part>
      )}
      {byLink && (
        <Part title={t('public.page')}>
          <p className="text-label">{t('public.page.how')}</p>
          <CopyText
            text={page} name={t('public.page.address')} label={t('public.copy')} copied="public.page.copied" notCopied="public.copy.not"
            beside={
              <a href={page} target="_blank" rel="noreferrer" className={`text-label ${LINK}`}>
                {t('public.page.open')}
              </a>
            }
          />
        </Part>
      )}
      {byA2a && (
        <Part title={t('public.a2a')}>
          <p className="text-label">{t('public.a2a.how')}</p>
          <CopyText text={cardOf(page)} name={t('public.a2a.card')} label={t('public.copy')} copied="public.page.copied" notCopied="public.copy.not" />
          <p className="text-label text-secondary">
            <GuideLink guide="public-agents#for-programs-over-a2a">{t('public.a2a.guide')}</GuideLink>
          </p>
        </Part>
      )}
    </>
  )
}
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} className="text-label font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}
