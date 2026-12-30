/**
 * The rows of the page Goals (SCP-14): a requirement with its spec and its open work, the requirements of one goal with a
 * tick each and the buttons for one or for all of them, and the open work items of dropped requirements.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GoalRequirement, GoalWorkItem } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { statusLabel } from '../items/statuses'
import { placeHref, specPath, workItemPath } from '../paths'
import { requirementName, titleWords } from '../scope/model'
import { BADGE } from '../standards/parts'
import { actionKey, ACTIONS_OF, type GoalGroup, type LinkAction, type LinkRow } from './model'

export const LINK = 'rounded-sm font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const TICK = 'mt-0.5 size-4 shrink-0 accent-accent-solid'
const SMALL = 'h-8 px-3 text-label-sm'
/** What is done with the ticked ones of a list stands above it, and stays in sight while something is ticked: the list can be long. */
const strip = (isChoosing: boolean) => `flex min-w-0 flex-wrap items-center gap-2 border-border px-4 py-2 sm:px-5 ${isChoosing ? 'sticky top-0 z-10 bg-raised shadow-elev-2' : 'bg-foreground/[0.03]'}`
const clearOf = (isChoosing: boolean) => (isChoosing ? '**:scroll-mt-28' : '')

/** Where the page is: what its links begin with. */
export interface GoalsAt {
  orgSlug: string
  projectKey: string
}

type Place = Pick<GoalRequirement, 'specSlug' | 'specTitle' | 'anchor' | 'title'>
/** "Requirement 3: Scan before loading", with a link to its place in the document. */
function PlaceName({ place: r, at }: { place: Place; at: GoalsAt }) {
  const { t } = useTranslation()
  const title = titleWords(r.title)
  return (
    <span className="min-w-0 text-label-sm wrap-anywhere">
      <ShellLink href={placeHref(specPath(at.orgSlug, at.projectKey, r.specSlug, 'requirements'), r.anchor)} className={LINK} data-goal-requirement-link="">{requirementName(r.anchor, t)}</ShellLink>
      {title && <>: <span dir="auto">{title}</span></>}
    </span>
  )
}

export function RequirementFace({ requirement: r, at, withSpec = true, children }: { requirement: GoalRequirement; at: GoalsAt; withSpec?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
      <PlaceName place={r} at={at} />
      {withSpec && <span className="text-label-sm text-foreground/70 wrap-anywhere" dir="auto">{r.specTitle}</span>}
      {r.openItems > 0 && (
        <span className="text-label-sm text-foreground/70 wrap-anywhere" data-goal-open-items={r.openItems}>
          {t('specs.goals.openItems', { count: r.openItems })}{' '}
          {r.items.map((item, i) => (
            <span key={item.id}>
              {i > 0 && ', '}
              <ShellLink href={workItemPath(at.orgSlug, at.projectKey, item.key)} className={`${LINK} font-mono`} title={item.title}>{item.key}</ShellLink>
            </span>
          ))}
          {r.openItems > r.items.length && ', …'}
        </span>
      )}
      {children}
    </div>
  )
}

/** The name of one requirement in a button's label: buttons with the same words have to differ for a screen reader. */
export function useRequirementLabel(): (r: Pick<GoalRequirement, 'anchor' | 'specTitle'>) => string {
  const { t } = useTranslation()
  return (r) => t('specs.goals.requirementOf', { name: requirementName(r.anchor, t), spec: r.specTitle })
}

export interface TickAllProps {
  count: number
  chosen: number
  busy: boolean
  onAll(on: boolean): void
}
export function TickAll({ count, chosen, busy, onAll }: TickAllProps) {
  const { t } = useTranslation()
  return (
    <label className="inline-flex min-h-8 items-center gap-2 text-label-sm">
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-accent-solid"
        ref={(box) => {
          if (box) box.indeterminate = chosen > 0 && chosen < count
        }}
        checked={count > 0 && chosen === count}
        disabled={busy}
        onChange={(event) => onAll(event.target.checked)}
        data-goal-tick-all=""
      />
      {t('specs.goals.tickAll', { count })}
    </label>
  )
}

export interface LinkGroupProps {
  group: GoalGroup
  at: GoalsAt
  /** The person may decide, and the switch is on. */
  mayEdit: boolean
  busy: boolean
  /** The ids of the links that are ticked, of any goal. */
  ticked: ReadonlySet<string>
  onTick(linkIds: readonly string[], on: boolean): void
  onAct(action: LinkAction, rows: readonly LinkRow[]): void
}

