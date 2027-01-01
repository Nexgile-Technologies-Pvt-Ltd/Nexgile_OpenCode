/**
 * A set of test data, `/o/:orgSlug/specs/:projectKey/tests/data/:setId` (OLD-8, docs/specs/test-data.md).
 *
 * - **Made up**: the rows of the plan, what each one tests and what should happen. A draft is kept as it is, or gets more rows like one
 *   that the person chose; the same seed gives the same rows.
 * - **Made harmless**: the page follows the files: they are read, a person decides about the columns, the rows are changed and checked,
 *   and a person looks at small groups and keeps them. What the check still finds stands at its column.
 * - **Real**: marked as real, with the reason and the last day.
 *
 * The state is the server's, so a second tab and a reload show the same; while the server works, the page looks again by itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type SpecProjectDetail, TEST_DATA_LIMITS, TEST_DATA_PLAN_LIMITS, type TestCaseSummary, type TestDataPlan, type TestDataRow, type TestDataSetDetail, type TestDataSetList } from '@nexgile/platform-client'
import { Bot, LoaderCircle, Pencil, Trash2 } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import NotFoundPage from '../../../shell/NotFoundPage'
import { useShownAs } from '../../../shell/was-here'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../../shell/router'
import { AGENT_DRAWER_ID } from '../../agent/chat/AgentDrawer'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../../agent/chat/drawer-state'
import { AtFoot, RefusedAtFoot, SaidAtFoot } from '../../components/AtFoot'
import { PageBar } from '../../components/PageBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { SPECS_LINK, SPECS_PANEL } from '../../components/specs-styles'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useSendOf } from '../../hooks/use-send'
import { WithProject } from '../../pages/WithProject'
import { testCasePath, testDataPath, testDataSetPath } from '../../paths'
import { seesLess } from '../../permissions'
import { useVersionTimes } from '../../versions/parts'
import { TestsNav } from '../parts'
import { ColumnsForm, SmallGroups } from './ColumnsForm'
import { EditSetDialog, UseInCaseDialog } from './dialogs'
import { dataProblem, FAILURE_KEYS, isMoving, isReal, moreLike, nextLook, STATE_KEYS, STATE_TONES } from './model'
import { RealDataNote, THUMB, WayCards } from './parts'
import { idColumn, RowsOfSet } from './RowsOfSet'
import { DeleteSetDialog } from './TestDataPage'

/** Rows that one press on "More like this" adds. */
export const MORE_ROWS = 3

/** The plan with more rows like the one with this id; asked again for the same row it is a larger number, and not a second entry. */
export function planWithMore(plan: TestDataPlan, table: string, id: string): TestDataPlan {
  const more = plan.more ?? []
  const at = more.findIndex((m) => m.table === table && m.id === id)
  return { ...plan, more: at === -1 ? [...more, { table, id, rows: MORE_ROWS }] : more.map((m, i) => (i === at ? { ...m, rows: Math.min(m.rows + MORE_ROWS, TEST_DATA_PLAN_LIMITS.more) } : m)) }
}

const MOVING_KEYS: Readonly<Record<'uploading' | 'reading' | 'working', string>> = {
  uploading: 'specs.tests.data.moving.uploading',
  reading: 'specs.tests.data.moving.reading',
  working: 'specs.tests.data.moving.working',
}

function Rules({ plan }: { plan: TestDataPlan }) {
  const { t } = useTranslation()
  if (plan.rules.length === 0) return null
  return (
    <ul className="flex min-w-0 max-w-4xl flex-col gap-1 text-label-sm text-secondary" aria-label={t('specs.tests.data.rules')} data-plan-rules={plan.rules.length}>
      {plan.rules.map((rule, i) => (
        <li key={i} className="wrap-anywhere">{rule.ref && <span className="font-mono text-accent">{rule.ref}</span>} <bdi>{rule.text}</bdi></li>
      ))}
    </ul>
  )
}

export interface SetViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  set: TestDataSetDetail
  real: TestDataSetList['real']
  isOn: boolean
  onSet(set: TestDataSetDetail): void
  onAgain(): void
}

