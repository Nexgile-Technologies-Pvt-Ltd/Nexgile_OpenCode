/**
 * The test data of a project, `/o/:orgSlug/specs/:projectKey/tests/data` (OLD-8, docs/specs/test-data.md): the three ways to make some, and
 * one line for each set that is there.
 *
 * `?new=<way>` opens the dialog of that way, so a card is an address like any other. A set that is
 * not ready, or for editors only, is listed for those who write tests alone.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type SpecProjectDetail, TEST_DATA_WAYS, type TestDataSet, type TestDataSetList } from '@nexgile/platform-client'
import { Pencil, Trash2 } from 'lucide-react'
import { DeleteForGood } from '../../components/DeleteForGood'
import { insideTestData } from '../../inside'
import { formatNumber } from '../../../format'
import { Notice } from '../../../pages/page-parts'
import NotFoundPage from '../../../shell/NotFoundPage'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../../shell/router'
import { useSession } from '../../../shell/session'
import type { RowAction, RowWords } from '../../components/ListRow'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { RowList } from '../../components/RowList'
import { SPECS_PANEL } from '../../components/specs-styles'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/WithProject'
import { testDataPath, testDataSetPath } from '../../paths'
import { seesLess } from '../../permissions'
import { useVersionTimes } from '../../versions/parts'
import { TestsNav } from '../parts'
import { EditSetDialog, MadeUpDialog, UploadDialog } from './dialogs'
import { dataProblem, isMoving, nextLook, WAY_KEYS } from './model'
import { Chip, StateChip, WAY_ICONS, WayCards } from './parts'
import { useMadeUp } from './use-made-up'

export interface TestDataViewProps {
  list: TestDataSetList
  at: { orgSlug: string; projectKey: string }
  /** The person who looks. */
  me: string | null
  onEdit(set: TestDataSet): void
  onDelete(set: TestDataSet): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function TestDataView({ list, at, me, onEdit, onDelete }: TestDataViewProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const mayMake = list.mayWrite && list.enabled
  const rowOf = (set: TestDataSet): RowWords => {
    const Icon = WAY_ICONS[set.way]
    const actions: RowAction[] = list.mayWrite
      ? [
          { id: 'edit', label: t('specs.tests.data.edit.title'), icon: Pencil, run: () => onEdit(set) },
          // whoever made it, or an admin of the project
          ...(list.mayManage || (me !== null && set.createdBy?.id === me) ? [{ id: 'delete', label: t('specs.tests.data.delete.button'), icon: Trash2, danger: true, apart: true, run: () => onDelete(set) }] : []),
        ]
      : []
    const real = set.way === 'real' ? <Chip key="real" tone="bad" data="real">{t('specs.tests.data.real.chip')}</Chip> : null
    const state = set.state === 'ready' ? null : <StateChip key="state" state={set.state} />
    return {
      id: set.id,
      name: set.name,
      href: testDataSetPath(at.orgSlug, at.projectKey, set.id),
      symbol: <Icon />,
      second: [
        t(WAY_KEYS[set.way].name),
        ...(set.rows > 0 ? [t('specs.tests.data.rowsIn', { count: set.rows, rows: formatNumber(set.rows), tables: t('specs.tests.data.tables', { count: set.tables.length }) })] : []),
        ...(set.cases > 0 ? [t('specs.tests.data.usedIn', { count: set.cases })] : []),
        ...(set.usedBy === 'editors' ? [t('specs.tests.data.usedBy.editors')] : []),
      ].join(' · '),
      ...(real && state ? { chips: [real, state] as const } : real || state ? { chips: [real ?? state] as const } : {}),
      ...(set.keepUntil ? { facts: [t('specs.tests.data.until.short', { day: day(set.keepUntil) })] as const } : {}),
      actions,
    }
  }
  return (
    <>
      {!list.enabled && <Notice tone="info">{t('specs.tests.data.errors.off')}</Notice>}
      <WayCards current={null} real={list.real} hrefOf={mayMake ? (way) => testDataPath(at.orgSlug, at.projectKey, `?new=${way}`) : null} />
      {list.items.length === 0 ? (
        <p className="py-6 text-center text-label-sm text-secondary" data-test-data-empty="">{t(mayMake ? 'specs.tests.data.empty' : 'specs.tests.data.emptyReader')}</p>
      ) : (
        <RowList items={list.items} rowOf={rowOf} label={t('specs.tests.data.title')} problemOf={dataProblem} className={`${SPECS_PANEL} overflow-hidden`} />
      )}
    </>
  )
}

