/** The projects of a scanner (SCN-3): which are read, and which repository each one is. A project without a repository stays unread until somebody says it. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Search } from 'lucide-react'
import type { FindingSource, FindingSourceProject, FindingSourceProjects } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { LoadingRows } from '../../shell/LoadingState'
import { useTypedSearch } from '../../shell/use-typed-search'
import type { RepositoryChoice } from '../repositories'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { FIELD, NotRead, Refused } from './parts'
import { securityProblem } from './problems'
import { isByRepository, problemWord } from './scanner-words'
import type { SecurityClient } from './use-findings'

const PER_PAGE = 50
type Only = 'unplaced' | 'troubled'

function Project({ project, repositories, mayManage, isPlaced, busy, onSet }: {
  project: FindingSourceProject
  repositories: readonly RepositoryChoice[] | null
  mayManage: boolean
  /** Its repository is the project itself. */
  isPlaced: boolean
  busy: boolean
  onSet(next: { isOn: boolean; repositoryId?: string | null }): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { name, url, branch, repository, isOn, isThere, problem, lastReadAt, open } = project
  const says = [branch && written(branch), isThere ? null : t('web.security.scanners.project.gone'), isOn ? (lastReadAt ? t('web.security.scanners.read', { time: formatDateTime(lastReadAt) }) : t('web.security.scanners.neverRead')) : t('web.security.scanners.project.off'), open > 0 && t('web.security.scanners.open', { count: open, number: formatNumber(open) })].filter(Boolean).join(' · ')
  const isListed = repository === null || repositories?.some((one) => one.id === repository.id)
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border py-2.5 last:border-b-0" data-project={project.id} data-project-on={String(isOn)}>
      <div className="flex min-w-0 flex-1 basis-60 flex-col">
        <span id={`${id}-name`} dir="auto" className="text-label font-medium wrap-anywhere">{url ? <a href={url} target="_blank" rel="noreferrer" className="rounded-sm outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent">{written(name)}<ExternalLink aria-hidden="true" className="ms-1 inline size-3 shrink-0" /><span className="sr-only"> {t('web.security.detail.newTab')}</span></a> : written(name)}</span>
        <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{says}</span>
        {problem && <span className="text-label-sm text-destructive" data-project-problem={problem}>{problemWord(t, problem)}</span>}
        {isPlaced ? null : mayManage ? (
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={`${id}-repository`} className="text-label-sm text-secondary">{t('web.security.scanners.project.repository')}</label>
            <select id={`${id}-repository`} value={repository?.id ?? ''} disabled={busy || repositories === null} aria-describedby={`${id}-name`} onChange={({ target }) => onSet({ isOn: target.value !== '', repositoryId: target.value || null })} className={`${FIELD} h-9 min-w-0 max-w-full flex-1 basis-40 sm:max-w-72`} data-project-repository="">
              <option value="">{t('web.security.scanners.project.none')}</option>
              {!isListed && <option value={repository!.id}>{written(repository!.fullName)}</option>}
              {repositories?.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </span>
        ) : <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{repository ? t('web.security.scanners.project.of', { repository: written(repository.fullName) }) : t('web.security.scanners.project.none')}</span>}
      </div>
      {mayManage && <SettingsSwitch checked={isOn} disabled={busy || (!isPlaced && repository === null)} aria-label={t('web.security.scanners.project.isRead')} aria-describedby={`${id}-name`} onChange={({ target }) => onSet({ isOn: target.checked })} data-project-switch="" />}
    </li>
  )
}