export function SetView({ org, project, client, set, real, isOn, onSet, onAgain }: SetViewProps) {
  const { t, i18n } = useTranslation()
  const { day, dateTime } = useVersionTimes()
  const mayEdit = set.may.edit && isOn
  const params = { orgId: org.orgId, setId: set.id }
  const project_ = useRef({ orgId: org.orgId, projectId: project.id }).current
  const { busy, problem, send, clear } = useSendOf(dataProblem, onAgain)
  const [doing, setDoing] = useState<'keep' | 'more' | 'decide' | null>(null)
  const [said, setSaid] = useState<{ words: string; href?: string; link?: string } | null>(null)
  const [isChanging, setIsChanging] = useState(false)
  const [using, setUsing] = useState(false)

  // the table with the first rule, or the one of the address
  const wanted = new URLSearchParams(useShellSearch()).get('table')
  const ruled = set.plan ? set.tables.findIndex((one) => one.name.toLowerCase() === set.plan!.rules[0]?.table.toLowerCase()) : -1
  const first = Math.max(0, ruled)
  const table = wanted !== null && /^\d{1,2}$/.test(wanted) && Number(wanted) < set.tables.length ? Number(wanted) : first
  const own = set.tables[table]
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set())
  const [rows, setRows] = useState<readonly TestDataRow[]>([])
  const toTable = (to: number) => {
    setChosen(new Set())
    setRows([])
    navigateShell(testDataSetPath(org.slug, project.key, set.id, to === first ? '' : `?table=${to}`), { replace: true })
  }

  const act = (what: NonNullable<typeof doing>, action: () => Promise<void>) => {
    setDoing(what)
    setSaid(null)
    void send(async () => {
      try {
        await action()
      } finally {
        setDoing(null)
      }
    })
  }
  const keepSet = async () => onSet(await client.call('specs.testData.keep', { params, body: { version: set.version } }))
  const keep = () =>
    act('keep', async () => {
      await keepSet()
      setSaid({ words: t('specs.tests.data.keep.said') })
    })
  const isDraft = set.state === 'draft'
  const like = isDraft && own && set.plan ? moreLike(rows, chosen) : null
  const likeId = like?.cells[idColumn(set, table)] ?? null
  const more = () =>
    act('more', async () => {
      onSet(await client.call('specs.testData.setPlan', { params, body: { version: set.version, plan: planWithMore(set.plan!, own!.name, likeId!) } }))
      setChosen(new Set())
      setSaid({ words: t('specs.tests.data.more.said', { row: likeId!, count: MORE_ROWS }) })
    })
  const toUse = chosen.size > 0 ? [...chosen].sort((a, b) => a - b) : rows.filter((r) => r.case !== null).map((r) => r.number).slice(0, TEST_DATA_LIMITS.caseRows)
  const mayUse = mayEdit && (isDraft || set.state === 'ready') && toUse.length > 0 && toUse.length <= TEST_DATA_LIMITS.caseRows
  const isDeciding = set.state === 'deciding' || set.state === 'stopped' || (set.state === 'checked' && isChanging)

  return (
    <>
      {isReal(set) && <RealDataNote reason={set.reason} keepUntil={set.keepUntil} />}
      {set.plan && <Rules plan={set.plan} />}
      <WayCards current={set.way} real={real} hrefOf={mayEdit ? (way) => testDataPath(org.slug, project.key, `?new=${way}`) : null} />
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-secondary" data-set-facts="">
        <span>{t(set.usedBy === 'project' ? 'specs.tests.data.usedBy.forProject' : 'specs.tests.data.usedBy.forEditors')}</span>
        {!isReal(set) && <span>{set.keepUntil ? t('specs.tests.data.until.long', { day: day(set.keepUntil) }) : set.state !== 'ready' ? t('specs.tests.data.until.unkept', { count: TEST_DATA_LIMITS.draftDays }) : t('specs.tests.data.until.none')}</span>}
        {set.filesDeletedAt ? <span data-files-deleted="">{t('specs.tests.data.files.deleted', { time: dateTime(set.filesDeletedAt) })}</span> : set.filesDeletedBy && <span data-files-until="">{t('specs.tests.data.files.until', { time: dateTime(set.filesDeletedBy) })}</span>}
        {set.keptAt && set.keptBy?.name && <span>{t('specs.tests.data.keptBy', { name: set.keptBy.name, time: dateTime(set.keptAt) })}</span>}
        {set.cases > 0 && <span>{t('specs.tests.data.usedIn', { count: set.cases })}</span>}
      </p>
      <AtFoot>
        <SaidAtFoot onDismiss={() => setSaid(null)} data-said="">
          {said && <>{said.words}{said.href && <> <ShellLink href={said.href} className={SPECS_LINK}>{said.link}</ShellLink></>}</>}
        </SaidAtFoot>
        {problem && <RefusedAtFoot onDismiss={clear}><SpecsProblemNotice problem={problem} /></RefusedAtFoot>}
      </AtFoot>

      {(set.state === 'uploading' || set.state === 'reading' || set.state === 'working') && (
        <div role="status" className={`${SPECS_PANEL} flex min-w-0 items-start gap-3 p-4 text-label-sm`} data-moving={set.state}>
          <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin text-accent" />
          <p className="min-w-0 wrap-anywhere">{t(MOVING_KEYS[set.state])}</p>
        </div>
      )}
      {set.state === 'failed' && set.failure && (
        <div data-failed={set.failure.code}>
          <Notice>{t(FAILURE_KEYS[set.failure.code], { table: set.failure.table ?? '', row: formatNumber(set.failure.row ?? 0, { locale: i18n.language || 'en' }), max: formatNumber(set.failure.code === 'too_many_rows' ? TEST_DATA_LIMITS.rows : TEST_DATA_LIMITS.columns), hours: TEST_DATA_LIMITS.originalHours })}</Notice>
        </div>
      )}
      {set.state === 'stopped' && <Notice>{t('specs.tests.data.stopped')}</Notice>}
      {set.state === 'checked' && !isChanging && (
        <section aria-label={t(STATE_KEYS.checked)} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-checked="">
          <p className="text-label-sm font-medium">{t('specs.tests.data.checked.title')}</p>
          <SmallGroups set={set} />
          <p className="max-w-3xl text-label-sm text-secondary">{t('specs.tests.data.checked.law')}</p>
          {mayEdit && (
            <div className="flex flex-wrap gap-2">
              <PrimaryButton className={THUMB} disabled={busy} aria-disabled={busy} onClick={keep} data-keep="">{t(doing === 'keep' ? 'specs.tests.data.keep.busy' : 'specs.tests.data.keep.checked')}</PrimaryButton>
              {!set.filesDeletedAt && <SecondaryButton className={THUMB} disabled={busy} onClick={() => setIsChanging(true)} data-change-columns="">{t('specs.tests.data.columns.change')}</SecondaryButton>}
            </div>
          )}
        </section>
      )}
      {isDeciding &&
        (mayEdit ? (
          <ColumnsForm
            // a new name or day of the set is another version too, and takes nobody's choices away
            key={JSON.stringify([set.id, set.decisions])}
            set={set}
            busy={busy}
            onDecide={(decisions) =>
              act('decide', async () => {
                onSet(await client.call('specs.testData.decide', { params, body: { version: set.version, decisions } }))
                setIsChanging(false)
              })
            }
          />
        ) : (
          <p className="text-label-sm">{t('specs.tests.data.columns.waiting')}</p>
        ))}
      {own && !isDeciding && (
        <RowsOfSet
          key={`${set.id} ${table}`}
          orgId={org.orgId}
          set={set}
          client={client}
          table={table}
          onTable={toTable}
          chosen={chosen}
          onChosen={setChosen}
          onRows={setRows}
          mayChoose={mayEdit && (isDraft || set.state === 'ready')}
          onStale={onAgain}
        >
          {mayEdit && (isDraft || set.state === 'ready') && (
            <div className={`flex min-w-0 flex-wrap items-center gap-2 pt-1 ${chosen.size > 0 ? 'sticky bottom-3 z-10 -mx-2 rounded-lg bg-raised px-2 pb-1 shadow-elev-2' : ''}`}>
              {isDraft && <PrimaryButton className={THUMB} disabled={busy} aria-disabled={busy} onClick={keep} data-keep="">{doing === 'keep' ? t('specs.tests.data.keep.busy') : t(set.tables.length > 1 ? 'specs.tests.data.keep.all' : 'specs.tests.data.keep.button', { count: set.rows, rows: formatNumber(set.rows) })}</PrimaryButton>}
              {likeId && <SecondaryButton className={THUMB} disabled={busy} aria-disabled={busy} onClick={more} data-more-like={likeId}>{doing === 'more' ? t('specs.tests.data.more.busy') : t('specs.tests.data.more.button', { row: likeId })}</SecondaryButton>}
              <SecondaryButton className={THUMB} disabled={busy || !mayUse} onClick={() => setUsing(true)} data-use-in-case="">{chosen.size > 0 ? t('specs.tests.data.use.buttonChosen', { count: chosen.size }) : t('specs.tests.data.use.button')}</SecondaryButton>
            </div>
          )}
        </RowsOfSet>
      )}
      {using && own && (
        <UseInCaseDialog
          set={set}
          table={{ position: table, name: own.name }}
          rows={toUse}
          params={project_}
          client={client}
          keep={isDraft ? keepSet : null}
          onClose={() => setUsing(false)}
          onStale={onAgain}
          onUsed={(testCase: TestCaseSummary) => {
            setUsing(false)
            setChosen(new Set())
            setSaid({ words: t('specs.tests.data.use.said', { case: testCase.key, count: toUse.length }), href: testCasePath(org.slug, project.key, testCase.number), link: t('specs.tests.data.use.open', { case: testCase.key }) })
            onAgain()
          }}
        />
      )}
    </>
  )
}

