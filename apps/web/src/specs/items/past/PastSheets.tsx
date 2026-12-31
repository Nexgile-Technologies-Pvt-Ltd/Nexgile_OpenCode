/** PAS-2: beside the page: one item with everything that it was written from, and the work that is counted and not told. */
import { useTranslation } from 'react-i18next'
import { PAST_WORK_LEFT_OUT, type PastWork, type PastWorkItem, type PastWorkLeftOut, type PastWorkLeftOutPage, type PastWorkSource } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { useLoaded } from '../../../settings/components/use-loaded'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { nameProps } from '../../../shell/display'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SideSheet } from '../../components/SideSheet'
import type { SheetRef } from '../../components/sheet-address'
import { SPECS_LINK_WRAP, SPECS_LIST } from '../../components/specs-styles'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { featurePath, workItemPath } from '../../paths'
import { CERTAINTY_KEYS, LEFT_OUT_KEYS, mayCorrect, monthsOf, pastWorkProblem } from './model'
import type { ItemTask } from './PastItems'
import type { PastParams } from './use-past-work'

interface SheetPlace {
  orgSlug: string
  projectKey: string
  client: SpecsClient
  params: PastParams
  sheet: SheetRef
}

const KIND_KEYS: Readonly<Record<PastWorkSource['kind'], string>> = { pull_request: 'specs.pastWork.source.pullRequest', commit: 'specs.pastWork.source.commit', ticket: 'specs.pastWork.source.ticket' }

function SourceLine({ source: s }: { source: PastWorkSource }) {
  const { t, i18n } = useTranslation()
  const name = <>{t(KIND_KEYS[s.kind])} <bdi>{s.name}</bdi></>
  return (
    <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-past-source={s.id}>
      <span className="wrap-anywhere" dir="auto">{s.title}</span>
      <span className="flex min-w-0 flex-wrap gap-x-3 text-muted-foreground">
        {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className={SPECS_LINK_WRAP}>{name}</a> : <span>{name}</span>}
        {s.repository && <span className="wrap-anywhere"><bdi>{s.repository}</bdi></span>}
        <time dateTime={s.at}>{formatDate(s.at, { locale: i18n.language || 'en' })}</time>
      </span>
    </li>
  )
}

