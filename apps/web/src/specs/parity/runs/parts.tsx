/** RPL-6: the pieces of the page of the compared runs: the count of quiet runs, the kinds of differences, the days, the rules. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Bug, Check, CircleHelp, Pencil, Trash2 } from 'lucide-react'
import { openPointKey, type ParityRun, type ParityRuns, type RunGroup, type RunRule } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { ShellLink } from '../../components/parts'
import { openPointPath, testBugPath } from '../../paths'
import { useVersionTimes } from '../../versions/parts'
import { AGAIN_KEYS, groupWords, isOver, kindName, patternWords, shortList, STATE_KEYS, whenWords } from './model'

const SMALL = 'h-8 gap-1.5 px-2'
const NOTE = 'rounded border border-info/50 bg-info-tint px-1.5 py-0.5 text-label-sm'
const HEAD = 'px-3 py-2 text-left font-medium text-foreground/70'
const CELL = 'px-3 py-2.5 align-top max-md:block max-md:px-0 max-md:py-0.5'
const NUMBER = `${CELL} text-right tabular-nums max-md:text-left`
/** The heading of a cell in front of its words, where the table has no columns. */
const Label = ({ children }: { children: ReactNode }) => <span className="text-foreground/70 md:hidden">{children}: </span>

/** "7 of 10 runs in a row without a new difference", as a sentence and as a bar. */
export function QuietCount({ runs, busy, onGoal }: { runs: Pick<ParityRuns, 'quiet' | 'goal' | 'mayEdit' | 'openInAll'>; busy: boolean; onGoal(): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { quiet, goal } = runs
  const reached = quiet.count >= goal
  return (
    <section aria-label={t('specs.parityRuns.quiet.label')} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border px-4 py-3" data-runs-quiet={quiet.count} data-runs-goal-of={goal} data-runs-reached={reached ? '' : undefined}>
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
        <p className="text-label font-semibold">{t('specs.parityRuns.quiet.count', { count: goal, formatted: formatNumber(goal), quiet: formatNumber(quiet.count) })}</p>
        <div aria-hidden="true" className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-foreground/10">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (quiet.count / goal) * 100)}%` }} />
        </div>
        <p className="text-label-sm text-foreground/80">
          {reached ? <span className="inline-flex items-center gap-1"><Check aria-hidden="true" className="size-4 shrink-0" />{t('specs.parityRuns.quiet.reached')}</span> : t('specs.parityRuns.quiet.hint')}
          {quiet.since && <> {t('specs.parityRuns.quiet.since', { day: day(quiet.since) })}</>}
        </p>
        {reached && runs.openInAll > 0 && <p className="text-label-sm" data-runs-still-open="">{t('specs.parityRuns.quiet.stillOpen', { count: runs.openInAll, formatted: formatNumber(runs.openInAll) })}</p>}
      </div>
      {runs.mayEdit && <SecondaryButton onClick={onGoal} disabled={busy} data-runs-set-goal="">{t('specs.parityRuns.quiet.change')}</SecondaryButton>}
    </section>
  )
}

export interface GroupListProps {
  groups: readonly RunGroup[]
  /** May decide: a box and a button for each. */
  mayEdit: boolean
  busy: boolean
  ticked: ReadonlySet<string>
  orgSlug: string
  projectKey: string
  /** The key of the old system's project; null when the person cannot read it. */
  oldKey: string | null
  onTick(id: string, on: boolean): void
  onDecide(groups: readonly RunGroup[]): void
  onRows(group: RunGroup): void
  onReopen(group: RunGroup): void
}

/** The kinds of differences: each with its field, what its rows have in common, its groups of cases, and what is to do. */
export function GroupList({ groups, mayEdit, busy, ticked, orgSlug, projectKey, oldKey, onTick, onDecide, onRows, onReopen }: GroupListProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
      {groups.map((g) => {
        const name = kindName(g, t)
        const where = groupWords(g, t)
        const waits = g.state === 'open' || g.state === 'unknown'
        return (
          <li key={g.id} className="flex min-w-0 items-start gap-3 px-3 py-3 text-label-sm" data-runs-group={g.id} data-state={g.state}>
            {mayEdit && waits && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked.has(g.id)} disabled={busy} aria-label={t('specs.parityRuns.tick', { name })} onChange={(event) => onTick(g.id, event.target.checked)} data-runs-tick="" />}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="wrap-anywhere">
                <span className="font-medium">{g.field}</span>, {patternWords(g.pattern, t)}
              </p>
              <p className="text-foreground/80 wrap-anywhere">
                {t('specs.parityRuns.rowsOf', { count: g.rows, formatted: formatNumber(g.rows) })}, {t('specs.parityRuns.casesOf', { count: g.cases, formatted: formatNumber(g.cases) })}
                {where && <>, {where}</>}
              </p>
              <p className="text-foreground/70">{g.firstDay === g.lastDay ? t('specs.parityRuns.seen.once', { day: day(g.firstDay) }) : t('specs.parityRuns.seen.from', { first: day(g.firstDay), last: day(g.lastDay) })}</p>
              {(g.state !== 'open' || g.again) && (
                <p className="flex min-w-0 flex-wrap items-center gap-2">
                  {g.state !== 'open' && <span className={g.state === 'unknown' ? `inline-flex items-center gap-1 ${NOTE}` : 'inline-flex items-center gap-1 rounded bg-foreground/[0.06] px-1.5 py-0.5'}>{g.state === 'unknown' ? <CircleHelp aria-hidden="true" className="size-3.5 shrink-0" /> : g.state === 'new_wrong' ? <Bug aria-hidden="true" className="size-3.5 shrink-0" /> : <Check aria-hidden="true" className="size-3.5 shrink-0" />}{t(STATE_KEYS[g.state])}</span>}
                  {g.again && <span className={NOTE} data-runs-again={g.again}>{t(AGAIN_KEYS[g.again])}</span>}
                  {g.bug && <ShellLink href={testBugPath(orgSlug, projectKey, g.bug.number)} className="text-accent underline underline-offset-2" data-runs-bug-link={g.bug.number}>{`BUG-${g.bug.number}`}</ShellLink>}
                  {g.point && (oldKey ? <ShellLink href={openPointPath(orgSlug, oldKey, g.point.number)} className="text-accent underline underline-offset-2" data-runs-point-link={g.point.number}>{openPointKey(g.point.number)}</ShellLink> : <span>{openPointKey(g.point.number)}</span>)}
                  {g.at && <span className="text-foreground/70">{g.by ? t('specs.parityRuns.decidedBy', { name: g.by.name ?? t('specs.parityRuns.someone'), day: day(g.at.slice(0, 10)) }) : day(g.at.slice(0, 10))}</span>}
                </p>
              )}
              {g.note && <p className="whitespace-pre-wrap wrap-anywhere" data-runs-note-of="">{g.note}</p>}
              {waits && g.suggestion && (
                <p className="flex min-w-0 items-start gap-1.5 rounded-md border border-border bg-sunken px-2 py-1.5" data-runs-suggestion={g.suggestion.state}>
                  <Bot aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0 wrap-anywhere"><span className="font-medium">{t('specs.parityRuns.suggestion.title', { state: t(STATE_KEYS[g.suggestion.state]) })}</span> {g.suggestion.reason}</span>
                </p>
              )}
              <div className="flex min-w-0 flex-wrap gap-2 pt-1">
                {mayEdit && waits && <SecondaryButton className={SMALL} onClick={() => onDecide([g])} disabled={busy} aria-label={t('specs.parityRuns.decide.openOf', { name })} data-runs-decide="">{t('specs.parityRuns.decide.open')}</SecondaryButton>}
                {g.runId && <SecondaryButton className={SMALL} onClick={() => onRows(g)} disabled={busy} aria-label={t('specs.parityRuns.rows.openOf', { name })} data-runs-show-rows="">{t('specs.parityRuns.rows.open')}</SecondaryButton>}
                {mayEdit && !waits && <SecondaryButton className={SMALL} onClick={() => onReopen(g)} disabled={busy} aria-label={t('specs.parityRuns.reopenOf', { name })} data-runs-reopen="">{t('specs.parityRuns.reopen')}</SecondaryButton>}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Days the table begins with. */
const DAYS = 14
/** Run by run, the newest first: the cases, those that are equal, and the differences by what they were when the run came. */
export function RunTable({ runs, runsInAll, mayEdit, busy, onDelete, onRows }: { runs: readonly ParityRun[]; runsInAll: number; mayEdit: boolean; busy: boolean; onDelete(run: ParityRun): void; onRows(run: ParityRun): void }) {
  const { t } = useTranslation()
  const { day, dateTime } = useVersionTimes()
  const [all, setAll] = useState(false)
  const shown = all ? runs : runs.slice(0, DAYS)
  const columns = [
    ['cases', t('specs.parityRuns.day.cases')],
    ['equal', t('specs.parityRuns.day.equal')],
    ['expected', t('specs.parityRuns.day.expected')],
    ['known', t('specs.parityRuns.day.known')],
    ['fresh', t('specs.parityRuns.day.fresh')],
    ['open', t('specs.parityRuns.day.open')],
  ] as const
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <table className="w-full border-collapse text-label-sm max-md:block" data-runs-days={runs.length}>
        <caption className="sr-only">{t('specs.parityRuns.day.title')}</caption>
        <thead className="max-md:sr-only">
          <tr className="border-b border-border">
            <th scope="col" className={HEAD}>{t('specs.parityRuns.day.day')}</th>
            {columns.map(([key, words]) => <th key={key} scope="col" className={`${HEAD} text-right`}>{words}</th>)}
            <th scope="col" className={HEAD}><span className="sr-only">{t('specs.parityRuns.actions')}</span></th>
          </tr>
        </thead>
        <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
          {shown.map((r) => (
            <tr key={r.id} className="border-b border-border max-md:block max-md:rounded-lg max-md:border max-md:p-3" data-runs-run={r.day}>
              <th scope="row" className={`${CELL} text-left font-medium`}>
                {day(r.day)}
                <span className="block font-normal text-foreground/70">
                  {t('specs.parityRuns.day.sent', { name: r.by?.name ?? t('specs.parityRuns.someone'), time: dateTime(r.at) })}
                  {r.replaced > 0 && <> {t('specs.parityRuns.day.replaced', { count: r.replaced, formatted: formatNumber(r.replaced) })}</>}
                </span>
              </th>
              {columns.map(([key, words]) => (
                <td key={key} className={`${NUMBER} ${key === 'fresh' && r.fresh > 0 ? 'font-semibold' : ''}`} data-runs-of={key}>
                  <Label>{words}</Label>
                  {formatNumber(r[key])}
                </td>
              ))}
              <td className={CELL}>
                <span className="flex min-w-0 flex-wrap justify-end gap-2 max-md:justify-start max-md:pt-1">
                  {r.kept && r.rows > 0 && <SecondaryButton className={SMALL} onClick={() => onRows(r)} disabled={busy} aria-label={t('specs.parityRuns.day.rowsOf', { day: day(r.day) })} data-runs-run-rows="">{t('specs.parityRuns.rows.open')}</SecondaryButton>}
                  {mayEdit && <SecondaryButton className={SMALL} onClick={() => onDelete(r)} disabled={busy} aria-label={t('specs.parityRuns.day.deleteOf', { day: day(r.day) })} data-runs-delete-run=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" /></SecondaryButton>}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!all && runs.length > DAYS && <SecondaryButton onClick={() => setAll(true)} data-runs-days-more="">{t('specs.parityRuns.day.more', { count: runs.length - DAYS, formatted: formatNumber(runs.length - DAYS) })}</SecondaryButton>}
      {all && runsInAll > runs.length && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.day.older', { count: runsInAll - runs.length, formatted: formatNumber(runsInAll - runs.length) })}</p>}
    </div>
  )
}

/** The expected differences: what is taken as expected, why, until when, and how many rows of the newest run it covers. */
export function RuleList({ rules, day: today, mayEdit, busy, onChange, onDelete }: { rules: readonly RunRule[]; /** The day of the newest run, or today. */ day: string; mayEdit: boolean; busy: boolean; onChange(rule: RunRule): void; onDelete(rule: RunRule): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const id = useId()
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
      {rules.map((r, n) => {
        const over = isOver(r, today)
        return (
          <li key={r.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 px-3 py-3 text-label-sm" data-runs-rule-row={r.id} data-over={over ? '' : undefined}>
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <p id={`${id}-${n}`} className="wrap-anywhere"><span className="font-medium">{r.field}</span>: {whenWords(r.when, t)}{r.groups && <>, {t('specs.parityRuns.rule.onlyFor', { groups: shortList(r.groups, t) })}</>}</p>
              <p className="whitespace-pre-wrap wrap-anywhere">{r.reason}</p>
              <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-foreground/70">
                {over ? <span className={`${NOTE} text-foreground`} data-runs-over="">{t('specs.parityRuns.rule.over', { day: day(r.until!) })}</span> : <span>{t('specs.parityRuns.rule.covers', { count: r.rows, formatted: formatNumber(r.rows) })}</span>}
                {!over && r.until && <span>{t('specs.parityRuns.rule.holdsUntil', { day: day(r.until) })}</span>}
                {r.item && <span className="min-w-0 wrap-anywhere">{t('specs.parityRuns.rule.belongsTo')} <span {...nameProps(r.item.name ?? t('specs.parityRuns.rule.itemHidden'), 200)} /></span>}
                {r.by && <span>{t('specs.parityRuns.decidedBy', { name: r.by.name ?? t('specs.parityRuns.someone'), day: day(r.at.slice(0, 10)) })}</span>}
              </p>
            </div>
            {mayEdit && (
              <span className="flex gap-2">
                <SecondaryButton className={SMALL} onClick={() => onChange(r)} disabled={busy} aria-label={t('specs.parityRuns.rule.changeOf', { field: r.field })} aria-describedby={`${id}-${n}`} data-runs-change-rule=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" /></SecondaryButton>
                <SecondaryButton className={SMALL} onClick={() => onDelete(r)} disabled={busy} aria-label={t('specs.parityRuns.rule.deleteOf', { field: r.field })} aria-describedby={`${id}-${n}`} data-runs-delete-rule=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" /></SecondaryButton>
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