function TestDataSetController({ org, project, setId, client }: { org: CurrentOrg; project: SpecProjectDetail; setId: string; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const drawer = useAgentDrawer()
  const read = useCallback(async () => {
    const [set, list] = await Promise.all([
      client.call('specs.testData.get', { params: { orgId: org.orgId, setId } }),
      client.call('specs.testData.list', { params: { orgId: org.orgId, projectId: project.id } }),
    ])
    return { set, real: list.real, isOn: list.enabled }
  }, [client, org.orgId, project.id, setId])
  const { state, reload } = useQuietRead(read, org.orgId, project.id, { isGone: true })
  // what a press answered, until the page has read it again
  const [answered, setAnswered] = useState<TestDataSetDetail | null>(null)
  const loaded = state.status === 'ready' ? state.value : null
  const set = loaded ? (answered && answered.version > loaded.set.version ? answered : loaded.set) : null
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null)
  const [looks, setLooks] = useState(0)
  const isWaiting = set !== null && isMoving(set.state)
  useEffect(() => {
    if (!isWaiting) return setLooks(0)
    const timer = setTimeout(() => void reload(true).then(() => setLooks((n) => n + 1)), nextLook(looks))
    return () => clearTimeout(timer)
  }, [isWaiting, looks, reload])
  const again = useCallback(() => void reload(true), [reload])
  const problem = state.status === 'error' ? dataProblem(state.error) : null
  useShownAs(set?.projectId === project.id ? set.name : null)
  // a set of another project, or one that is deleted or not for this person: one answer
  if (problem?.gone || (set && set.projectId !== project.id)) return <NotFoundPage />
  const title = set?.name ?? t('specs.tests.data.title')
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="tests"
      title={title}
      bar={
        <PageBar
          title={title}
          headingRef={heading}
          state={set && { label: t(STATE_KEYS[set.state]), tone: STATE_TONES[set.state] }}
          fact={set && isReal(set) ? t('specs.tests.data.real.chip') : null}
          actions={[drawer.project !== null && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), expanded: drawer.open, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: (from) => toggleAgentDrawer({ from }) }]}
          menu={[
            {
              id: 'set',
              label: t('specs.tests.data.title'),
              entries: [
                set?.may.edit && { id: 'edit', label: t('specs.tests.data.edit.title'), icon: Pencil, onSelect: () => setDialog('edit') },
                set?.may.delete && { id: 'delete', label: t('specs.tests.data.delete.button'), icon: Trash2, danger: true, onSelect: () => setDialog('delete') },
              ],
            },
          ]}
        />
      }
    >
      <div className="flex min-w-0 flex-col gap-4" data-test-data-set={set?.state ?? ''} data-wide="">
        <TestsNav orgSlug={org.slug} projectKey={project.key} current="data" />
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.tests.data.loading')} />}
        {problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />}
        {loaded && !loaded.isOn && <Notice tone="info">{t('specs.tests.data.errors.off')}</Notice>}
        {loaded && set && <SetView org={org} project={project} client={client} set={set} real={loaded.real} isOn={loaded.isOn} onSet={(next) => { setAnswered(next); again() }} onAgain={again} />}
      </div>
      {dialog === 'edit' && set && (
        <EditSetDialog
          set={set}
          params={{ orgId: org.orgId }}
          client={client}
          mayChangeReal={memberAllows(org, 'test_data.real')}
          onClose={() => setDialog(null)}
          onStale={again}
          onSaved={(next) => {
            setAnswered(next)
            setDialog(null)
            again()
          }}
        />
      )}
      {dialog === 'delete' && set && <DeleteSetDialog set={set} orgId={org.orgId} client={client} onClose={() => setDialog(null)} onDeleted={() => leadOn(testDataPath(org.slug, project.key), { isGone: true })} />}
    </ProjectFrame>
  )
}

export default function TestDataSetPage({ projectKey, setId, client = platform }: { projectKey: string; setId: string; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) =>
        seesLess(project) ? <NotFoundPage /> : <TestDataSetController key={`${org.orgId}:${project.id}:${setId}`} org={org} project={project} setId={setId} client={client} />
      }
    />
  )
}