function TestData({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const wanted = new URLSearchParams(useShellSearch()).get('new')
  const way = TEST_DATA_WAYS.find((w) => w === wanted) ?? null
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const read = useCallback(() => client.call('specs.testData.list', { params }), [client, params])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const list = state.status === 'ready' ? state.value : null
  const [editing, setEditing] = useState<TestDataSet | null>(null)
  const [deleting, setDeleting] = useState<TestDataSet | null>(null)
  const madeUp = useMadeUp(org.orgId, project.id)
  const { session } = useSession()
  // the job says nothing to the page when it is done with a set
  const [looks, setLooks] = useState(0)
  const isWaiting = list?.items.some((s) => isMoving(s.state)) ?? false
  useEffect(() => {
    if (!isWaiting) return setLooks(0)
    const timer = setTimeout(() => void reload(true).then(() => setLooks((n) => n + 1)), nextLook(looks))
    return () => clearTimeout(timer)
  }, [isWaiting, looks, reload])
  const back = () => navigateShell(testDataPath(org.slug, project.key), { replace: true })
  const mayMake = list !== null && list.mayWrite && list.enabled
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label={t('specs.tests.data.title')} data-test-data-page="">
      <TestsNav orgSlug={org.slug} projectKey={project.key} current="data" />
      <p className="max-w-3xl text-label-sm text-secondary">{t('specs.tests.data.intro')}</p>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.tests.data.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={dataProblem(state.error)} onRetry={() => void reload(false)} />}
      {list && <TestDataView list={list} at={{ orgSlug: org.slug, projectKey: project.key }} me={session?.user.id ?? null} onEdit={setEditing} onDelete={setDeleting} />}
      {mayMake && way === 'made_up' && (
        <MadeUpDialog
          isAgentOn={madeUp.isOn}
          onClose={back}
          onAsk={(what) => {
            back()
            madeUp.ask(what, null)
          }}
        />
      )}
      {mayMake && (way === 'harmless' || (way === 'real' && list.real === 'allowed')) && (
        <UploadDialog key={way} way={way} params={params} client={client} onClose={back} onMade={(set) => leadOn(testDataSetPath(org.slug, project.key, set.id), { replace: true })} />
      )}
      {editing && (
        <EditSetDialog
          set={list?.items.find((s) => s.id === editing.id) ?? editing}
          params={params}
          client={client}
          mayChangeReal={list?.real === 'allowed' || memberAllows(org, 'test_data.real')}
          onClose={() => setEditing(null)}
          onStale={() => void reload(true)}
          onSaved={() => {
            setEditing(null)
            void reload(true)
          }}
        />
      )}
      {deleting && <DeleteSetDialog set={deleting} orgId={org.orgId} client={client} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); void reload(true) }} />}
    </section>
  )
}

export function DeleteSetDialog({ set, orgId, client, onClose, onDeleted }: { set: TestDataSet; orgId: string; client: SpecsClient; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const params = { orgId, setId: set.id }
  return (
    <DeleteForGood
      name="test-data-delete"
      row={set}
      read={() => client.call('specs.testData.get', { params })}
      inside={insideTestData}
      title={t('specs.tests.data.delete.title', { name: set.name })}
      description={({ cases }) => (cases > 0 ? t('specs.tests.data.delete.textUsed', { count: cases }) : t('specs.tests.data.delete.text'))}
      confirmLabel={t('specs.tests.data.delete.button')}
      busyLabel={t('specs.tests.data.delete.busy')}
      describe={dataProblem}
      onClose={onClose}
      remove={() => client.call('specs.testData.delete', { params })}
      onDeleted={onDeleted}
    />
  )
}

export default function TestDataPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) =>
        // not for somebody with a part of the project, nor for a guest
        seesLess(project) ? (
          <NotFoundPage />
        ) : (
          <ProjectFrame orgSlug={org.slug} project={project} current="tests" title={t('specs.tests.data.title')}>
            <TestData key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />
          </ProjectFrame>
        )
      }
    />
  )
}
