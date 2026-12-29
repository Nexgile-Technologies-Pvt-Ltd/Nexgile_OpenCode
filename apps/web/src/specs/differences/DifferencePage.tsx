/**
 * The page of one difference between code and documents (DFT-3), `/o/:orgSlug/specs/:projectKey/differences/:number`: the question as the
 * heading, since when the sides say different things, and Before and Next through those that wait. What is below stands in
 * `DifferenceView`, as in the sheet beside a document. The home, the messages and the comments lead here.
 *
 * It is one of the new screens: without them the address leads to the project, whose home says what waits (DFT-1).
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import type { Difference, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { PageBar } from '../components/PageBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSheet } from '../components/sheet-address'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { projectPath } from '../paths'
import { DifferencePlaceSheet } from './PlaceSheet'
import { DifferenceView } from './DifferenceView'
import { useQueue, type Going } from './queue'
import { DIFFERENCE_PLACE } from './SideCards'
import { sinceWords, standingWords } from './say'
import { useDifference } from './useDifference'

export default function DifferencePage({ projectKey, number, client = platform }: { projectKey: string; number: number; client?: SpecsClient }) {
  const newScreens = useNewScreens()
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (newScreens ? <Page key={`${org.orgId}:${project.id}:${number}`} org={org} project={project} number={number} client={client} /> : <Onward to={projectPath(org.slug, project.key)} />)}
    />
  )
}

function Onward({ to }: { to: string }) {
  useEffect(() => navigateShell(to, { replace: true }), [to])
  return <SkeletonRows />
}

function Page({ org, project, number, client }: { org: CurrentOrg; project: SpecProjectDetail; number: number; client: SpecsClient }) {
  const { t } = useTranslation()
  const { difference: d, problem, isReading, reload, put } = useDifference(client, org.orgId, project.id, number)
  const going = useQueue(client, org, project, d)
  const actions = useSearchAndAgent(org, project)
  const me = useSession().session?.user.id
  const sheet = useSheet()
  useShownAs(d?.question)
  if (!d && problem?.gone) return <NotFoundPage />
  // who decided it takes the answer back beside it; for the others it stands here, away from what they read
  const mayReopen = d !== null && d.may.reopen && (d.state === 'gone' || d.decision?.by.userId !== me) && d.state !== 'asked'
  const reopen = () => void client.call('specs.differences.reopen', { params: { orgId: org.orgId, projectId: project.id, number } }).then(put, () => reload())
  const bar = (
    <PageBar
      title={t('specs.differences.title')}
      isHeading={false}
      actions={actions}
      menu={[{ id: 'difference', entries: [mayReopen && { id: 'reopen', label: t('specs.differences.reopen'), icon: RotateCcw, onSelect: reopen }] }]}
    />
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="differences" title={d?.question ?? t('specs.differences.title')} bar={bar}>
      {!d && !problem && <SkeletonRows rows={4} label={t('specs.differences.loading')} />}
      {!d && problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload()} retrying={isReading} />}
      {d && (
        <article className="flex min-w-0 flex-col gap-5" data-difference-page={d.number}>
          <Heading d={d} going={going} />
          <DifferenceView
            client={client}
            org={org}
            project={project}
            difference={d}
            onChanged={put}
            reload={reload}
            {...(going ? { next: going.after === null ? null : { href: going.pathOf(going.after), onPress: () => going.go(going.after!) } } : {})}
          />
        </article>
      )}
      {d && sheet?.kind === DIFFERENCE_PLACE && <DifferencePlaceSheet sheet={sheet} client={client} org={org} projectKey={project.key} difference={d} />}
    </ProjectFrame>
  )
}

function Heading({ d, going }: { d: Difference; going: Going | null }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const standing = standingWords(d, t)
  const neighbour = (to: number | null, which: 'before' | 'after') => (
    <SecondaryButton
      className="min-h-9 aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:min-h-11 max-sm:flex-1 pointer-coarse:min-h-11"
      // not `disabled`: at the end of the list the focus stays on it
      aria-disabled={to === null}
      onClick={() => to !== null && going!.go(to)}
      data-difference-go={which}
    >
      {which === 'before' && <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />}
      {t(which === 'before' ? 'specs.differences.before' : 'specs.differences.next')}
      {which === 'after' && <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />}
    </SecondaryButton>
  )
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-96 flex-col gap-0.5">
        <p className="text-label-sm text-foreground/70" data-difference-turn="">
          {going?.at ? t('specs.differences.turn.of', { standing, at: formatNumber(going.at), of: formatNumber(going.of) }) : standing}
        </p>
        <h1 ref={heading} tabIndex={-1} dir="auto" className="text-title font-semibold text-balance wrap-anywhere outline-none" data-difference-question="">{d.question}</h1>
        <p className="text-label wrap-anywhere text-foreground/80" data-difference-since="">{sinceWords(d, t)}</p>
      </div>
      {going && (going.before !== null || going.after !== null) && (
        <nav aria-label={t('specs.differences.turn.label')} className="flex shrink-0 gap-2 max-sm:w-full">
          {neighbour(going.before, 'before')}
          {neighbour(going.after, 'after')}
        </nav>
      )}
    </header>
  )
}
