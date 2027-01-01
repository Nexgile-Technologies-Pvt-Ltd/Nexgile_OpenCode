/**
 * `/o/<slug>/settings/environments` (MCH-3, docs/cloud/environments.md): what the code of a repository needs, built ahead, so that a new workspace
 * starts with it. Behind `cloud.environments`.
 *
 * - The table: each environment with the state of its newest version, the version that new workspaces start from, its age, how long it took and how
 *   much of a disk it needs. Every member sees it.
 * - Below it the environment that was chosen (`?environment=`), with one of its versions (`EnvironmentBuild.tsx`): what ran, with the time of each
 *   step, what was understood of its files and what was not, and for who looks after environments (`mayManage`) the log, Build now, Stop, Change and
 *   Delete. Beside it the versions (MCH-4): Use again, the pin, and what one changed against the one before it.
 * - "Write it for me" (MCH-4, `EnvironmentProposals.tsx`): an agent writes the description of a repository, tries it and opens a pull request. For who
 *   looks after environments, where the organisation uses AI.
 *
 * The page reads again every three seconds while a build runs, and every half minute without one.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Package, Plus, WandSparkles } from 'lucide-react'
import type { EnvironmentView } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { LoadFailed } from '../components/LoadFailed'
import type { PagedListSnapshot } from '../components/paged-list'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsGuide } from '../components/SettingsGuide'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatShortDateTime } from '../format'
import { formatBytes } from '../usage-format'
import { EnvironmentBuild } from './EnvironmentBuild'
import { AddEnvironmentDialog } from './EnvironmentDialogs'
import { EnvironmentProposals, type WriteFor } from './EnvironmentProposals'
import { SHOW_PROPOSAL } from './environment-proposals-model'
import { ACTIVE_REFRESH_MS, builtText, chosenOf, environmentName, IDLE_REFRESH_MS, isFound, LISTED_AT_FIRST, LISTED_MORE, listedOf, repositoriesLine, runsNow, SHOW_ENVIRONMENT, SHOW_VERSION, stateOf, tookOf, tookText, TONES, versionIn } from './environments-model'

// On a phone each environment is a block: its name, its state, then the rest beside its own name
const TABLE_LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover md:[&_td]:py-3',
  'max-md:[&_thead]:sr-only max-md:[&_tbody_tr]:grid max-md:[&_tbody_tr]:grid-cols-1 max-md:[&_tbody_tr]:gap-1 max-md:[&_tbody_tr]:p-3 max-md:[&_td]:p-0',
  'max-md:[&_td:empty]:hidden',
].join(' ')

/** Chooses what is looked at without leaving the page: the address names it, so that it can be sent to somebody. */
function address(changes: ReadonlyArray<readonly [name: string, value: string | number | null]>): void {
  const search = new URLSearchParams(window.location.search)
  for (const [name, value] of changes) {
    if (value === null) search.delete(name)
    else search.set(name, String(value))
  }
  navigateShell(window.location.pathname + (search.size > 0 ? `?${search}` : ''), { replace: true })
}
/** An environment and one of its versions. */
const show = (environment: string | null, version: number | null = null) => address([[SHOW_ENVIRONMENT, environment], [SHOW_VERSION, version]])

/** What was chosen stands below the table: on a phone, or below many rows, somebody who pressed a row would not see that anything happened. */
const bringIntoView = () => requestAnimationFrame(() => {
  const block = document.querySelector('[data-environment]')
  if (block && block.getBoundingClientRect().top > window.innerHeight * 0.75) block.scrollIntoView({ block: 'start' })
})

