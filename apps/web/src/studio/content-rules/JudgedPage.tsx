/**
 * "Checks by a model", `/o/:orgSlug/studio/content-rules?view=models` (GRD-4, docs/agents/checks-by-a-model.md#in-studio): the ready questions of the standards, the
 * company's own rules in words, how often the model of an area is right about them, and a text to try. What a person chooses goes into the draft, like
 * every other content rule. The model is one of a connected area for tests: Studio has none of its own for this.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioRuntimesPath } from '../paths'
import { AgainstStandards } from './AgainstStandards'
import { HowOften } from './HowOften'
import { asksAnything } from './judged'
import { costWords, ruleName } from './judged-words'
import { OwnInWordsCard } from './OwnInWords'
import type { CardProps } from './parts'
import { PlaceChoices } from './PlaceChoices'
import { TryJudged } from './TryJudged'
import { revisionOf, whichOf } from './try-words'
import { type Judging, useJudging, useMeasuring } from './use-judging'

export interface JudgedPageProps extends CardProps {
  client: StudioClient
  orgId: string
  slug: string
  page: StudioContentRulesPage
  isSaving: boolean
}

export function JudgedPage({ rules, edit, client, orgId, slug, page, isSaving }: JudgedPageProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const which = whichOf(null, page)
  const revision = revisionOf(page, which)
  const judging = useJudging(client, org, which, revision)
  const { place, places, project } = judging
  const [said, setSaid] = useState('')
  const measuring = useMeasuring(client, orgId, which, revision, place, project?.id ?? null, (rule, { measure }) => {
    if (measure) setSaid(t('studio.contentRules.judged.often.done', { name: ruleName(rule), right: formatNumber(measure.right), of: formatNumber(measure.of) }))
  })
  const roles = useMemo(() => [...Map.groupBy((places ?? []).flatMap(({ models }) => models), ({ role }) => role)].map(([role, same]) => ({ role, models: formatList([...new Set(same.map(({ model }) => model))]) })), [places])
  const asks = asksAnything(rules)
  if (judging.places === null && judging.error === null) return <LoadingRows label={t('studio.contentRules.try.runtime.reading')} />
  return (
    <div className="flex min-w-0 flex-col gap-4" data-judged-page="" data-judged-ready={judging.measures ? '' : undefined}>
      {judging.error !== null && <Problem error={judging.error} onRetry={judging.again} reading={judging.isReading} />}
      <p role="status" className="sr-only" data-judged-measured="">{said}</p>
      <WhoJudges judging={judging} asks={asks} slug={slug} isMeasuring={measuring.running !== null} />
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
        <AgainstStandards rules={rules} edit={edit} roles={roles} />
        <div className="flex min-w-0 flex-col gap-4">
          <OwnInWordsCard rules={rules} edit={edit} />
          <HowOften judging={judging} measuring={measuring} />
        </div>
        <TryJudged client={client} orgId={orgId} slug={slug} rules={which} revision={revision} place={place} projectId={project?.id ?? null} asks={asks} isSaving={isSaving} />
      </div>
    </div>
  )
}

/** Whose model it is that measures and tries here, and what 1,000 texts cost with it: said before a version holds. */
function WhoJudges({ judging, asks, slug, isMeasuring }: { judging: Judging; asks: boolean; slug: string; isMeasuring: boolean }) {
  const { t } = useTranslation()
  const { places, place, lacks, told } = judging
  if (places !== null && place === null) {
    return <Notice tone="info"><span data-judged-lacks="place">{t('studio.contentRules.judged.who.none')} <ShellLink href={studioRuntimesPath(slug)} className={LINK}>{t('studio.contentRules.try.runtime.open')}</ShellLink></span></Notice>
  }
  if (!place) return null
  const cost = told && costWords(t, told, asks)
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-3" data-judged-who={place.key}>
      <PlaceChoices of={judging} name="judged" label={t('studio.contentRules.judged.who.place')} disabled={isMeasuring} className="w-full sm:w-72" />
      {cost && <p className="min-w-0 pb-1.5 text-label-sm" data-judged-cost={told.costOf1000 ?? told.state}>{cost}</p>}
      {lacks === 'project' && <p className="basis-full text-label-sm text-secondary" data-judged-lacks="project">{t('studio.contentRules.judged.who.noProject')}</p>}
    </div>
  )
}
