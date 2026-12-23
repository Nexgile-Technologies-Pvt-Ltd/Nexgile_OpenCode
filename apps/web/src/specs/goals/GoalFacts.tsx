/** What the page Goals says of a goal (SCP-14): its words and where they stand, and how it changed, with the date and the reason. */
import { useTranslation } from 'react-i18next'
import type { GoalChange, SpecGoal } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { projectDocPath } from '../paths'
import { BADGE } from '../standards/parts'
import { LINK, type GoalsAt } from './GoalRows'
import { changeKind } from './model'

const KIND_LOOKS = {
  changed: { key: 'specs.goals.changed', look: 'border-info/50 bg-info-tint' },
  gone: { key: 'specs.goals.gone', look: 'border-destructive/40 bg-destructive/10' },
  added: { key: 'specs.goals.added', look: 'border-success/40 text-success' },
} as const

export function KindBadge({ kind }: { kind: keyof typeof KIND_LOOKS }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${KIND_LOOKS[kind].look}`} data-goal-kind={kind}>{t(KIND_LOOKS[kind].key)}</span>
}

/** `GOAL-3` and its words; a goal that is gone has its last ones. */
export function GoalWords({ goal, at, level: Heading = 'h3', id }: { goal: SpecGoal; at: GoalsAt; level?: 'h3' | 'h4'; id?: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Heading id={id} className="text-label font-semibold wrap-anywhere">
        <span className="font-mono">{goalId(goal.number)}</span>: <span className={goal.isGone ? 'text-foreground/70' : ''} dir="auto">{goal.words}</span>
      </Heading>
      {goal.document && (
        <p className="text-label-sm text-foreground/70 wrap-anywhere">
          {t('specs.goals.standsIn')}{' '}
          {goal.document.name ? <ShellLink href={projectDocPath(at.orgSlug, at.projectKey, goal.document.name)} className={LINK} data-goal-document=""><span dir="auto">{goal.document.title}</span></ShellLink> : <span dir="auto">{goal.document.title}</span>}
        </p>
      )}
      {goal.isRepeated && <p className="text-label-sm text-foreground/70" data-goal-repeated="">{t('specs.goals.repeated', { goal: goalId(goal.number) })}</p>}
    </div>
  )
}

function Change({ goal, change: c, onExplain }: { goal: SpecGoal; change: GoalChange; onExplain: ((goal: SpecGoal, change: GoalChange) => void) | null }) {
  const { t } = useTranslation()
  const kind = changeKind(c)
  const when = formatDateTime(c.at)
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-goal-change={c.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <KindBadge kind={kind} />
        <span className="text-foreground/70 wrap-anywhere">{t(c.byName ? 'specs.goals.changedBy' : 'specs.goals.changedOn', { name: c.byName ?? '', date: when })}</span>
      </div>
      {/* the last words of a goal that is gone stand above already */}
      {kind !== 'added' && !(kind === 'gone' && c.was === goal.words) && (
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="min-w-0"><dt className="text-foreground/70">{t('specs.goals.before')}</dt><dd className="border-l-2 border-border pl-3 wrap-anywhere" dir="auto" data-goal-was="">{c.was}</dd></div>
          {c.now !== null && <div className="min-w-0"><dt className="text-foreground/70">{t('specs.goals.now')}</dt><dd className="border-l-2 border-accent pl-3 wrap-anywhere" dir="auto" data-goal-now="">{c.now}</dd></div>}
        </dl>
      )}
      {(c.reason || onExplain) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {c.reason && (
            <p className="min-w-0 flex-1 basis-48 wrap-anywhere" data-goal-change-reason="">
              {t('specs.goals.why')} <span dir="auto">{c.reason}</span>
              {c.reasonByName && c.reasonByName !== c.byName && <span className="text-foreground/70"> {t('specs.goals.whyBy', { name: c.reasonByName })}</span>}
            </p>
          )}
          {onExplain && (
            <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => onExplain(goal, c)} aria-label={t('specs.goals.actOf', { action: t(c.reason ? 'specs.goals.reason.change' : 'specs.goals.reason.add'), name: `${goalId(goal.number)}, ${when}` })} data-goal-explain="">{t(c.reason ? 'specs.goals.reason.change' : 'specs.goals.reason.add')}</SecondaryButton>
          )}
        </div>
      )}
    </div>
  )
}

/** How a goal changed, the newest first. `openFirst`: the newest is what the list below is about, and stands there open. */
export function GoalChanges({ goal, openFirst, onExplain }: { goal: SpecGoal; openFirst: boolean; onExplain: ((goal: SpecGoal, change: GoalChange) => void) | null }) {
  const { t } = useTranslation()
  const [first, ...rest] = goal.changes
  if (!first) return null
  const earlier = openFirst ? rest : goal.changes
  return (
    <>
      {openFirst && <Change goal={goal} change={first} onExplain={onExplain} />}
      {earlier.length > 0 && (
        <details className="min-w-0 text-label-sm" data-goal-history={earlier.length}>
          <summary className="w-fit cursor-pointer rounded-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t(openFirst ? 'specs.goals.earlier' : 'specs.goals.history', { count: earlier.length })}</summary>
          <ol className="mt-3 flex min-w-0 flex-col gap-4">
            {earlier.map((c) => <li key={c.id} className="min-w-0"><Change goal={goal} change={c} onExplain={onExplain} /></li>)}
          </ol>
        </details>
      )}
    </>
  )
}
