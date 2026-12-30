/**
 * RPO-7.3: the areas of a run in its order, by state and repository, with what each proposed and what one may do about it.
 * A run has up to 2,000 of them, so the list shows a hundred and a button for the next, and a row is drawn again only when
 * its area changed.
 */
import { memo, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { CodeOwner, RecoveryArea, RecoveryRun } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { AreaOwners } from '../code-owners/AreaOwners'
import { isOwnedBy, NO_OWNER, ownerKey, type InRun } from '../code-owners/model'
import { ShellLink } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import type { AreaChange } from './dialogs'
import { AREA_FILTERS, areaErrorKey, BRANCH_NOW_KEYS, canChange, canReview, commitKey, filterKey, isOver, shownAreas, usd, waitsForReview, type AreaFilter, type RecoveryQuery } from './model'
import { AreaBadge, PlaceName, usePersonName } from './parts'

export const AREAS_SHOWN = 100

export type AreaAsk = AreaChange | 'take_back' | 'stop' | 'create'

interface RowProps {
  area: RecoveryArea
  runState: RecoveryRun['state']
  /** More than one repository is in the run. */
  withRepository: boolean
  /** RPO-12: who the code owners are here; null: the plan names none, so that no row speaks of them. */
  peopleOf: ReadonlyMap<string, CodeOwner['people']> | null
  /** The person may change the plan. */
  mayPlan: boolean
  /** The person may create documents, and it is their chat. */
  mayCreate: boolean
  /** The address of the area's chat, for the person whose it is. */
  chatHref: string | null
  /** WHL-1: it is a branch of the tree of its run: it is not divided or put together with another one. */
  isBranch?: boolean
  onAsk(area: RecoveryArea, what: AreaAsk): void
}

/** What an area came to, in one line. */
function useSummary() {
  const { t } = useTranslation()
  return (a: RecoveryArea): string =>
    [
      t('specs.recovery.area.files', { count: a.files, files: formatNumber(a.files) }),
      ...(a.branch ? [t('specs.recovery.branch.pages', { count: a.branch.pages.all, pages: formatNumber(a.branch.pages.all), written: formatNumber(a.branch.pages.written) })] : []),
      ...(a.documents > 0 && !a.branch ? [t('specs.recovery.area.documents', { count: a.documents, documents: formatNumber(a.documents), created: formatNumber(a.created) })] : []),
      ...(a.questions > 0 ? [t('specs.recovery.area.questions', { count: a.questions, questions: formatNumber(a.questions) })] : []),
      ...(a.costUsd > 0 ? [a.branch?.maxCostUsd ? t('specs.recovery.facts.spentOf', { spent: usd(a.costUsd), budget: usd(a.branch.maxCostUsd) }) : usd(a.costUsd)] : a.branch?.maxCostUsd ? [t('specs.recovery.branch.limitIs', { limit: usd(a.branch.maxCostUsd) })] : []),
      ...(a.branch && a.branch.workedMs >= 60_000 ? [t('specs.recovery.branch.worked', { count: Math.round(a.branch.workedMs / 60_000), minutes: formatNumber(Math.round(a.branch.workedMs / 60_000)) })] : []),
      ...(a.changedFiles ? [t('specs.recovery.area.changed', { count: a.changedFiles, files: formatNumber(a.changedFiles) })] : []),
    ].join(' · ')
}

/** The row of an area, which takes the caret when a button of it is gone with what it did. */
export const areaRowId = (areaId: string): string => `recovery-area-${areaId}`

export const AreaRow = memo(function AreaRow({ area, runState, withRepository, peopleOf, mayPlan, mayCreate, chatHref, isBranch = false, onAsk }: RowProps) {
  const { t } = useTranslation()
  const id = useId()
  const person = usePersonName()
  const summary = useSummary()
  const [open, setOpen] = useState(false)
  const review = waitsForReview({ state: runState }, area)
  // what it writes now, and, of one that waits, only what it goes on with
  const now = area.branch?.now && (area.state === 'running' || area.branch.now.begun || area.branch.pages.written > 0) ? area.branch.now : null
  const isWritten = mayPlan && isBranch && area.state === 'running'
  const changes = mayPlan && canChange(area)
  const ask = (what: AreaAsk) => () => onAsk(area, what)
  const button = (what: AreaAsk, label: string) => <SecondaryButton key={what} onClick={ask(what)} aria-label={t('specs.recovery.area.actionOf', { action: label, name: area.name })} data-recovery-area-press={what}>{label}</SecondaryButton>
  return (
    <li id={areaRowId(area.id)} tabIndex={-1} className="flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm outline-none" data-recovery-area={area.id} data-recovery-area-review={review ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <h3 className="min-w-0 text-label font-medium wrap-anywhere">{formatNumber(area.position)}. <span {...nameProps(area.name, 200)} /></h3>
          {withRepository && <p className="break-all font-mono text-foreground/70">{area.repository.fullName}</p>}
          <p className="text-foreground/80 wrap-anywhere">{summary(area)}</p>
          {now && <p className="text-foreground/80 wrap-anywhere" data-recovery-area-now={now.kind}>{t(BRANCH_NOW_KEYS[area.state === 'running' ? 'running' : 'waiting'][now.kind], { title: now.title })}</p>}
          {peopleOf && <AreaOwners area={area} peopleOf={peopleOf} />}
          {area.lastError && <p className={area.state === 'failed' ? 'text-destructive' : 'text-foreground/80'} data-recovery-area-error={area.lastError}>{t(areaErrorKey(area.lastError, isBranch))}{area.tries > 0 && ` ${t('specs.recovery.area.tries', { count: area.tries, tries: formatNumber(area.tries) })}`}</p>}
          {area.reason && <p className="whitespace-pre-wrap text-foreground/80 wrap-anywhere">{t('specs.recovery.area.reason', { reason: area.reason })}</p>}
        </div>
        <AreaBadge state={area.state} over={isOver({ state: runState })} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {review && mayCreate && <PrimaryButton onClick={ask('create')} aria-label={t('specs.recovery.area.actionOf', { action: t('specs.recovery.create.button'), name: area.name })} data-recovery-area-press="create">{t('specs.recovery.create.button')}</PrimaryButton>}
        {chatHref && <ShellLink href={chatHref} className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-accent" aria-label={t('specs.recovery.area.chatOf', { name: area.name })} data-recovery-area-chat="">{t('specs.recovery.area.chat')}</ShellLink>}
        {!chatHref && area.chatId && <span className="text-foreground/70 wrap-anywhere" data-recovery-area-other="">{t(review ? 'specs.recovery.area.otherChat' : 'specs.recovery.area.otherChatDone', { person: person(area.chatOf) })}</span>}
        <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-foreground/80 hover:text-accent" aria-expanded={open} aria-controls={`${id}-more`} aria-label={t('specs.recovery.area.moreOf', { name: area.name })} onClick={() => setOpen(!open)} data-recovery-area-more="">
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
          {t('specs.recovery.area.more')}
        </button>
      </div>
      <div id={`${id}-more`} hidden={!open} className="min-w-0">
        {open && (
          <div className="flex min-w-0 flex-col gap-3">
            <ul className="flex max-h-60 min-w-0 flex-col gap-1 overflow-y-auto" tabIndex={0} aria-label={t('specs.recovery.area.placesOf', { name: area.name })}>
              {area.paths.map((p) => <li key={p.path} className="min-w-0"><PlaceName path={p.path} /> <span className="text-foreground/70">{t('specs.recovery.area.files', { count: p.files, files: formatNumber(p.files) })}{p.owners && ` · ${p.owners.map((o) => o.name).join(', ')}`}</span></li>)}
            </ul>
            {(area.startedAt || area.commitSha) && (
              <p className="text-foreground/70">
                {[...(area.startedAt ? [t('specs.recovery.area.started', { time: formatDateTime(area.startedAt) })] : []), ...(area.finishedAt ? [t('specs.recovery.area.finished', { time: formatDateTime(area.finishedAt) })] : []), ...(area.commitSha ? [t(commitKey(area), { sha: area.commitSha.slice(0, 7) })] : [])].join(' ')}
              </p>
            )}
            {isWritten && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {button('stop', t('specs.recovery.branch.stop'))}
                {button('limit', t('specs.recovery.branch.limit.button'))}
              </div>
            )}
            {changes && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {area.state !== 'waiting' && button(isBranch && area.lastError === 'branch_budget' ? 'limit' : 'take_back', t(area.state === 'failed' ? 'specs.recovery.area.tryAgain' : 'specs.recovery.area.takeBack'))}
                {button('change', t('specs.recovery.change.button'))}
                {!isBranch && area.paths.length > 1 && button('split', t('specs.recovery.split.button'))}
                {!isBranch && button('join', t('specs.recovery.join.button'))}
                {isBranch && area.state === 'waiting' && button('limit', t('specs.recovery.branch.limit.button'))}
                {area.state !== 'left_out' && button('leave_out', t('specs.recovery.leave.button'))}
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  )
})

export function AreaList({ run, areas, owners, peopleOf, query, userId, mayCreate, chatHref, onQuery, onAsk }: { run: RecoveryRun; areas: readonly RecoveryArea[]; /** The code owners that the plan names, and who they are here (RPO-12). */ owners: ReadonlyMap<string, InRun>; peopleOf: ReadonlyMap<string, CodeOwner['people']>; query: Pick<RecoveryQuery, 'show' | 'repository' | 'owner'>; userId: string; /** Whether the person may create documents in the project. */ mayCreate: boolean; chatHref(chatId: string): string; onQuery(next: Partial<RecoveryQuery>): void; onAsk: RowProps['onAsk'] }) {
  const { t } = useTranslation()
  const id = useId()
  const { show, repository, owner } = query
  const [limit, setLimit] = useState(AREAS_SHOWN)
  useEffect(() => setLimit(AREAS_SHOWN), [show, repository, owner])
  const shown = useMemo(() => shownAreas(run, areas, { show, repository, owner }), [run, areas, show, repository, owner])
  const repositories = run.repositories.filter((r) => areas.some((a) => a.repository.id === r.id))
  const several = repositories.length > 1 || new Set(areas.map((a) => a.repository.fullName)).size > 1
  const countOf = (filter: AreaFilter) => shownAreas(run, areas, { show: filter, repository, owner }).length
  const mayPlan = run.allowed.includes('plan')
  const byOwner = [...owners.values()].sort((a, b) => b.areas - a.areas || (a.name < b.name ? -1 : 1))
  const ofNobody = areas.filter((a) => isOwnedBy(a, NO_OWNER)).length
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} min-w-0`} data-recovery-areas={areas.length}>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3 px-4 py-3">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.recovery.areas.title')}</h2>
        <div className="flex min-w-0 max-w-full flex-wrap gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.recovery.areas.show')}</label>
            <select id={`${id}-show`} className={SPECS_FIELD} value={show} onChange={(event) => onQuery({ show: event.target.value as AreaFilter })} data-recovery-show="">
              {AREA_FILTERS.map((f) => <option key={f} value={f}>{t('specs.recovery.areas.option', { label: t(filterKey(f, isOver(run))), number: formatNumber(countOf(f)) })}</option>)}
            </select>
          </div>
          {(repositories.length > 1 || repository !== null) && (
            <div className="flex min-w-0 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.recovery.areas.repository')}</label>
              <select id={`${id}-repository`} className={`${SPECS_FIELD} truncate`} value={repository ?? ''} onChange={(event) => onQuery({ repository: event.target.value || null })} data-recovery-repository-filter="">
                <option value="">{t('specs.recovery.areas.everyRepository')}</option>
                {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
              </select>
            </div>
          )}
          {(owners.size > 0 || owner !== null) && (
            <div className="flex min-w-0 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.codeOwners.filter.label')}</label>
              <select id={`${id}-owner`} className={`${SPECS_FIELD} max-w-full truncate`} value={owner === null || owner === NO_OWNER ? (owner ?? '') : ownerKey(owner)} onChange={(event) => onQuery({ owner: event.target.value || null })} data-recovery-owner-filter="">
                <option value="">{t('specs.codeOwners.filter.every')}</option>
                {byOwner.map((o) => <option key={ownerKey(o.name)} value={ownerKey(o.name)}>{t('specs.recovery.areas.option', { label: o.name, number: formatNumber(o.areas) })}</option>)}
                {(ofNobody > 0 || owner === NO_OWNER) && <option value={NO_OWNER}>{t('specs.recovery.areas.option', { label: t('specs.codeOwners.filter.nobody'), number: formatNumber(ofNobody) })}</option>}
                {owner !== null && owner !== NO_OWNER && !owners.has(ownerKey(owner)) && <option value={ownerKey(owner)}>{owner}</option>}
              </select>
            </div>
          )}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="border-t border-border px-4 py-3 text-label-sm text-foreground/70" data-recovery-areas-none="">{t(areas.length === 0 ? 'specs.recovery.areas.none' : 'specs.recovery.areas.noneShown')}</p>
      ) : (
        <ol className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {shown.slice(0, limit).map((a) => (
            <AreaRow key={a.id} area={a} runState={run.state} withRepository={several} peopleOf={owners.size > 0 ? peopleOf : null} mayPlan={mayPlan} mayCreate={mayCreate && a.chatOf?.id === userId && canReview(run, a)} chatHref={a.chatId && a.chatOf?.id === userId ? chatHref(a.chatId) : null} isBranch={run.way === 'tree'} onAsk={onAsk} />
          ))}
        </ol>
      )}
      {shown.length > limit && (
        <div className="border-t border-border px-4 py-3">
          <SecondaryButton onClick={() => setLimit(limit + AREAS_SHOWN)} data-recovery-areas-more={shown.length - limit}>{t('specs.recovery.areas.more', { count: Math.min(AREAS_SHOWN, shown.length - limit), number: formatNumber(Math.min(AREAS_SHOWN, shown.length - limit)), left: formatNumber(shown.length - limit) })}</SecondaryButton>
        </div>
      )}
    </section>
  )
}
