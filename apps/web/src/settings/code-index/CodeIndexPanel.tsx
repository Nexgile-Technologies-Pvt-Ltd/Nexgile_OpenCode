/**
 * WIS-1: the card "Index of your code" on `/o/<slug>/settings/git` (`cloud.platform_code_index`, docs/cloud/code-index-on-the-platform.md): of which commit the platform has an index
 * of each repository, how old and how large it is, and why one is missing. Every member reads it, each only the repositories that they may open. Owners and admins
 * (`git.installation.manage`) tick repositories and press **Build now** or **Remove**, and say whether all repositories are in it or only those that somebody adds. While
 * something is built the card is read again every few seconds.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, FileSearch } from 'lucide-react'
import type { HostedCodeFilter, HostedCodeIndex, RouteResponse, ROUTES } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useNow } from '../../shell/use-now'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { apart } from '../../shell/display'
import { someOf } from '../../specs/some-of'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { KnowledgeGuide } from '../../cloud/KnowledgeGuide'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsTable } from '../components/SettingsTable'
import { usePagedList, useSaidBeside } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useSettled } from '../components/use-settled'
import { reportSettingsProblem } from '../settings-crash'
import type { SettingsProblem } from '../settings-errors'
import { askEach, codeIndexProblem, countOf, FILTERS, filtersOf, isRemovable, rereadMs, totalOf } from './code-index-model'
import { codeIndexColumns } from './code-index-columns'
import { ScopeDialog } from './ScopeDialog'

type Page = RouteResponse<(typeof ROUTES)['codeIndex.list']>
const PAGE = 50
/** So many empty pages are passed over by themselves: the reader may not open what stood on them. */
const EMPTY_PAGES = 10
/** From so many repositories on there is a search. */
const SEARCH_FROM = 6

const keyOf = (row: HostedCodeIndex): string => row.repositoryId
const labelOf = (row: HostedCodeIndex): string => row.fullName

async function readPage(orgId: string, filter: HostedCodeFilter, query: string, cursor: string | undefined): Promise<Page> {
  let page = await platform.call('codeIndex.list', { params: { orgId }, query: { limit: PAGE, state: filter, ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) } })
  for (let more = 0; more < EMPTY_PAGES && page.items.length === 0 && page.nextCursor !== null; more += 1) {
    page = await platform.call('codeIndex.list', { params: { orgId }, query: { limit: PAGE, state: filter, ...(query ? { query } : {}), cursor: page.nextCursor } })
  }
  return page
}