export function ScannerProjects({ client, orgId, source, repositories, mayManage, onChanged }: {
  client: SecurityClient
  orgId: string
  source: FindingSource
  repositories: readonly RepositoryChoice[] | null
  mayManage: boolean
  onChanged(words: string): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const [words, setWords] = useTypedSearch(query, setQuery)
  const [only, setOnly] = useState<Only | null>(null)
  const isPlaced = isByRepository(source.kind)
  const ask = { limit: PER_PAGE, ...(query.trim() && { query: query.trim() }), ...(only && { only }) }
  const key = JSON.stringify([source.id, ask])
  const first = useAnswer<FindingSourceProjects>(key, (signal) => client.call('security.sources.projects', { params: { orgId, sourceId: source.id }, query: ask }, { signal }))
  const [more, setMore] = useState<{ key: string; items: readonly FindingSourceProject[]; next: string | null } | null>(null)
  const next = useStep()
  const step = useStep()
  const { again } = first
  // the scanner was read, or its projects were placed: the first page is asked again, and the later ones begin anew
  const seen = `${source.lastReadAt ?? ''}:${source.version}:${source.projects.all}`
  const [read, setRead] = useState(seen)
  useEffect(() => {
    if (read === seen) return
    setRead(seen)
    again()
  }, [read, seen, again])
  const later = more?.key === key ? more : null
  const known = new Set(first.value?.items.map((one) => one.id))
  const items = [...(first.value?.items ?? []), ...(later?.items.filter((one) => !known.has(one.id)) ?? [])]
  const cursor = later ? later.next : (first.value?.nextCursor ?? null)
  const put = useCallback((project: FindingSourceProject) => {
    const withIt = <T extends { id: string }>(all: readonly T[]) => all.map((one) => (one.id === project.id ? { ...one, ...project } : one))
    if (first.value) first.put({ ...first.value, items: withIt(first.value.items) })
    setMore((last) => last && { ...last, items: withIt(last.items) })
  }, [first])
  const showMore = () => next.run(async () => {
    const page = await client.call('security.sources.projects', { params: { orgId, sourceId: source.id }, query: { ...ask, cursor: cursor! } })
    setMore({ key, items: [...(later?.items ?? []), ...page.items], next: page.nextCursor })
  })
  const set = (project: FindingSourceProject, body: { isOn: boolean; repositoryId?: string | null }) => step.run(async () => {
    try {
      const now = await client.call('security.sources.project', { params: { orgId, sourceId: source.id, projectId: project.id }, body })
      put(now)
      onChanged(t(now.isOn ? 'web.security.scanners.project.saidOn' : 'web.security.scanners.project.saidOff', { name: written(now.name) }))
    } catch (error) {
      if (securityProblem(error).isOld) again()
      throw error
    }
  })
  const isMany = source.projects.all > 10 || query !== '' || words !== ''
  const { unplaced, troubled } = source.projects
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-scanner-projects="">
      {(isMany || unplaced > 0 || troubled > 0 || only) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isMany && (
            <span className="relative flex w-full min-w-0 sm:w-64" style={hintRoom(t('web.security.scanners.project.find'))}>
              <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
              <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.security.scanners.project.find')} placeholder={t('web.security.scanners.project.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-find-project="" />
            </span>
          )}
          <label htmlFor={`${id}-only`} className="sr-only">{t('web.security.scanners.project.show')}</label>
          <select id={`${id}-only`} value={only ?? ''} onChange={({ target }) => setOnly((target.value || null) as Only | null)} className={`${FIELD} h-9`} data-only-projects="">
            <option value="">{t('web.security.scanners.project.all')}</option>
            {!isPlaced && <option value="unplaced">{t('web.security.scanners.project.unplaced')}</option>}
            <option value="troubled">{t('web.security.scanners.project.troubled')}</option>
          </select>
        </div>
      )}
      {first.error !== null && <NotRead error={first.error} reading={first.reading} onRetry={again} />}
      {!first.value && first.error === null && <LoadingRows label={t('web.security.scanners.project.reading')} />}
      {first.value && items.length === 0 && <p className="text-label-sm text-secondary" data-no-projects="">{t(query || only ? 'web.security.scanners.project.nothing' : 'web.security.scanners.project.noneYet')}</p>}
      {items.length > 0 && <ul role="list" aria-busy={first.isOther || undefined} className={`flex min-w-0 flex-col ${first.isOther ? 'opacity-60' : ''}`}>{items.map((project) => <Project key={project.id} project={project} repositories={repositories} mayManage={mayManage} isPlaced={isPlaced} busy={step.busy || first.isOther} onSet={(body) => set(project, body)} />)}</ul>}
      {cursor && !first.isOther && <SecondaryButton onClick={showMore} disabled={next.busy} className="min-h-9 self-start" data-more-projects="">{t('web.security.scanners.project.more')}</SecondaryButton>}
      <Refused error={step.error ?? next.error} />
      {!isPlaced && mayManage && unplaced > 0 && <p className="text-label-sm text-secondary">{t('web.security.scanners.project.unplacedHint')}</p>}
    </div>
  )
}
