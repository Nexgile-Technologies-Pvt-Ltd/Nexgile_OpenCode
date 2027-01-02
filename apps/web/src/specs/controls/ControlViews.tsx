/**
 * A regulation's controls with the state Nexgile worked out (SCP-7): the **matrix** is a table, each control with its
 * state, requirements, tests, proofs and owner; the **gaps** are the controls that are relevant and not proved, by why,
 * with what a person does about each. Both are read; what changes something stands in a control's dialog, except that a
 * control whose words changed still holds. The page says "covered" and "proved", never "compliant".
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTROL_GAP_REASONS, CONTROL_STATES, type Control, type ControlCounts, type ControlGaps } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { Person } from '../demands/DemandDialog'
import { SEARCH_CHARS, type DemandFilters } from '../demands/model'
import { demandName, FIELD, Labelled, RequirementName, SELECT } from '../demands/parts'
import { useVersionTimes } from '../versions/parts'
import { CONTROL_REASON_KEYS, CONTROL_STATE_KEYS, GAP_STEP_KEYS, gapReasons, testsOf, totalOf } from './model'
import { ControlBadge, FailedTest, GoodUntil, NotRelevant, ProofName, Reasons, TestsSummary, type ProjectPlace } from './parts'

export const CELL = 'px-3 py-2.5 align-top'
export const HEAD = 'px-3 py-2 text-start align-bottom font-medium'
/** Requirements and proofs a row names; the rest are counted, and the control's dialog has them all. */
const ROW_NAMES = 3

/** Numbers that are buttons: each shows the controls it counts. */
function CountButtons<K extends string>({ label, all, counts, chosen, onChoose, name }: { label: string; all: { words: string; count: number }; counts: ReadonlyArray<{ key: K; words: string; count: number }>; chosen: K | null; onChoose(key: K | null): void; name: string }) {
  const button = (key: K | null, words: string, count: number) => {
    const isOn = key === chosen
    return (
      <button
        key={key ?? 'all'}
        type="button"
        aria-pressed={isOn}
        onClick={() => onChoose(isOn ? null : key)}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isOn ? 'border-accent/50 bg-accent-tint text-accent' : 'border-border hover:bg-fill-hover'}`}
        data-control-count={key ?? 'all'}
      >
        {words}
        <span className="font-semibold tabular-nums" data-count={count}>{formatNumber(count)}</span>
      </button>
    )
  }
  return (
    <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={label} data-control-counts={name}>
      {button(null, all.words, all.count)}
      {counts.map((c) => button(c.key, c.words, c.count))}
    </div>
  )
}

/** The controls by their state; the numbers add up to all of them. */
export function StateNumbers({ counts, filters, onFilters }: { counts: ControlCounts; filters: DemandFilters; onFilters(filters: DemandFilters): void }) {
  const { t } = useTranslation()
  return (
    <CountButtons
      name="states"
      label={t('specs.demands.filter.state')}
      all={{ words: t('specs.demands.filter.all'), count: totalOf(counts) }}
      counts={CONTROL_STATES.map((s) => ({ key: s, words: t(CONTROL_STATE_KEYS[s]), count: counts[s] }))}
      chosen={filters.control}
      onChoose={(control) => onFilters({ ...filters, control })}
    />
  )
}

/** The gaps by their reason; a control with two reasons counts for both. */
export function GapNumbers({ counts, gaps, filters, onFilters }: { counts: ControlCounts; gaps: ControlGaps; filters: DemandFilters; onFilters(filters: DemandFilters): void }) {
  const { t } = useTranslation()
  return (
    <CountButtons
      name="gaps"
      label={t('specs.controls.matrix.why')}
      all={{ words: t('specs.controls.gaps.all'), count: totalOf(counts) - counts.covered_proved - counts.not_relevant }}
      counts={CONTROL_GAP_REASONS.filter((r) => gaps[r] > 0 || filters.gap === r).map((r) => ({ key: r, words: t(CONTROL_REASON_KEYS[r]), count: gaps[r] }))}
      chosen={filters.gap}
      onChoose={(gap) => onFilters({ ...filters, gap })}
    />
  )
}

/** Words and an owner; **Mine** is one press for who answers for some of the controls. */
export function ControlFilterBar({ filters, people, me, onFilters }: { filters: DemandFilters; people: readonly Person[]; me: string | null; onFilters(filters: DemandFilters): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isKnown = filters.owner === null || people.some((p) => p.userId === filters.owner)
  const isMine = me !== null && filters.owner === me
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-3 rounded-lg border border-border bg-sunken p-3" role="search" aria-label={t('specs.controls.matrix.filter')} data-control-filters="">
      <Labelled id={`${id}-q`} label={t('specs.demands.filter.search')} className="flex-1 basis-48">
        <input id={`${id}-q`} type="search" dir="auto" autoComplete="off" maxLength={SEARCH_CHARS} className={FIELD} value={filters.q} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-control-filter="q" />
      </Labelled>
      <Labelled id={`${id}-owner`} label={t('specs.demands.field.owner')}>
        <select id={`${id}-owner`} className={SELECT} value={filters.owner ?? ''} onChange={(event) => onFilters({ ...filters, owner: event.target.value || null })} data-control-filter="owner">
          <option value="">{t('specs.demands.filter.any')}</option>
          {!isKnown && <option value={filters.owner!}>{t(isMine ? 'specs.demands.people.you' : 'specs.demands.owner.former')}</option>}
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
      </Labelled>
      {me !== null && <SecondaryButton aria-pressed={isMine} onClick={() => onFilters({ ...filters, owner: isMine ? null : me })} data-control-filter-mine="">{t('specs.controls.matrix.mine')}</SecondaryButton>}
    </div>
  )
}

/** A control's number and its title, or how its words begin. */
export function ControlName({ control: c }: { control: { number: string | null; title: string | null; text: string } }) {
  return (
    <>
      {c.number !== null && <><span className="me-1 font-mono font-semibold" dir="auto">{c.number}</span>{' '}</>}
      <span className={`wrap-anywhere ${c.title === null ? 'line-clamp-3' : 'font-semibold'}`} dir="auto">{c.title ?? c.text}</span>
    </>
  )
}

export function MatrixBox({ caption, children }: { caption: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className={`${SPECS_PANEL} min-w-0 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} tabIndex={0} role="region" aria-labelledby={id} data-control-matrix="">
      <table className="w-full min-w-[60rem] border-collapse text-label-sm">
        <caption id={id} className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  )
}