/** The requirements of one goal. The buttons above them are for those that are ticked, and for all of them while none is. */
export function LinkGroup({ group, at, mayEdit, busy, ticked, onTick, onAct }: LinkGroupProps) {
  const { t } = useTranslation()
  const nameOf = useRequirementLabel()
  const { rows, number } = group
  const state = rows[0]!.link.state
  const actions = mayEdit ? ACTIONS_OF[state] : []
  const chosen = rows.filter((r) => ticked.has(r.link.id))
  const meant = chosen.length > 0 ? chosen : rows
  return (
    <div className="flex min-w-0 flex-col" data-goal-group={number}>
      {actions.length > 0 && rows.length > 1 && (
        <div className={`${strip(chosen.length > 0)} border-y`} role="group" aria-label={t('specs.goals.groupLabel', { goal: goalId(number) })}>
          <TickAll count={rows.length} chosen={chosen.length} busy={busy} onAll={(on) => onTick(rows.map((r) => r.link.id), on)} />
          {actions.map((action) => (
            <SecondaryButton key={action} className={SMALL} disabled={busy} onClick={() => onAct(action, meant)} data-goal-all={action} data-goal-count={meant.length}>
              {t(`${actionKey(action, state)}${chosen.length > 0 ? 'Many' : 'All'}`, { count: meant.length })}
            </SecondaryButton>
          ))}
        </div>
      )}
      <ul className={`flex min-w-0 flex-col divide-y divide-border ${clearOf(chosen.length > 0)}`} aria-label={t('specs.goals.requirementsOf', { goal: goalId(number) })}>
        {rows.map((row) => {
          const { requirement: r, link } = row
          const name = nameOf(r)
          // before somebody drops it: another goal needs it
          const others = r.links.filter((l) => l.id !== link.id && l.state === 'serves')
          return (
            <li key={link.id} className="flex min-w-0 gap-3 px-4 py-3 sm:px-5" data-goal-link={link.id} data-goal-link-place={r.anchor} data-goal-link-state={link.state}>
              {actions.length > 0 && rows.length > 1 && <input type="checkbox" className={TICK} checked={ticked.has(link.id)} disabled={busy} onChange={(event) => onTick([link.id], event.target.checked)} aria-label={t('specs.goals.tick', { name })} data-goal-tick="" />}
              <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-2">
                <RequirementFace requirement={r} at={at}>
                  {others.length > 0 && <span className="text-label-sm text-foreground/70" data-goal-also={others.length}>{t('specs.goals.alsoServes', { goals: others.map((l) => goalId(l.number)).join(', ') })}</span>}
                  {link.reason && link.state === 'proposed' && <p className="text-label-sm wrap-anywhere" data-goal-reason="">{t('specs.goals.agentSays')} <span dir="auto">{link.reason}</span></p>}
                  {link.state === 'change' && link.isTextChanged && <span className={`${BADGE} border-success/40 text-success`} data-goal-text-changed="">{t('specs.goals.textChanged')}</span>}
                  {link.decided && (link.state === 'change' || link.state === 'dropped') && (
                    <span className="text-label-sm text-foreground/70 wrap-anywhere">{t(link.decided.byName ? 'specs.goals.decidedBy' : 'specs.goals.decidedOn', { name: link.decided.byName ?? '', date: formatDate(link.decided.at) })}</span>
                  )}
                </RequirementFace>
                {actions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {actions.map((action) => (
                      <SecondaryButton key={action} className={SMALL} disabled={busy} onClick={() => onAct(action, [row])} aria-label={t('specs.goals.actOf', { action: t(actionKey(action, state)), name })} data-goal-act={action}>{t(actionKey(action, state))}</SecondaryButton>
                    ))}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Requirements that serve no goal, of one spec. */
export function WithoutGoal({ title, items, at, mayEdit, busy, ticked, onTick, onLink }: { title: string; items: readonly GoalRequirement[]; at: GoalsAt; mayEdit: boolean; busy: boolean; ticked: ReadonlySet<string>; onTick(keys: readonly string[], on: boolean): void; onLink(items: readonly GoalRequirement[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  const nameOf = useRequirementLabel()
  const chosen = items.filter((r) => ticked.has(r.key))
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-labelledby={id} data-goals-without={items[0]!.specSlug}>
      <h3 id={id} className="px-4 py-3 text-label font-semibold wrap-anywhere sm:px-5" dir="auto">{title}</h3>
      {mayEdit && items.length > 1 && (
        <div className={`${strip(chosen.length > 0)} border-y`}>
          <TickAll count={items.length} chosen={chosen.length} busy={busy} onAll={(on) => onTick(items.map((r) => r.key), on)} />
          {chosen.length > 0 && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onLink(chosen)} data-goal-all="link" data-goal-count={chosen.length}>{t('specs.goals.act.linkMany', { count: chosen.length })}</SecondaryButton>}
        </div>
      )}
      <ul className={`flex min-w-0 flex-col divide-y divide-border border-t border-border ${clearOf(chosen.length > 0)}`} aria-labelledby={id}>
        {items.map((r) => (
          <li key={r.key} className="flex min-w-0 gap-3 px-4 py-3 sm:px-5" data-goal-without={r.anchor}>
            {mayEdit && items.length > 1 && <input type="checkbox" className={TICK} checked={ticked.has(r.key)} disabled={busy} onChange={(event) => onTick([r.key], event.target.checked)} aria-label={t('specs.goals.tick', { name: nameOf(r) })} data-goal-tick="" />}
            <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-2">
              <RequirementFace requirement={r} at={at} withSpec={false} />
              {mayEdit && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onLink([r])} aria-label={t('specs.goals.actOf', { action: t('specs.goals.act.link'), name: nameOf(r) })} data-goal-act="link">{t('specs.goals.act.link')}</SecondaryButton>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Open work items that are only for dropped requirements: proposed for cancelling, one or many. */
export function WorkRows({ items, at, mayEdit, busy, ticked, onTick, onDecide }: { items: readonly GoalWorkItem[]; at: GoalsAt; mayEdit: boolean; busy: boolean; ticked: ReadonlySet<string>; onTick(ids: readonly string[], on: boolean): void; onDecide(action: 'cancel' | 'keep', items: readonly GoalWorkItem[]): void }) {
  const { t } = useTranslation()
  const chosen = items.filter((i) => ticked.has(i.id))
  const meant = chosen.length > 0 ? chosen : items
  const many = chosen.length > 0 ? 'Many' : 'All'
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-goal-work={items.length}>
      {mayEdit && items.length > 1 && (
        <div className={`${strip(chosen.length > 0)} border-b`}>
          <TickAll count={items.length} chosen={chosen.length} busy={busy} onAll={(on) => onTick(items.map((i) => i.id), on)} />
          {(['cancel', 'keep'] as const).map((action) => (
            <SecondaryButton key={action} className={SMALL} disabled={busy} onClick={() => onDecide(action, meant)} data-goal-work-all={action} data-goal-count={meant.length}>{t(`specs.goals.work.act.${action}${many}`, { count: meant.length })}</SecondaryButton>
          ))}
        </div>
      )}
      <ul className={`flex min-w-0 flex-col divide-y divide-border ${clearOf(chosen.length > 0)}`} aria-label={t('specs.goals.view.work')}>
        {items.map((item) => (
          <li key={item.id} className="flex min-w-0 gap-3 px-4 py-3 sm:px-5" data-goal-work-item={item.key}>
            {mayEdit && items.length > 1 && <input type="checkbox" className={TICK} checked={ticked.has(item.id)} disabled={busy} onChange={(event) => onTick([item.id], event.target.checked)} aria-label={t('specs.goals.tick', { name: item.key })} data-goal-tick="" />}
            <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1 text-label-sm">
                <span className="min-w-0 wrap-anywhere"><ShellLink href={workItemPath(at.orgSlug, at.projectKey, item.key)} className={`${LINK} font-mono`}>{item.key}</ShellLink> <span dir="auto">{item.title}</span></span>
                <span className="text-foreground/70 wrap-anywhere">{[statusLabel(t, item), item.assigneeName].filter(Boolean).join(' · ')}</span>
                <ul className="flex min-w-0 flex-col" aria-label={t('specs.goals.work.for')}>
                  {item.requirements.map((r) => <li key={`${r.documentId} ${r.anchor}`} className="text-foreground/70"><PlaceName place={r} at={at} /></li>)}
                </ul>
              </div>
              {mayEdit && (
                <div className="flex flex-wrap gap-2">
                  {(['cancel', 'keep'] as const).map((action) => (
                    <SecondaryButton key={action} className={SMALL} disabled={busy} onClick={() => onDecide(action, [item])} aria-label={t('specs.goals.actOf', { action: t(`specs.goals.work.act.${action}`), name: item.key })} data-goal-work-act={action}>{t(`specs.goals.work.act.${action}`)}</SecondaryButton>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
