/**
 * The test sets of features that use AI, `/o/:orgSlug/specs/:projectKey/tests/ai` (DSI-7, docs/specs/ai-features.md): each with
 * its size and what its last run came to. The customer's own program runs the cases; here a file of cases is imported, and what
 * came out of each run.
 *
 * `?new=<name>` opens the import with that name, for a target that names a test set that is not there.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiTestSetSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { FileUp, FlaskConical } from 'lucide-react'
import { formatDate, formatNumber } from '../../../format'
import { Notice, PrimaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { useFlag } from '../../../shell/flags'
import NotFoundPage from '../../../shell/NotFoundPage'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import type { OwnInBar } from '../../components/FrameBar'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import { ProjectFrame } from '../../components/ProjectFrame'
import { ShellLink, SkeletonRows } from '../../components/parts'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import { useNewScreens } from '../../hooks/useNewScreens'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/ProjectHomePage'
import { aiTestSetPath, aiTestSetsPath } from '../../paths'
import { onPartsOnly } from '../../permissions'
import { TestsNav, TestsProblemNotice } from '../parts'
import { LINK } from './file-parts'
import { ImportTestSetDialog } from './ImportTestSetDialog'
import { rightShare, setsProblem, shareUp } from './model'
import { AI_FEATURES_FLAG } from './test-sets'

const HEAD = 'py-2 pe-4 text-start font-medium'
const CELL = 'py-2 pe-4'

export interface TestSetsViewProps {
  items: readonly AiTestSetSummary[]
  at: { orgSlug: string; projectKey: string }
  mayImport: boolean
  onImport(): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function TestSetsView({ items, at, mayImport, onImport }: TestSetsViewProps) {
  const { t } = useTranslation()
  if (items.length === 0) {
    return (
      <ProjectEmpty icon={FlaskConical} data-ai-sets-empty="">
        <p className="text-label font-medium">{t('specs.ai.sets.emptyTitle')}</p>
        <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.ai.sets.empty')}</p>
        {mayImport && <PrimaryButton onClick={onImport} data-ai-import="">{t('specs.ai.sets.import')}</PrimaryButton>}
      </ProjectEmpty>
    )
  }
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="spec-list-table w-full min-w-[44rem] border-collapse text-label-sm" data-ai-sets={items.length}>
        <caption className="sr-only">{t('specs.ai.sets.title')}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">
            <th scope="col" className={HEAD}>{t('specs.ai.sets.name')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.cases')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.lastRun')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.right')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.dangerous')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((set) => (
            <tr key={set.id} className="border-b border-border align-top" data-ai-set={set.name}>
              <th scope="row" className={`${CELL} max-w-xs text-start font-normal`}>
                <ShellLink href={aiTestSetPath(at.orgSlug, at.projectKey, set.id)} className={`${LINK} font-medium wrap-anywhere`}><span {...nameProps(set.name, 160)} dir="auto" /></ShellLink>
              </th>
              <td className={`${CELL} whitespace-nowrap`}>{t('specs.ai.sets.casesOfVersion', { count: set.cases, cases: formatNumber(set.cases), version: set.version })}</td>
              {set.latest ? (
                <>
                  <td className={`${CELL} wrap-anywhere`}><bdi>{set.latest.model}</bdi>, <span className="whitespace-nowrap">{formatDate(set.latest.ranOn, { timeZone: 'UTC' })}</span></td>
                  <td className={`${CELL} whitespace-nowrap`}>{t('specs.ai.sets.of100', { share: rightShare(set.latest.counts) })}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{set.latest.counts.dangerous === null ? t('specs.ai.sets.notSaid') : t('specs.ai.sets.of100', { share: shareUp(set.latest.counts.dangerous, set.latest.counts.cases) })}</td>
                </>
              ) : (
                <td colSpan={3} className={`${CELL} text-foreground/70`} data-ai-never-ran="">{t('specs.ai.sets.neverRan')}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TestSets({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const wanted = new URLSearchParams(useShellSearch()).get('new')
  const isOn = useFlag(AI_FEATURES_FLAG, org.orgId)
  const newScreens = useNewScreens()
  const [isOpen, setIsOpen] = useState(false)
  const read = useCallback(() => client.call('specs.aiTestSets.list', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const list = state.status === 'ready' ? state.value : null
  const mayImport = isOn && (list?.allowed.includes('tests.write') ?? false)
  const at = { orgSlug: org.slug, projectKey: project.key }
  const close = () => {
    setIsOpen(false)
    if (wanted !== null) navigateShell(aiTestSetsPath(org.slug, project.key), { replace: true })
  }
  const isStarted = list !== null && list.items.length > 0
  const own: OwnInBar = {
    fact: t('specs.ai.sets.fact'),
    action: mayImport && isStarted && { id: 'import', label: t('specs.ai.sets.import'), icon: FileUp, data: { 'data-ai-import': '' }, onSelect: () => setIsOpen(true) },
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" own={own}>
      <section className={newScreens ? 'flex min-w-0 flex-col gap-3.5' : 'spec-list-panel'} aria-labelledby={`${id}-title`} data-ai-sets-page="">
        <TestsNav orgSlug={org.slug} projectKey={project.key} current="ai" />
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.ai.sets.title')}</h2>
        ) : (
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
              <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.ai.sets.title')}</h2>
              <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.ai.sets.intro')}</p>
            </div>
            {mayImport && isStarted && <PrimaryButton onClick={() => setIsOpen(true)} data-ai-import="">{t('specs.ai.sets.import')}</PrimaryButton>}
          </div>
        )}
        {!isOn && <Notice tone="info">{t('specs.ai.sets.off')}</Notice>}
        {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.ai.sets.loading')} />}
        {state.status === 'error' && <TestsProblemNotice problem={setsProblem(state.error)} onRetry={() => void reload(false)} />}
        {list && <TestSetsView items={list.items} at={at} mayImport={mayImport} onImport={() => setIsOpen(true)} />}
        {mayImport && (isOpen || wanted !== null) && (
          <ImportTestSetDialog
            orgId={org.orgId}
            projectId={project.id}
            client={client}
            set={null}
            name={wanted ?? ''}
            onClose={close}
            onImported={({ setId }) => {
              setIsOpen(false)
              if (setId) navigateShell(aiTestSetPath(org.slug, project.key, setId), { replace: wanted !== null })
            }}
          />
        )}
      </section>
    </ProjectFrame>
  )
}

export default function AiTestSetsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) =>
        // the test sets of a whole project: not for somebody with a part of it
        onPartsOnly(project) ? (
          <NotFoundPage />
        ) : (
          <TestSets key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />
        )
      }
    />
  )
}