const more = (all: readonly unknown[]) => all.length - ROW_NAMES

export function ControlMatrix({ items, listName, at, hrefOf }: { items: readonly Control[]; listName: string; at: ProjectPlace; hrefOf(demandId: string): string }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const columns = ['control', 'state', 'requirements', 'tests', 'proofs', 'owner'] as const
  return (
    <MatrixBox caption={t('specs.controls.matrix.caption', { list: listName })}>
      <thead>
        <tr className="border-b border-border text-foreground/70">
          {columns.map((c) => <th key={c} scope="col" className={`${HEAD} ${c === 'control' ? 'w-1/4' : c === 'requirements' ? 'w-1/4' : ''}`}>{t(`specs.controls.file.columns.${c}`)}</th>)}
        </tr>
      </thead>
      <tbody>
        {items.map((c) => {
          const accepted = c.demand.requirements.filter((r) => r.status === 'accepted')
          const proposed = c.demand.requirements.length - accepted.length
          return (
            <tr key={c.demand.id} className="border-b border-border last:border-0" data-control={c.demand.id} data-control-number={c.demand.number ?? ''}>
              <th scope="row" className={`${CELL} text-start font-normal`}>
                <ShellLink href={hrefOf(c.demand.id)} className="block min-w-0 underline-offset-2 hover:underline" data-control-open=""><ControlName control={c.demand} /></ShellLink>
              </th>
              <td className={CELL}>
                <span className="flex min-w-0 flex-col items-start gap-1">
                  <ControlBadge state={c.state} />
                  {c.notRelevant ? <NotRelevant said={c.notRelevant} /> : <Reasons reasons={c.reasons} />}
                  {c.since !== null && !c.notRelevant && <span className="text-foreground/70">{t('specs.controls.matrix.since', { at: dateTime(c.since) })}</span>}
                </span>
              </td>
              <td className={CELL}>
                <ul className="flex min-w-0 flex-col gap-1">
                  {accepted.slice(0, ROW_NAMES).map((r) => <li key={r.id} className="line-clamp-3 min-w-0"><RequirementName orgSlug={at.orgSlug} projectKey={at.projectKey} requirement={r} /></li>)}
                  {more(accepted) > 0 && <li>{t('specs.demands.requirement.more', { count: more(accepted) })}</li>}
                  {proposed > 0 && <li className="font-medium" data-control-proposed={proposed}>{t('specs.controls.matrix.proposed', { count: proposed })}</li>}
                  {c.demand.requirements.length === 0 && <li className="text-foreground/70">{t('specs.controls.matrix.none')}</li>}
                </ul>
              </td>
              <td className={CELL}><TestsSummary control={c} at={at} /></td>
              <td className={CELL}>
                <ul className="flex min-w-0 flex-col gap-1">
                  {c.proofs.slice(0, ROW_NAMES).map((p) => <li key={p.id} className="min-w-0"><ProofName proof={p} at={at} />, <GoodUntil proof={p} /></li>)}
                  {more(c.proofs) > 0 && <li>{t('specs.demands.requirement.more', { count: more(c.proofs) })}</li>}
                  {c.proofs.length === 0 && <li className="text-foreground/70">{t('specs.controls.matrix.none')}</li>}
                </ul>
              </td>
              <td className={`${CELL} wrap-anywhere`} dir="auto">{c.demand.ownerUserId === null ? <span className="text-foreground/70">{t('specs.demands.owner.none')}</span> : (c.demand.ownerName ?? t('specs.demands.owner.former'))}</td>
            </tr>
          )
        })}
      </tbody>
    </MatrixBox>
  )
}

