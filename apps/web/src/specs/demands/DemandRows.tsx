/**
 * The demands of a list (SCP-1): filters, the rows with their state and requirements, and a change of every ticked one in
 * one step. The rows are a list and no table: at 320 px each demand stands under the one before.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_KINDS, type Demand, type DemandList, type DemandState } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ChosenBar, CLEAR_OF_FOOT, LetGoButton } from '../components/AtFoot'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useVersionTimes } from '../versions/parts'
import { ClauseLine } from './clause'
import type { Person } from './DemandDialog'
import { CHANGE_FILTERS, CHANGE_KEYS, hasFilters, KIND_KEYS, NO_FILTERS, NOTE_KEYS, REQUIREMENT_FILTERS, SEARCH_CHARS, stateKey, statesOf, type BulkChange, type DemandFilters, type DemandKind } from './model'
import { demandName, FIELD, KindBadge, Labelled, RequirementName, SELECT, StateBadge } from './parts'

const REQUIREMENT_KEYS = { none: 'specs.demands.filter.requirementNone', proposed: 'specs.demands.filter.requirementProposed', linked: 'specs.demands.filter.requirementLinked' } as const

/** The numbers of the list, each a button that shows those demands. */
export function StateCounts({ counts, state, isControls, onState }: { counts: DemandList['counts']; state: DemandState | null; isControls: boolean; onState(state: DemandState | null): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={t('specs.demands.filter.state')} data-demand-counts="">
      {(['listed', ...statesOf(isControls)] as const).map((s) => {
        const isOn = s === 'listed' ? state === null : state === s
        return (
          <button
            key={s}
            type="button"
            aria-pressed={isOn}
            onClick={() => onState(s === 'listed' || isOn ? null : s)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isOn ? 'border-accent/40 bg-accent-tint text-accent' : 'border-border bg-raised hover:bg-fill-hover'}`}
            data-demand-count={s}
          >
            {t(s === 'listed' ? 'specs.demands.filter.all' : stateKey(s, isControls))}
            <span className="font-semibold tabular-nums" data-count={counts[s]}>{counts[s]}</span>
          </button>
        )
      })}
    </div>
  )
}

export function DemandFilterBar({ filters, people, sectionTitle, isAnswered, onFilters }: { filters: DemandFilters; people: readonly Person[]; sectionTitle: string | null; isAnswered: boolean; onFilters(next: DemandFilters): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isKnown = filters.owner === null || people.some((p) => p.userId === filters.owner)
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-3 rounded-lg border border-border bg-sunken p-3" role="search" aria-label={t('specs.demands.filter.label')} data-demand-filters="">
      <Labelled id={`${id}-q`} label={t('specs.demands.filter.search')} className="flex-1 basis-48">
        <input id={`${id}-q`} type="search" dir="auto" autoComplete="off" maxLength={SEARCH_CHARS} className={FIELD} value={filters.q} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-demand-filter="q" />
      </Labelled>
      <Labelled id={`${id}-kind`} label={t('specs.demands.field.kind')}>
        <select id={`${id}-kind`} className={SELECT} value={filters.kind ?? ''} onChange={(event) => onFilters({ ...filters, kind: (event.target.value || null) as DemandKind | null })} data-demand-filter="kind">
          <option value="">{t('specs.demands.filter.any')}</option>
          {DEMAND_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
        </select>
      </Labelled>
      {isAnswered && (
        <>
          <Labelled id={`${id}-requirement`} label={t('specs.demands.filter.requirement')}>
            <select id={`${id}-requirement`} className={SELECT} value={filters.requirement ?? ''} onChange={(event) => onFilters({ ...filters, requirement: (event.target.value || null) as DemandFilters['requirement'] })} data-demand-filter="requirement">
              <option value="">{t('specs.demands.filter.any')}</option>
              {REQUIREMENT_FILTERS.map((r) => <option key={r} value={r}>{t(REQUIREMENT_KEYS[r])}</option>)}
            </select>
          </Labelled>
          <Labelled id={`${id}-change`} label={t('specs.demands.filter.change')}>
            <select id={`${id}-change`} className={SELECT} value={filters.change ?? ''} onChange={(event) => onFilters({ ...filters, change: (event.target.value || null) as DemandFilters['change'] })} data-demand-filter="change">
              <option value="">{t('specs.demands.filter.any')}</option>
              {CHANGE_FILTERS.map((c) => <option key={c} value={c}>{t(CHANGE_KEYS[c])}</option>)}
            </select>
          </Labelled>
          <Labelled id={`${id}-owner`} label={t('specs.demands.field.owner')}>
            <select id={`${id}-owner`} className={SELECT} value={filters.owner ?? ''} onChange={(event) => onFilters({ ...filters, owner: event.target.value || null })} data-demand-filter="owner">
              <option value="">{t('specs.demands.filter.any')}</option>
              {!isKnown && <option value={filters.owner!}>{t('specs.demands.owner.former')}</option>}
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </Labelled>
        </>
      )}
      {filters.section !== null && (
        <p className="flex min-w-0 basis-full flex-wrap items-center gap-2 text-label-sm" data-demand-filter-section="">
          <span className="min-w-0 wrap-anywhere" dir="auto">{t('specs.demands.filter.section', { section: sectionTitle ?? t('specs.demands.filter.oneSection') })}</span>
          <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => onFilters({ ...filters, section: null })}>{t('specs.demands.filter.allSections')}</SecondaryButton>
        </p>
      )}
      {hasFilters(filters) && <SecondaryButton onClick={() => onFilters(NO_FILTERS)} data-demand-filters-clear="">{t('specs.demands.filter.clear')}</SecondaryButton>}
    </div>
  )
}

/** What is done with every ticked demand at once. */
export function BulkBar({ count, proposed, people, busy, isControls, mayEditList, onChange, onLinks, onClear }: { count: number; proposed: number; people: readonly Person[]; busy: boolean; isControls: boolean; mayEditList: boolean; onChange(change: BulkChange): void; onLinks(decision: 'accept' | 'decline'): void ; onClear(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [state, setState] = useState('')
  const [reason, setReason] = useState('')
  const [kind, setKind] = useState('')
  const [owner, setOwner] = useState('')
  const [due, setDue] = useState('')
  const change: BulkChange = {
    ...(state ? { state: state as DemandState } : {}),
    ...(reason.trim() ? { reason: reason.trim() } : {}),
    ...(kind ? { kind: kind as DemandKind } : {}),
    ...(owner ? { ownerUserId: owner === 'none' ? null : owner } : {}),
    ...(due ? { dueOn: due } : {}),
  }
  const hint = t(isControls ? 'specs.controls.answer.reasonHint' : 'specs.demands.bulk.reasonHint')
  return (
    <ChosenBar
      label={t('specs.demands.bulk.label')}
      title={<p className="basis-full text-label-sm font-medium" aria-live="polite" data-demand-ticked={count}>{t('specs.demands.bulk.ticked', { count })}</p>}
      className="flex flex-wrap items-end gap-3" data-demand-bulk=""
    >
      <Labelled id={`${id}-state`} label={t('specs.demands.field.state')}>
        <select id={`${id}-state`} className={SELECT} value={state} disabled={busy} onChange={(event) => setState(event.target.value)} data-bulk-field="state">
          <option value="">{t('specs.demands.bulk.keep')}</option>
          {statesOf(isControls).map((s) => <option key={s} value={s}>{t(stateKey(s, isControls))}</option>)}
        </select>
      </Labelled>
      {mayEditList && (
        <Labelled id={`${id}-kind`} label={t('specs.demands.field.kind')}>
          <select id={`${id}-kind`} className={SELECT} value={kind} disabled={busy} onChange={(event) => setKind(event.target.value)} data-bulk-field="kind">
            <option value="">{t('specs.demands.bulk.keep')}</option>
            {DEMAND_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
          </select>
        </Labelled>
      )}
      <Labelled id={`${id}-owner`} label={t('specs.demands.field.owner')}>
        <select id={`${id}-owner`} className={SELECT} value={owner} disabled={busy} onChange={(event) => setOwner(event.target.value)} data-bulk-field="owner">
          <option value="">{t('specs.demands.bulk.keep')}</option>
          <option value="none">{t('specs.demands.owner.none')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
      </Labelled>
      <Labelled id={`${id}-due`} label={t('specs.demands.field.due')}>
        <input id={`${id}-due`} type="date" className={SELECT} value={due} disabled={busy} onChange={(event) => setDue(event.target.value)} data-bulk-field="due" />
      </Labelled>
      <Labelled id={`${id}-reason`} label={t('specs.demands.export.columns.reason')} hint={hint} className="basis-full">
        <input id={`${id}-reason`} dir="auto" autoComplete="off" maxLength={1_000} className={FIELD} value={reason} disabled={busy} aria-describedby={`${id}-reason-hint`} onChange={(event) => setReason(event.target.value)} data-bulk-field="reason" />
      </Labelled>
      <PrimaryButton disabled={busy || Object.keys(change).length === 0} onClick={() => saysHalfDate(document.getElementById(`${id}-due`)) || onChange(change)} data-bulk-apply="">{busy ? t('specs.demands.saving') : t('specs.demands.bulk.apply', { count })}</PrimaryButton>
      {proposed > 0 && (
        <>
          <SecondaryButton disabled={busy} onClick={() => onLinks('accept')} data-bulk-links="accept">{t('specs.demands.bulk.acceptLinks', { count: proposed })}</SecondaryButton>
          <SecondaryButton disabled={busy} onClick={() => onLinks('decline')} data-bulk-links="decline">{t('specs.demands.bulk.declineLinks', { count: proposed })}</SecondaryButton>
        </>
      )}
      <LetGoButton onClear={onClear} disabled={busy} backTo="[data-demand-tick-all]" />
    </ChosenBar>
  )
}

/** Requirements a row names; the rest are counted, and the demand's dialog has them all. */
const ROW_REQUIREMENTS = 3

export function DemandRow({ demand: d, orgSlug, projectKey, href, isControl, ticked, onTick }: { demand: Demand; orgSlug: string; projectKey: string | null; href: string; isControl: boolean; ticked: boolean; onTick: ((on: boolean) => void) | null }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return (
    <li className="flex min-w-0 gap-3 px-3 py-3 sm:px-4" data-demand={d.id} data-demand-number={d.number ?? ''}>
      {onTick && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked} onChange={(event) => onTick(event.target.checked)} aria-label={t('specs.demands.bulk.tick', { name: demandName(d) })} data-demand-tick="" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StateBadge state={d.state} isControl={isControl} />
          <KindBadge kind={d.kind} />
          {d.change && <span className="rounded border border-accent/40 px-1.5 py-0.5 text-label-sm text-accent" data-demand-change={d.change}>{t(CHANGE_KEYS[d.change])}</span>}
          {d.note && d.state === 'open' && <span className="text-label-sm font-medium" data-demand-note={d.note}>{t(NOTE_KEYS[d.note])}</span>}
        </div>
        <ShellLink href={href} className="min-w-0 text-label-sm underline-offset-2 hover:underline" data-demand-open="">
          {d.number !== null && <><span className="mr-1 font-mono font-semibold" dir="auto">{d.number}</span>{' '}</>}
          {d.title !== null && <><span className="mr-1 font-semibold wrap-anywhere" dir="auto">{d.title}</span>{' '}</>}
          <span className="line-clamp-3 whitespace-pre-line wrap-anywhere" dir="auto">{d.text}</span>
        </ShellLink>
        <ClauseLine demand={d} />
        {projectKey !== null && d.requirements.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm text-foreground/70" aria-label={t('specs.demands.requirement.title')}>
            {d.requirements.slice(0, ROW_REQUIREMENTS).map((r) => (
              <li key={r.id} className="line-clamp-2 min-w-0" data-row-requirement={r.anchor} data-status={r.status}>
                {r.status === 'proposed' && <span className="font-medium">{t('specs.demands.requirement.proposedShort')} </span>}
                <RequirementName orgSlug={orgSlug} projectKey={projectKey} requirement={r} />
              </li>
            ))}
            {d.requirements.length > ROW_REQUIREMENTS && <li>{t('specs.demands.requirement.more', { count: d.requirements.length - ROW_REQUIREMENTS })}</li>}
          </ul>
        )}
        {(d.ownerUserId !== null || d.dueOn !== null) && (
          <p className="text-label-sm text-foreground/70">
            {[d.ownerUserId === null ? null : (d.ownerName ?? t('specs.demands.owner.former')), d.dueOn === null ? null : t('specs.demands.field.dueOn', { day: day(d.dueOn) })].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </li>
  )
}

export function DemandListBox({ label, isChosenFrom = false, children }: { label: string; isChosenFrom?: boolean; children: React.ReactNode }) {
  return <ul className={`${SPECS_PANEL} divide-y divide-border ${isChosenFrom ? CLEAR_OF_FOOT : ''}`} aria-label={label} data-demand-rows="">{children}</ul>
}