export function PastItemSheet({ orgSlug, projectKey, client, params, sheet, past, round, canCorrect, onTask }: SheetPlace & { past: PastWork; round: number; canCorrect: boolean; onTask(task: ItemTask, items: readonly PastWorkItem[]): void }) {
  const { t, i18n } = useTranslation()
  const { state, reload } = useLoaded(`past-item:${sheet.id}:${round}`, () => client.call('specs.pastWork.item', { params: { ...params, itemId: sheet.id } }))
  const item = state.status === 'ready' ? state.data : null
  const problem = state.status === 'error' ? pastWorkProblem(state.error) : null
  const is = item ? 'ready' : problem === null ? 'loading' : problem.stale ? 'missing' : { problem, onRetry: reload }
  const phase = item && past.phases.find((p) => p.id === item.phaseId)
  const fact = (label: string, value: React.ReactNode) => (
    <div className="flex min-w-0 flex-wrap gap-x-3"><dt className="w-28 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 flex-1 wrap-anywhere">{value}</dd></div>
  )
  const change = (task: ItemTask, words: string) => item && <SecondaryButton onClick={() => onTask(task, [item])} data-past-sheet-task={task}>{t(words)}</SecondaryButton>
  return (
    <SideSheet sheet={sheet} title={item ? <span {...nameProps(item.title, 200)} /> : t('specs.pastWork.item.one')} is={is} startWidth="half" {...(item?.workItem ? { openFull: workItemPath(orgSlug, projectKey, item.workItem.key) } : {})}>
      {item && (
        <div className="flex min-w-0 flex-col gap-5 p-5" data-past-item-sheet={item.id}>
          <dl className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {item.workItem && fact(t('specs.pastWork.item.workItem'), <ShellLink href={workItemPath(orgSlug, projectKey, item.workItem.key)} className={SPECS_LINK_WRAP}>{item.workItem.key}</ShellLink>)}
            {fact(t('specs.workItems.field.phase'), phase ? <bdi>{phase.name}</bdi> : t('specs.views.groups.noPhase'))}
            {fact(t('specs.pastWork.feature.label'), item.feature === null ? t('specs.pastWork.feature.none') : item.feature.slug ? <ShellLink href={featurePath(orgSlug, projectKey, item.feature.slug)} className={SPECS_LINK_WRAP}><bdi>{item.feature.name}</bdi></ShellLink> : <bdi>{item.feature.name}</bdi>)}
            {item.requirement && fact(t('specs.pastWork.item.requirement'), <><bdi>{item.requirement.text}</bdi>{item.requirement.criteria > 0 && <span className="block text-muted-foreground">{t('specs.pastWork.item.criteriaCode', { count: item.requirement.criteria, done: item.requirement.withCode })}</span>}</>)}
            {fact(t('specs.pastWork.item.when'), monthsOf(item, i18n.language || 'en'))}
            {fact(t('specs.pastWork.sure.title'), t(CERTAINTY_KEYS[item.certainty]))}
          </dl>
          {canCorrect && mayCorrect(item) && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {change('rename', 'specs.pastWork.item.rename')}
              {change('feature', 'specs.pastWork.item.feature')}
              {change('move', 'specs.pastWork.item.move')}
              {item.sourcesTotal > 1 && change('divide', 'specs.pastWork.item.divide')}
            </div>
          )}
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="text-label font-semibold">{t('specs.pastWork.item.writtenFrom', { count: item.sourcesTotal })}</h3>
            <ul className={SPECS_LIST}>{item.sources.map((s) => <SourceLine key={s.id} source={s} />)}</ul>
          </section>
        </div>
      )}
    </SideSheet>
  )
}

const isReason = (id: string): id is PastWorkLeftOut => (PAST_WORK_LEFT_OUT as readonly string[]).includes(id)

export function LeftOutSheet({ client, params, sheet }: SheetPlace) {
  const { t } = useTranslation()
  const reason = isReason(sheet.id) ? sheet.id : null
  const [{ status, page, loadingMore, error }, list] = usePagedList<PastWorkLeftOutPage['works'][number], PastWorkLeftOutPage & { items: PastWorkLeftOutPage['works'] }>(`past-left-out:${params.projectId}:${sheet.id}`, async (cursor) => {
    const answer = await client.call('specs.pastWork.leftOut', { params, query: { ...(reason ? { reason } : {}), ...(cursor ? { cursor } : {}) } })
    return { ...answer, items: answer.works }
  })
  const problem = error ? pastWorkProblem(error) : null
  return (
    <SideSheet sheet={sheet} title={reason ? t(LEFT_OUT_KEYS[reason]) : t('specs.pastWork.notTold.title')} is={reason === null ? 'missing' : status === 'loading' ? 'loading' : status === 'error' && problem ? { problem, onRetry: () => void list.load() } : 'ready'} startWidth="half">
      <div className="flex min-w-0 flex-col gap-3 p-5" data-past-left-out-sheet={sheet.id}>
        <p className="text-label-sm text-muted-foreground">{t('specs.pastWork.notTold.sheet')}</p>
        {page ? <ul className={SPECS_LIST}>{page.items.map((w) => <SourceLine key={w.id} source={w} />)}</ul> : <SkeletonRows rows={4} label={t('specs.pastWork.loadingSources')} />}
        {page && problem && <SpecsProblemNotice problem={problem} onRetry={() => void list.loadMore()} />}
        {page?.nextCursor && <SecondaryButton className="self-start" disabled={loadingMore} onClick={() => void list.loadMore()}>{t(loadingMore ? 'specs.pastWork.loadingItems' : 'specs.pastWork.more')}</SecondaryButton>}
      </div>
    </SideSheet>
  )
}
