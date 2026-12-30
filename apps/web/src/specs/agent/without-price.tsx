/**
 * Nobody entered a price for the model that the agent of the documents works with: one of a server of the organisation's own. What it does
 * counts as 0 US dollars then, so an estimate would be made up, "$0.00" would say that the work was free, and an amount that somebody enters
 * stops nothing. Every place that names an amount says that instead, with the way to where a price is entered.
 */
import { useTranslation } from 'react-i18next'
import { formatDollars } from '../../format'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { mayConnect } from './missing-ai'
import { useAgentReadiness } from './readiness'

/** False while it is not known, and without a project. */
export function useWithoutPrice(projectId: string | null): boolean {
  const org = useOptionalCurrentOrg()
  return useAgentReadiness(org && projectId ? platform : null, org?.orgId ?? '', projectId ?? '').readiness?.withoutPrice === true
}

const SENTENCES = { cost: 'specs.agent.price.unknown', amount: 'specs.agent.price.noStop', run: 'specs.recovery.facts.noPrice' } as const

/** `of`: what something costs that did not begin yet, the amount in the field above, or a long run and its budget. */
export function WithoutPrice({ of }: { of: keyof typeof SENTENCES }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  return (
    <span data-without-price={of}>
      {t(SENTENCES[of])}
      {org && mayConnect(org) && <> <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className="whitespace-nowrap underline underline-offset-2">{t('specs.agent.setup.openSettings')}</ShellLink></>}
    </span>
  )
}

/** What work with an amount of its own costs at most, said before it begins; `perCase`, when it has several parts with an amount each. */
export function MostCost({ usd, perCase }: { usd: number; perCase?: number }) {
  const { t } = useTranslation()
  const most = formatDollars(usd, { short: true })
  return <span data-most-cost={usd}>{perCase === undefined ? t('specs.agent.price.most', { most }) : t('specs.tests.agent.most', { most, each: formatDollars(perCase, { short: true }) })}</span>
}