export default function EnvironmentsPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const search = new URLSearchParams(useShellSearch())
  const asked = search.get(SHOW_ENVIRONMENT)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const [adding, setAdding] = useState(false)
  const [writeFor, setWriteFor] = useState<WriteFor | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const list = useLoaded(`environments:${org.orgId}`, () => platform.call('environments.list', { params: { orgId: org.orgId } }))
  const answer = list.state.status === 'ready' ? list.state.data : null
  const items = answer?.items ?? []
  usePeriodicRefresh(list.refresh, items.some(runsNow) ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS)
  const chosen = chosenOf(items, asked)
  const [shown, setShown] = useState(LISTED_AT_FIRST)
  const [text, setText] = useState('')
  const listed = listedOf(items, shown, chosen, text.trim() !== '')
  const mayManage = answer?.mayManage ?? false
  const mayWrite = mayManage && answer !== null && answer.supported && usesAi
  const { refresh } = list
  const onAdded = useCallback(() => refresh(), [refresh])

  /** The one that was changed is shown at once; the list follows with the next answer. */
  const put = (environment: EnvironmentView) => {
    if (answer) list.set({ ...answer, items: items.some(e => e.id === environment.id) ? items.map(e => (e.id === environment.id ? environment : e)) : [...items, environment] })
    list.refresh()
  }

  const inline = (label: string) => <span className="text-tertiary md:hidden">{label}: </span>
  const now = serverNow()
  const columns: Column<EnvironmentView>[] = [
    {
      key: 'name',
      header: t('web.settings.environments.columnRepository'),
      cell: (e) => {
        const [name, whole] = [environmentName(e), repositoriesLine(e)]
        return (
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <button
              type="button"
              aria-current={e.id === chosen?.id ? 'true' : undefined}
              className={`rounded-sm text-left font-semibold [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${e.id === chosen?.id ? 'text-accent' : ''}`}
              onClick={() => { setNotice(null); show(e.id); bringIntoView() }}
              data-environment-open={e.id}
              {...nameProps(name)}
            />
            {whole !== name && <span className="text-caption text-tertiary [overflow-wrap:anywhere]">{whole}</span>}
          </span>
        )
      },
    },
    {
      key: 'state',
      header: t('web.settings.environments.columnState'),
      cell: (e) => {
        const { tone, key, values } = stateOf(e)
        return <span className={`inline-block rounded-full px-2.5 py-0.5 text-caption font-medium ${TONES[tone]}`} data-environment-state={tone}>{t(key, values)}</span>
      },
    },
    {
      key: 'used',
      header: t('web.settings.environments.columnUsed'),
      cell: e => (e.used ? <>{inline(t('web.settings.environments.columnUsed'))}{t('web.settings.environments.version', { number: e.used.number })}{e.pin && <span className="text-tertiary" data-environment-pinned="">, {t('web.settings.environments.pinnedShort')}</span>}</> : null),
    },
    {
      key: 'built',
      header: t('web.settings.environments.columnBuilt'),
      cell: e => (e.used?.endedAt ? <>{inline(t('web.settings.environments.columnBuilt'))}<time dateTime={e.used.endedAt} title={formatShortDateTime(e.used.endedAt, locale) ?? undefined}>{builtText(e.used.endedAt, now, locale)}</time></> : null),
    },
    {
      key: 'took',
      header: t('web.settings.environments.columnTook'),
      cell: (e) => {
        const took = tookOf(e)
        return took && <>{inline(t('web.settings.environments.columnTook'))}{'step' in took ? t('web.settings.environments.stoppedAtStep', { step: took.step }) : tookText(took.seconds, locale)}</>
      },
    },
    { key: 'size', header: t('web.settings.environments.columnSize'), cell: e => (e.used?.bytes ? <>{inline(t('web.settings.environments.columnSize'))}{formatBytes(e.used.bytes, locale)}</> : null) },
  ]
  const snapshot: PagedListSnapshot<EnvironmentView> = { status: 'ready', items: listed, hasMore: listed.length < items.length, loadingMore: false, error: null, page: null }

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.environments.title')}>{t('web.settings.environments.description')} <SettingsGuide guide="workspace-machines" section="built-ahead" /></SettingsPageHeading>
        {mayManage && answer?.supported && (
          <div className="flex flex-wrap gap-2 max-sm:w-full">
            {mayWrite && (
              <SecondaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => { setNotice(null); setWriteFor({}) }} data-environment-write="">
                <WandSparkles aria-hidden="true" className="size-4" />
                {t('web.settings.environments.write.button')}
              </SecondaryButton>
            )}
            <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => { setNotice(null); setAdding(true) }} data-environment-add="">
              <Plus aria-hidden="true" className="size-4" />
              {t('web.settings.environments.add')}
            </PrimaryButton>
          </div>
        )}
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      {answer && !answer.supported && <Notice tone="info">{t('web.settings.environments.notSupported')}</Notice>}
      <SettingsCard id="settings-environments" title={<>{t('web.settings.environments.list')}{answer && <ListCount count={items.length} />}</>} icon={Package}>
        {list.state.status === 'loading' && <SettingsTableSkeleton />}
        {list.state.status === 'error' && <LoadFailed error={list.state.error} onRetry={list.reload} name="environments" />}
        {answer && (
          <SettingsTable
            name="environments"
            caption={t('web.settings.environments.list')}
            columns={columns}
            snapshot={snapshot}
            rowKey={(e: EnvironmentView) => e.id}
            rowLabel={environmentName}
            emptyText={<ListEmpty icon={Package} title={t('web.settings.environments.empty')}>{t(mayManage ? 'web.settings.environments.emptyHelp' : 'web.settings.environments.emptyAsk')}</ListEmpty>}
            onLoadMore={() => setShown(n => n + LISTED_MORE)}
            filter={items.length > LISTED_AT_FIRST ? { label: t('web.settings.environments.search'), match: isFound, onSearch: setText } : undefined}
            onRetry={list.reload}
            className={TABLE_LAYOUT}
          />
        )}
      </SettingsCard>
      {mayWrite && (
        <EnvironmentProposals
          asked={search.get(SHOW_PROPOSAL)}
          writeFor={writeFor}
          onWrite={setWriteFor}
          onShow={id => address([[SHOW_PROPOSAL, id]])}
          onAdded={onAdded}
          onShowEnvironment={id => show(id)}
        />
      )}
      {chosen && (
        <EnvironmentBuild
          key={chosen.id}
          environment={chosen}
          version={chosen.id === asked ? versionIn(search.get(SHOW_VERSION)) : null}
          mayManage={mayManage}
          supported={answer?.supported ?? false}
          onVersion={number => show(chosen.id, number)}
          onWrite={mayWrite && chosen.repositories.length === 1 && !chosen.repositories[0]!.removed ? () => setWriteFor({ repository: chosen.repositories[0]!, folder: chosen.folder, size: chosen.resourceClass }) : undefined}
          onChanged={put}
          onStale={list.refresh}
          onDeleted={() => {
            setNotice(t('web.settings.environments.deleted', { name: environmentName(chosen) }))
            if (answer) list.set({ ...answer, items: items.filter(e => e.id !== chosen.id) })
            show(null)
            list.refresh()
          }}
        />
      )}
      {adding && (
        <AddEnvironmentDialog
          orgId={org.orgId}
          orgSlug={org.slug}
          onClose={() => setAdding(false)}
          onAdded={(environment) => {
            setAdding(false)
            setNotice(t('web.settings.environments.added', { name: environmentName(environment) }))
            put(environment)
            show(environment.id)
          }}
          onShow={(id) => {
            setAdding(false)
            list.refresh()
            show(id)
          }}
        />
      )}
    </SettingsColumn>
  )
}
