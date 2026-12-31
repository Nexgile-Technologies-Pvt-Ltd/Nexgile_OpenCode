/**
 * The facts of a feature, as the one line under its name (PGE-5, `editor/FactsLine.tsx`): whether it leaves the product, where it is
 * live, which open specs change it, how far the work items of its page are (DPH-7), in which releases it is, who looks after it, how it works inside, how much code belongs to it, how far its rules can be
 * relied on, and what is still open. Each is read once, and again on the project's events.
 *
 * EAS-1 (`specs.full_depth`): the page begins with its text. Only what whoever reads the text has to know stays above it, such as the feature's end; all of
 * the facts stand open at the top of **Connections** in the panel beside it.
 *
 * Whoever has a part of the project only is told nothing of the rest of it, so there is no line for them.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureConnected, FeatureRetirement, ProjectDocumentSummary, Release, SpecProjectDetail } from '@nexgile/platform-client'
import { rulesIn } from '@nexgile/spec-model/rule-certainty'
import { formatNumber } from '../../format'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import { useLookedAfter } from '../differences/LooksAfterThis'
import { InFrame, useDocumentFrame } from '../editor/DocumentFrame'
import { FactsBeside, FactsLine, type Fact } from '../editor/FactsLine'
import { useWorksInside } from '../feature-designs/HowItWorksInside'
import { countsWords, markedCounts } from '../feature-rules/certainty'
import { useRules } from '../feature-rules/rule-list'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useFeatureNext } from '../one-page/useFeatureNext'
import { usePointsOfDocument } from '../open-points/PointsOfDocument'
import { releasePath, releasesPath, specPath } from '../paths'
import { codeFact, FactList, FACTS_LISTED, personFact, pointsFact, ShowAll, type T } from '../product-docs/facts'
import { FeaturePlacesLine, liveIn, liveWords, ShownForPlace, useFeaturePlaces } from '../places/FeaturePlacesFact'
import { utcDay } from '../retirement/model'
import { showRetirement } from '../retirement/RetirementPanel'
import { useVersionTimes } from '../versions/parts'
import { codePlace } from './connected-model'

const RELEASES_READ = 20

const RELEASE_KEYS = {
  frozen: { one: 'specs.frame.facts.release.in', more: 'specs.frame.facts.release.inMore', many: 'specs.frame.facts.release.inMany' },
  planned: { one: 'specs.frame.facts.release.planned', more: 'specs.frame.facts.release.plannedMore', many: 'specs.frame.facts.release.plannedMany' },
}

/** "In Release 3", or "In Release 3 and 2 more". The newest frozen one is named: a planned one may still change. */
export function releaseWords(releases: readonly Pick<Release, 'name' | 'state'>[], hasMore: boolean, t: T): string | null {
  const first = releases.find(({ state }) => state === 'frozen') ?? releases[0]
  if (!first) return null
  const { name } = first
  const count = releases.length - 1
  const keys = RELEASE_KEYS[first.state === 'frozen' ? 'frozen' : 'planned']
  return t(count === 0 ? keys.one : hasMore ? keys.many : keys.more, { name, count, formatted: formatNumber(count) })
}

/** What stands of its way out of the product. */
export function retirementWords(retiredAt: string | undefined, answer: Pick<FeatureRetirement, 'plan'> | null, day: (date: string) => string, t: T): string | null {
  const plan = answer?.plan
  if (retiredAt !== undefined) return t('specs.frame.facts.retirement.retired', { day: day(utcDay(retiredAt)) })
  if (plan?.state === 'approved') return t('specs.frame.facts.retirement.approved', { day: day(plan.retireOn) })
  return plan?.state === 'waiting' ? t('specs.frame.facts.retirement.waiting', { day: day(plan.retireOn) }) : null
}

const LINK = 'rounded-sm underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface FeatureFactsProps {
  client: SpecsClient
  org: CurrentOrg
  project: SpecProjectDetail
  document: Pick<ProjectDocumentSummary, 'id' | 'title' | 'retiredAt'>
  /** What the panel of its retirement read (`RetirementPanel`). */
  retirement: FeatureRetirement | null
}