/** `onHolds`: null for who only reads. */
export function GapList({ items, label, at, busy, hrefOf, onHolds }: { items: readonly Control[]; label: string; at: ProjectPlace; busy: boolean; hrefOf(demandId: string): string; onHolds: ((control: Control) => void) | null }) {
  const { t } = useTranslation()
  return (
    <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={label} data-control-gaps={items.length}>
      {items.map((c) => {
        const proposed = c.demand.requirements.filter((r) => r.status === 'proposed').length
        return (
          <li key={c.demand.id} className="flex min-w-0 flex-col gap-2 px-3 py-3 text-label-sm sm:px-4" data-control={c.demand.id} data-control-number={c.demand.number ?? ''}>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <ShellLink href={hrefOf(c.demand.id)} className="min-w-0 flex-1 basis-48 underline-offset-2 hover:underline" data-control-open=""><ControlName control={c.demand} /></ShellLink>
              <ControlBadge state={c.state} />
            </div>
            <ul className="flex min-w-0 flex-col gap-1.5">
              {gapReasons(c).map((reason) => (
                <li key={reason} className="min-w-0" data-control-reason={reason}>
                  <span className="font-medium">{t(CONTROL_REASON_KEYS[reason])}.</span> <span className="text-foreground/70">{t(GAP_STEP_KEYS[reason])}</span>
                  {reason === 'test_failed' && testsOf(c)?.failed.map((test) => <span key={test.caseId} className="block"><FailedTest at={at} test={test} /> <span dir="auto" className="wrap-anywhere">{test.title}</span></span>)}
                  {reason === 'proof_ended' && c.proofs.filter((p) => p.isEnded).map((p) => <span key={p.id} className="block"><ProofName proof={p} at={at} />, <GoodUntil proof={p} /></span>)}
                </li>
              ))}
            </ul>
            <p className="text-foreground/70">
              {t('specs.demands.field.owner')}: <span dir="auto">{c.demand.ownerUserId === null ? t('specs.demands.owner.none') : (c.demand.ownerName ?? t('specs.demands.owner.former'))}</span>
              {proposed > 0 && <span className="font-medium text-foreground" data-control-proposed={proposed}> · {t('specs.controls.matrix.proposed', { count: proposed })}</span>}
            </p>
            {onHolds && c.reasons.includes('control_changed') && (
              <SecondaryButton className="h-8 w-fit px-3 text-label-sm" disabled={busy} onClick={() => onHolds(c)} aria-label={t('specs.controls.gaps.holdsOf', { name: demandName(c.demand) })} data-control-holds="">{t('specs.controls.gaps.holds')}</SecondaryButton>
            )}
          </li>
        )
      })}
    </ul>
  )
}