function problemOf(error: unknown): SettingsProblem {
  const problem = codeIndexProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

export function CodeIndexPanel() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [filter, setFilter] = useState<HostedCodeFilter>('wanted')
  const [text, setText] = useState('')
  const query = useSettled(text.trim().slice(0, 100), 300)
  const [snapshot, list] = usePagedList<HostedCodeIndex, Page>(`code-index:${org.orgId}:${filter}:${query}`, (cursor) => readPage(org.orgId, filter, query, cursor), { keyOf, quiet: true })
  const said = useSaidBeside<HostedCodeIndex, Page>(snapshot)
  const settings = said?.settings
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [asking, setAsking] = useState<{ done: number; all: number } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [removing, setRemoving] = useState<readonly HostedCodeIndex[] | null>(null)
  const [isChoosing, setIsChoosing] = useState(false)
  usePeriodicRefresh(() => { if (!asking) void list.refresh() }, rereadMs(settings))

  const { items } = snapshot
  const chosen = useMemo(() => items.filter((row) => ticked.has(row.repositoryId)), [items, ticked])
  const mayManage = settings?.mayManage === true
  const isBusy = asking !== null
  const toggle = useCallback((one: string) => setTicked((before) => {
    const next = new Set(before)
    if (!next.delete(one)) next.add(one)
    return next
  }), [])
  const areAll = items.length > 0 && chosen.length === items.length
  const toggleAll = useCallback(() => setTicked(areAll ? new Set() : new Set(items.map(keyOf))), [areAll, items])
  const [now] = useNow()
  const columns = useMemo(
    () => codeIndexColumns(now, t, mayManage ? { chosen: ticked, areAll, isBusy, toggle, toggleAll } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the words of a language and the time of an answer; both are others at each render
    [now, i18n.language, items, mayManage, ticked, areAll, isBusy, toggle, toggleAll],
  )

  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => { isHere.current = false }
  }, [])
  /** Asks for one row after the other, and shows each answer. Those that are done are not ticked any more. */
  async function each(rows: readonly HostedCodeIndex[], route: 'codeIndex.build' | 'codeIndex.remove'): Promise<{ done: string[]; error: unknown }> {
    setNotice(null)
    setProblem(null)
    setAsking({ done: 0, all: rows.length })
    const answer = await askEach(rows.map(keyOf), async (repositoryId) => {
      const { index } = await platform.call(route, { params: { orgId: org.orgId, repositoryId } })
      if (isHere.current) list.update((all) => all.map((row) => (row.repositoryId === repositoryId ? index : row)))
    }, (done) => setAsking({ done, all: rows.length }))
    setAsking(null)
    setTicked((before) => new Set([...before].filter((one) => !answer.done.includes(one))))
    void list.refresh()
    return answer
  }
  const nameOf = (rows: readonly HostedCodeIndex[], [first]: readonly string[]) => apart(rows.find((row) => row.repositoryId === first)?.fullName ?? '')
  const tell = (key: 'web.settings.git.codeIndex.builds' | 'web.settings.git.codeIndex.removed', rows: readonly HostedCodeIndex[], done: readonly string[]) => {
    if (done.length > 0) setNotice(t(key, { count: done.length, number: formatNumber(done.length), name: nameOf(rows, done) }))
  }
  async function build() {
    if (isBusy || chosen.length === 0 || !settings?.supported) return
    const { done, error } = await each(chosen, 'codeIndex.build')
    tell('web.settings.git.codeIndex.builds', chosen, done)
    if (error) setProblem(problemOf(error))
  }
  async function remove(rows: readonly HostedCodeIndex[]) {
    const { done, error } = await each(rows, 'codeIndex.remove')
    if (error) {
      // the dialog says why, and asks for the rest at a second press
      setRemoving(rows.filter((row) => !done.includes(row.repositoryId)))
      throw error
    }
    setRemoving(null)
    tell('web.settings.git.codeIndex.removed', rows, done)
  }

  const removable = chosen.filter(isRemovable)
  const canBuild = !isBusy && chosen.length > 0 && settings?.supported === true
  const canRemove = !isBusy && removable.length > 0
  const total = settings ? totalOf(settings.counts) : 0
  const outside = settings ? countOf(settings.counts, 'off') : 0
  const overLimit = settings ? countOf(settings.counts, 'over_limit') : 0
  const pick = (next: HostedCodeFilter) => {
    setFilter(next)
    setTicked(new Set())
    setNotice(null)
    setProblem(null)
  }
  const searches = total >= SEARCH_FROM || text !== ''

  return (
    <div data-code-index="">
      <SettingsCard
        id={`${id}-title`}
        icon={FileSearch}
        title={t('web.settings.git.codeIndex.title')}
        toolbar={settings && total > 0 && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
            {searches && <ListSearch label={t('web.settings.git.codeIndex.search')} value={text} onChange={(next) => { setText(next); setTicked(new Set()) }} />}
            <select
              aria-label={t('web.settings.git.codeIndex.show.label')} value={filter} onChange={(event) => pick(event.target.value as HostedCodeFilter)} data-code-index-show=""
              className="h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {filtersOf(settings.counts, filter).map((one) => <option key={one} value={one}>{t(FILTERS[one], { number: formatNumber(countOf(settings.counts, one)) })}</option>)}
            </select>
          </div>
        )}
        footer={settings && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-label-sm text-secondary">
            <p className="min-w-0 flex-1 basis-64" data-code-index-scope={settings.scope}>{t(settings.scope === 'all' ? 'web.settings.git.codeIndex.scope.isAll' : 'web.settings.git.codeIndex.scope.isPicked')}</p>
            {mayManage && <SecondaryButton onClick={() => setIsChoosing(true)} data-code-index-change="">{t('web.settings.git.codeIndex.scope.change')}</SecondaryButton>}
          </div>
        )}
      >
        {settings && !settings.supported && <Notice tone="info">{t('web.settings.git.codeIndex.notSupported')}</Notice>}
        {said?.problem === 'host_unavailable' && <Notice tone="info">{t('web.settings.git.codeIndex.hostUnavailable')}</Notice>}
        {said?.problem === 'not_linked' && (
          <Notice tone="info">
            {t('web.settings.git.codeIndex.notLinked')}{' '}
            <a href="/account/git-accounts" className="inline-flex items-center gap-1 font-medium text-accent hover:underline" data-code-index-link-account="">
              {t('web.settings.git.commitNames.linkAccount')}
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </a>
          </Notice>
        )}
        {settings?.limit != null && overLimit > 0 && (
          <Notice tone="info"><span data-code-index-over-limit="">{t('web.settings.git.codeIndex.overLimit', { count: overLimit, number: formatNumber(overLimit), limit: formatNumber(settings.limit) })}</span></Notice>
        )}
        <SettingsTable
          name="code-index"
          caption={t('web.settings.git.codeIndex.title')}
          columns={columns}
          snapshot={snapshot}
          rowKey={keyOf}
          rowLabel={labelOf}
          emptyText={(
            <ListEmpty icon={FileSearch} title={t(query ? 'web.settings.table.noMatch' : filter === 'wanted' ? 'web.settings.git.codeIndex.empty' : 'web.settings.git.codeIndex.emptyState')}>
              {!query && filter === 'wanted' && outside > 0 && <SecondaryButton onClick={() => pick('off')} data-code-index-show-off="">{t('web.settings.git.codeIndex.showOff', { count: outside, number: formatNumber(outside) })}</SecondaryButton>}
            </ListEmpty>
          )}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
        />
        <p className="text-label-sm text-secondary">{t('web.settings.git.codeIndex.help')}</p>
        {mayManage && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <SecondaryButton onClick={() => void build()} disabled={!canBuild} data-code-index-build="">{t('web.settings.git.codeIndex.build')}</SecondaryButton>
            <SecondaryButton onClick={() => { if (canRemove) setRemoving(removable) }} disabled={!canRemove} data-code-index-remove="">{t('web.settings.git.codeIndex.remove')}</SecondaryButton>
            <span role="status" className="ms-1 text-label-sm text-secondary" data-code-index-chosen={chosen.length}>
              {asking
                ? asking.all > 1 ? t('web.settings.git.codeIndex.asking', { done: formatNumber(asking.done), all: formatNumber(asking.all) }) : t('web.shell.loading')
                : chosen.length > 0 ? t('web.settings.git.codeIndex.chosen', { count: chosen.length, number: formatNumber(chosen.length) }) : t('web.settings.git.codeIndex.tick')}
            </span>
          </div>
        )}
        {notice && <Notice tone="info"><span data-code-index-notice="">{notice}</span></Notice>}
        <ProblemNotice problem={problem} inline />
        <KnowledgeGuide part="code" />
      </SettingsCard>

      {removing && (
        <ConfirmDialog
          name="code-index-remove"
          danger
          title={removing.length === 1 ? t('web.settings.git.codeIndex.removing.title', { name: apart(removing[0]!.fullName) }) : t('web.settings.git.codeIndex.removing.titleMany', { count: removing.length, number: formatNumber(removing.length) })}
          description={(
            <>
              {removing.length > 1 && <p>{someOf(removing.map((row) => apart(row.fullName)), t)}</p>}
              <p>{t('web.settings.git.codeIndex.removing.text')}</p>
            </>
          )}
          confirmLabel={t('web.settings.git.codeIndex.remove')}
          busyLabel={t('web.settings.git.codeIndex.removing.busy')}
          describe={problemOf}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {isChoosing && settings && (
        <ScopeDialog
          scope={settings.scope}
          describe={problemOf}
          onSave={async (scope) => {
            const answer = await platform.call('codeIndex.update', { params: { orgId: org.orgId }, body: { scope } })
            list.change((page) => ({ ...page, settings: answer.settings }))
            setIsChoosing(false)
            setNotice(null)
            void list.refresh()
          }}
          onClose={() => setIsChoosing(false)}
        />
      )}
    </div>
  )
}