export function FeatureFacts({ client, org, project, document, retirement }: FeatureFactsProps) {
  const { t } = useTranslation()
  const { orgId, slug: orgSlug } = org
  const { day } = useVersionTimes()
  const frame = useDocumentFrame()
  const me = useSession().session?.user.id ?? null
  const { id: documentId } = document
  const releasesOn = useFlag('specs.releases', orgId)
  const isInDepth = useSetFlag('specs.full_depth', orgId)
  const isBeside = isInDepth && frame !== null

  const readConnected = useCallback((): Promise<FeatureConnected> => client.call('specs.features.connected', { params: { orgId, documentId } }), [client, orgId, documentId])
  const connected = useQuietRead(readConnected, orgId, project.id).state
  const readReleases = useCallback(async () => (releasesOn ? client.call('specs.releases.list', { params: { orgId, projectId: project.id }, query: { documentId, limit: RELEASES_READ } }) : null), [client, documentId, orgId, project.id, releasesOn])
  const releases = useQuietRead(readReleases, orgId, releasesOn ? project.id : null).state
  const looked = useLookedAfter({ client, orgId, project, documentId })
  const places = useFeaturePlaces(client, orgId, project.id, documentId)
  const points = usePointsOfDocument(client, orgId, project.id, documentId)
  const rules = useRules(documentId)
  const inside = useWorksInside({ client, orgId, orgSlug, project, featureId: documentId, on: 'feature' })
  // DPH-7: from here to work items and to Cowork
  const work = useFeatureNext({ on: isInDepth && document.retiredAt === undefined, client, org, project, feature: { id: documentId, title: document.title }, design: inside.design, writeDesign: inside.write })

  const retiring = retirementWords(document.retiredAt, retirement, day, t)
  const [specs, codeLinks, codeCount] = connected.status === 'ready' ? [connected.value.specs.filter(({ state }) => state === 'open'), connected.value.codeLinks, connected.value.counts.codeLinks] : [[], [], 0]
  const inReleases = releases.status === 'ready' && releases.value ? releases.value : null
  const released = inReleases && releaseWords(inReleases.items, inReleases.nextCursor !== null, t)
  const counts = rules && markedCounts(rules)
  const isReading = connected.status === 'loading' || releases.status === 'loading' || looked.state.status === 'loading' || places.isReading || points.isReading || inside.isReading

  const facts: Array<Fact | false | null> = [
    retiring !== null && {
      id: 'retirement',
      words: retiring,
      isWarning: true,
      label: t('specs.frame.facts.label.state'),
      details: (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          {retiring}
          <button type="button" className={`${SPECS_LINK_ACTION} min-h-6 pointer-coarse:min-h-11`} onClick={() => showRetirement(frame)} data-fact-retirement="">{t('specs.frame.facts.retirement.show')}</button>
        </div>
      ),
    },
    places.answer && {
      id: 'places',
      words: liveWords(places.answer, t),
      label: t('specs.frame.facts.label.places'),
      details: <div data-feature-places={liveIn(places.answer)}><FeaturePlacesLine orgSlug={orgSlug} projectKey={project.key} answer={places.answer} chosen={places.chosen} onChoose={places.choose} /></div>,
    },
    specs.length > 0 && {
      id: 'specs',
      words: t('specs.frame.facts.specs', { count: specs.length, formatted: formatNumber(specs.length) }),
      label: t('specs.frame.facts.label.specs'),
      details: (
        <FactList more={specs.length > FACTS_LISTED && <ShowAll panel="feature-connected">{t('specs.frame.facts.all', { count: specs.length, formatted: formatNumber(specs.length) })}</ShowAll>}>
          {specs.slice(0, FACTS_LISTED).map((spec) => <li key={spec.id}><ShellLink href={specPath(orgSlug, project.key, spec.slug)} className={LINK}><span dir="auto">{spec.title}</span></ShellLink></li>)}
        </FactList>
      ),
    },
    inReleases !== null && released !== null && {
      id: 'releases',
      words: released,
      label: t('specs.frame.facts.label.releases'),
      details: (
        <FactList more={(inReleases.items.length > FACTS_LISTED || inReleases.nextCursor !== null) && <ShellLink href={releasesPath(orgSlug, project.key)} className={LINK} data-fact-releases="">{t('specs.frame.facts.release.all')}</ShellLink>}>
          {inReleases.items.slice(0, FACTS_LISTED).map((release) => (
            <li key={release.id} data-fact-release={release.state}>
              <ShellLink href={releasePath(orgSlug, project.key, release.id)} className={LINK}><span dir="auto">{release.name}</span></ShellLink>{' '}
              <span className="text-foreground/70">{release.frozenAt === null ? t('specs.frame.facts.release.isPlanned') : day(utcDay(release.frozenAt))}</span>
            </li>
          ))}
        </FactList>
      ),
    },
    work.fact,
    personFact({ client, orgId, project, documentId, read: looked }, me, t),
    inside.fact,
    codeFact(codeLinks.map(codePlace), codeCount, codeLinks.filter(({ status }) => status === 'missing').length, t),
    counts && {
      id: 'rules',
      words: t('specs.frame.facts.rules', { count: rulesIn(counts), formatted: formatNumber(rulesIn(counts)), confirmed: formatNumber(counts.confirmed) }),
      label: t('specs.frame.facts.label.rules'),
      details: (
        <div className="flex min-w-0 flex-col items-start gap-1" data-rule-counts="">
          <p data-rule-counts-text="">{t(countsWords(counts).key, countsWords(counts).values)}</p>
          <ShowAll panel="feature-rules">{t('specs.rules.certainty.open')}</ShowAll>
        </div>
      ),
    },
    pointsFact(points.list, { orgSlug, projectKey: project.key }, t),
  ]
  return (
    <div className="flex min-w-0 flex-col gap-2" data-feature-facts="">
      <FactsLine facts={isBeside ? facts.filter((fact) => fact && fact.isWarning) : facts} isReading={isReading && !isBeside} />
      {isBeside && <InFrame part="facts" isLazy><FactsBeside title={t('specs.features.depth.facts')} facts={facts} isReading={isReading} /></InFrame>}
      {work.dialog}
      {places.answer && <ShownForPlace orgSlug={orgSlug} projectKey={project.key} answer={places.answer} chosen={places.chosen} />}
    </div>
  )
}
