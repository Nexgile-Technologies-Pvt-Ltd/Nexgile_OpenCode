/**
 * LRN-1: the pieces of the new Automations page: the numbers of the month, and the six lines **From idea to live code** with their
 * switches (docs/specs/automations.md). What they say is in overview-model.ts.
 *
 * A line that an automation does already is switched with one press. One that is made by the press asks first: what it does, what it may
 * cost, and the limit of its month, so it is on after two presses. A switch that cannot be pressed keeps the focus and says why.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, Info, LoaderCircle } from 'lucide-react'
import { AUTOMATION_LIMITS, type Automation, type AutomationFacts, type AutomationLine, type AutomationLineId, type AutomationOverview, type SwitchLineBody } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { formatDate, formatDateTime, formatDay, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { AlertCard } from '../components/AlertCard'
import { useOnlyReadWords } from '../components/only-read'
import { WithoutPrice } from '../agent/without-price'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { listSearchOf } from '../differences/list-model'
import { automationPath, automationRunPath, automationRunsPath, differencesPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { mayTakeOver, pendingWords } from './model'
import {
  barDay,
  barHeights,
  costWords,
  doneWords,
  dollars,
  failingWords,
  figuresOf,
  LINE_KEYS,
  missingWords,
  monthOf,
  pausedWords,
  switchState,
  together,
  whenWords,
  type Done,
} from './overview-model'
import { lineMonthWords, wouldWords } from './offers-model'

// ── the numbers ─────────────────────────────────────────────────────────────

/** The numbers of the month; each opens the list of what it counts. */
export function Figures({ overview, orgSlug, projectKey }: { overview: Pick<AutomationOverview, 'figures' | 'month'>; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const figures = figuresOf(overview)
  return (
    <ul role="list" aria-label={t('specs.automations.figures.label')} className={`${SPECS_PANEL} grid min-w-0 grid-cols-2 overflow-hidden ${figures.length > 4 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`} data-automation-figures="">
      {figures.map((f) => {
        const inside = (
          <>
            <span className="text-label-sm text-foreground/75">{t(f.label)}</span>
            <span className="text-title font-semibold tracking-tight wrap-anywhere tabular-nums" data-figure-value="">{typeof f.value === 'string' ? f.value : t(f.value.key, f.value.values)}</span>
            <span className="flex min-w-0 flex-wrap gap-x-2 text-label-sm text-foreground/70">
              {f.notes.map((n) => (
                <span key={n.key}>{t(n.key, n.values)}</span>
              ))}
            </span>
          </>
        )
        const href = 'runs' in f.counts
          ? automationRunsPath(orgSlug, projectKey, { of: f.counts.runs })
          : differencesPath(orgSlug, projectKey, listSearchOf({ show: 'all', by: 'kind', found: f.counts.foundIn }))
        return (
          <li key={f.id} className="-mb-px flex min-w-0 border-b border-e border-border" data-automation-figure={f.id}>
            <ShellLink href={href} className="flex min-w-0 flex-1 flex-col gap-0.5 px-4 py-3 text-foreground no-underline outline-none hover:bg-sunken focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-5">
              {inside}
            </ShellLink>
          </li>
        )
      })}
    </ul>
  )
}

/** The runs of the last fourteen days as small bars, today at the end. Each has its number in a tooltip, and all are read out as one. */
export function MiniBars({ days, firstDay }: { days: readonly number[]; firstDay: string }) {
  const { t } = useTranslation()
  const heights = barHeights(days)
  return (
    <span role="img" aria-label={t('specs.automations.lines.bars', { days: days.length, numbers: days.map((n) => formatNumber(n)).join(', ') })} className="inline-flex h-5 shrink-0 items-stretch" data-automation-bars={days.join(',')}>
      {days.map((n, i) => (
        <span key={i} title={t('specs.automations.lines.bar', { day: formatDay(barDay(firstDay, i)), runs: t('specs.automations.lines.runs', { count: n }) })} className="flex items-end px-px">
          <span className={`w-[3px] ${n === 0 ? 'h-px bg-foreground/50' : 'rounded-t-[1px] bg-accent'}`} style={n === 0 ? undefined : { height: `${heights[i]}%` }} />
        </span>
      ))}
    </span>
  )
}

// ── a switch ────────────────────────────────────────────────────────────────

/** A switch that keeps the focus and its words while it waits or cannot be pressed. */
export function LineSwitch({ on, busy, locked, labelledBy, describedBy, onPress, line }: { on: boolean; busy: boolean; locked: boolean; labelledBy: string; describedBy?: string; onPress(button: HTMLButtonElement): void; line: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-disabled={locked || busy || undefined}
      aria-busy={busy || undefined}
      onClick={(event) => {
        if (!locked && !busy) onPress(event.currentTarget)
      }}
      data-line-switch={line}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border outline-none transition-colors before:absolute before:-inset-x-2 before:-inset-y-3.5 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
        on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'
      } ${locked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
    >
      {busy ? (
        <LoaderCircle aria-hidden="true" className={`size-3.5 animate-spin motion-reduce:animate-none ${on ? 'translate-x-4 text-on-accent' : 'translate-x-0.5 text-foreground'}`} />
      ) : (
        <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform motion-reduce:transition-none ${on ? 'translate-x-4 bg-on-accent' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
      )}
    </button>
  )
}

// ── a line ──────────────────────────────────────────────────────────────────

/** What came of the last press on a line. */
export type LineProblem = SpecsProblem & { month?: true }

export interface LinesProps {
  orgSlug: string
  projectKey: string
  overview: AutomationOverview
  automations: readonly Automation[]
  /** Nobody entered a price for the model that the project's agent works with. */
  isUnpriced?: boolean
  /** The names of the project's repositories by id. */
  repositories: ReadonlyMap<string, string>
  /** The line whose answer is on its way. */
  busy: AutomationLineId | null
  /** The line whose switch asks first. */
  asking: AutomationLineId | null
  problem: { line: AutomationLineId; problem: LineProblem } | null
  /** What the last press did, for the reader of the page. */
  said: { text: string; run: string | null } | null
  onAsk(line: AutomationLineId | null): void
  onSwitch(line: AutomationLineId, body: SwitchLineBody): void
}

/** Before a line is made: what it does and may cost, and the one thing that is asked, the limit of its month. */
function AskLine({ line, name, busy, isUnpriced, problem, onSwitch, onClose }: { line: AutomationLine; name: string; busy: boolean; isUnpriced: boolean; problem: LineProblem | null; onSwitch(monthUsd: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { plan } = line
  const [month, setMonth] = useState(() => amountText(plan.monthUsd))
  const [wrong, setWrong] = useState(false)
  const yes = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => yes.current?.focus(), [])
  useEffect(() => {
    if (problem?.month) field.current?.focus()
  }, [problem])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const amount = monthOf(month, plan.maxCostUsdPerRun, AUTOMATION_LIMITS.maxCostUsdPerMonth)
    setWrong(amount === null)
    if (amount === null) field.current?.focus()
    else onSwitch(amount)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || busy) return
    event.stopPropagation()
    onClose()
  }
  const inMonth = lineMonthWords(line, (key, values) => t(key, values))
  const range = t('specs.automations.lines.ask.monthRange', { min: formatNumber(plan.maxCostUsdPerRun), max: formatNumber(AUTOMATION_LIMITS.maxCostUsdPerMonth) })
  return (
    <form role="group" aria-labelledby={`${id}-title`} noValidate onSubmit={submit} onKeyDown={onKeyDown} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken px-3 py-3 sm:ms-12" data-line-ask={line.id}>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm wrap-anywhere">
        <h3 id={`${id}-title`} className="font-semibold">{t('specs.automations.lines.ask.title', { name })}</h3>
        <p id={`${id}-what`}>
          {t(LINE_KEYS[line.id].what)} {t(isUnpriced ? 'specs.automations.lines.ask.runs' : 'specs.automations.lines.ask.cost', { run: dollars(plan.maxCostUsdPerRun), count: plan.maxRunsPerDay })}
          {plan.firstCheck && ` ${t(isUnpriced ? 'specs.automations.lines.ask.firstUnpriced' : 'specs.automations.lines.ask.first', { count: plan.firstCheck.documents, cost: dollars(plan.firstCheck.estimatedCostUsd) })}`}
        </p>
        {inMonth && <p data-line-in-month={line.month?.cost.usd ?? ''}>{inMonth}.</p>}
      </div>
      <div className="max-w-xs">
        <TextField
          ref={field}
          id={`${id}-month`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          label={t('specs.automations.lines.ask.month')}
          hint={(line.repositories?.all ?? 0) > 1 ? t('specs.automations.lines.ask.costEach', { count: line.repositories!.all }) : undefined}
          error={wrong || problem?.month ? range : undefined}
          value={month}
          onChange={(event) => {
            setMonth(event.target.value)
            setWrong(false)
          }}
          className="pointer-coarse:min-h-11"
          data-line-month=""
        />
      </div>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton ref={yes} type="submit" aria-disabled={busy || undefined} aria-describedby={`${id}-what`} className="min-h-8 px-3 text-label-sm pointer-coarse:min-h-11" data-line-yes="">
          {busy && <LoaderCircle aria-hidden="true" className="me-2 size-4 animate-spin motion-reduce:animate-none" />}
          {t('specs.automations.lines.ask.yes')}
        </PrimaryButton>
        <SecondaryButton type="button" aria-disabled={busy || undefined} className="min-h-8 px-3 text-label-sm pointer-coarse:min-h-11" onClick={() => !busy && onClose()} data-line-no="">
          {t('specs.automations.lines.ask.no')}
        </SecondaryButton>
      </div>
    </form>
  )
}

function Note({ id, icon: Icon = Info, children, ...data }: { id?: string; icon?: typeof Info; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <p id={id} className="flex min-w-0 items-start gap-1.5 text-label-sm text-foreground/75 wrap-anywhere sm:ms-12" {...data}>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  )
}

function Line({ line, p }: { line: AutomationLine; p: LinesProps }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const switchRef = useRef<HTMLButtonElement | null>(null)
  const { overview, orgSlug, projectKey } = p
  const mine = line.automationIds.flatMap((a) => p.automations.find((x) => x.id === a) ?? [])
  const facts = line.automationIds.flatMap((a) => overview.facts.find((f) => f.automationId === a) ?? [])
  const name = t(LINE_KEYS[line.id].name)
  const say = (key: string, values?: Record<string, string | number>) => t(key, values)
  const done: Done = together(facts)
  const cost = costWords(done, say)
  // SWI-1: what it would have done while it is off
  const would = wouldWords(line, say)
  const can = switchState(line, overview)
  const busy = p.busy === line.id
  const asks = p.asking === line.id
  const firstRepository = [...p.repositories.values()][0] ?? null
  const missing = !can.can && can.why === 'missing' ? missingWords(line, { orgSlug, projectKey, repository: firstRepository }) : null
  const paused = pausedWords(line, mine)
  // the newest switch of the line's automations: everybody sees who it was
  const switched = facts.flatMap((f) => f.switched ?? []).sort((a, b) => b.at.localeCompare(a.at))[0]
  // one that a person switched off is not waited for
  const failing = line.on || paused ? facts.map((f) => failingWords(f, mine.find((a) => a.id === f.automationId)?.action.type, say)).find((f) => f !== null) : undefined
  const waits = line.on ? facts.find((f) => f.waitsUntil !== null) : undefined
  const problem = p.problem?.line === line.id ? p.problem.problem : null
  const noteId = `${id}-note`
  const only = mine.length === 1 ? mine[0]! : null
  const person = switched && (switched.by?.name ?? t('specs.automations.person.deleted'))
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-border py-3 first:border-t-0" data-automation-line={line.id} data-line-on={line.on ? '' : undefined}>
      <div className="flex min-w-0 items-center gap-3">
        <LineSwitch
          on={line.on}
          busy={busy}
          locked={!can.can}
          labelledBy={`${id}-name`}
          describedBy={[`${id}-when`, (missing || (!can.can && can.why === 'adminsOnly')) && noteId, !overview.canManage && 'automation-lines-ask'].filter(Boolean).join(' ')}
          line={line.id}
          onPress={(button) => {
            switchRef.current = button
            if (can.can && can.asks) p.onAsk(asks ? null : line.id)
            else p.onSwitch(line.id, { on: !line.on })
          }}
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">
            <p className="min-w-0 text-label font-semibold wrap-anywhere">
              {only ? (
                <ShellLink id={`${id}-name`} href={automationPath(orgSlug, projectKey, only.id)} className="rounded-sm text-foreground no-underline underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent" data-line-name="">{name}</ShellLink>
              ) : (
                <span id={`${id}-name`} data-line-name="">{name}</span>
              )}
            </p>
            <p id={`${id}-when`} className="text-label-sm text-foreground/75 wrap-anywhere">
              <span data-line-when="">{whenWords(line, mine, locale, say, (r) => p.repositories.get(r) ?? null)}</span>
              {switched && (
                <span data-line-switched="">
                  {' · '}
                  {t(line.on ? 'specs.automations.lines.onBy' : 'specs.automations.lines.offBy', { when: formatDate(switched.at), person })}
                </span>
              )}
            </p>
          </div>
          {(line.on || done.runs > 0 || done.waiting > 0) && (
            <div className="flex shrink-0 items-center gap-3" data-line-done="">
              <div className="flex flex-col sm:items-end">
                {only ? (
                  <ShellLink href={automationRunsPath(orgSlug, projectKey, { automationId: only.id })} aria-label={t('specs.automations.lines.runsOf', { name, runs: doneWords(done, say) })} className="rounded-sm text-label-sm text-foreground no-underline outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-accent" data-line-runs="">
                    {doneWords(done, say)}
                  </ShellLink>
                ) : (
                  <span className="text-label-sm" data-line-runs="">{doneWords(done, say)}</span>
                )}
                {cost && <span className="text-label-sm text-foreground/75 tabular-nums" data-line-cost="">{cost}</span>}
              </div>
              <MiniBars days={done.days} firstDay={overview.firstDay} />
            </div>
          )}
        </div>
      </div>
      {would && <p className="text-label-sm text-foreground/75 wrap-anywhere sm:ms-12" data-line-would={line.month?.would?.runs}>{would}.</p>}
      {missing && (
        <Note id={noteId} data-line-missing={line.missing ?? ''}>
          {t(missing.text)}{' '}
          {missing.link && <ShellLink href={missing.link.href} aria-describedby={`${id}-name`} className={`${SPECS_LINK} text-accent`}>{t(missing.link.label)}</ShellLink>}
        </Note>
      )}
      {!can.can && can.why === 'adminsOnly' && (
        <Note id={noteId} data-line-admins-only="">
          {overview.ask.admins.length > 0 ? t('specs.automations.lines.adminsOnly', { people: overview.ask.admins.join(', ') }) : t('specs.automations.lines.adminsOnlyNobody')}
        </Note>
      )}
      {paused && !failing && <Note data-line-paused="">{t(paused.key)}</Note>}
      {waits?.waitsUntil && (
        <Note icon={Clock} data-line-waits={waits.waitsUntil.limit}>
          {waits.waitsUntil.limit === 'month' ? t('specs.automations.lines.waitsMonth', { when: formatDay(waits.waitsUntil.at.slice(0, 10)) }) : t('specs.automations.lines.waitsDay', { when: formatDateTime(waits.waitsUntil.at) })}{' '}
          {overview.canManage && <ShellLink href={automationPath(orgSlug, projectKey, waits.automationId)} aria-describedby={`${id}-name`} className={`${SPECS_LINK} text-accent`}>{t('specs.automations.lines.raise')}</ShellLink>}
        </Note>
      )}
      {line.on && overview.canManage && line.repositories && line.repositories.covered < line.repositories.all && (
        <Note data-line-covered="">
          {t('specs.automations.lines.covered', { covered: line.repositories.covered, all: line.repositories.all })}{' '}
          <button type="button" aria-disabled={busy || undefined} aria-describedby={`${id}-name`} onClick={() => !busy && p.onSwitch(line.id, { on: true })} className={`${SPECS_LINK} text-accent`} data-line-cover-all="">
            {t('specs.automations.lines.coverAll')}
          </button>
        </Note>
      )}
      {mine.length > 1 && (
        <ul role="list" aria-label={t('specs.automations.lines.itsAutomations', { name })} className="flex min-w-0 flex-col gap-1.5 text-label-sm sm:ms-12" data-line-automations="">
          {mine.map((a) => (
            <li key={a.id} className="flex min-w-0 flex-wrap gap-x-2">
              <ShellLink href={automationPath(orgSlug, projectKey, a.id)} className={`min-w-0 wrap-anywhere ${SPECS_LINK}`}>{a.name}</ShellLink>
              {a.trigger.type === 'code_push' && p.repositories.has(a.trigger.repositoryId) && <span className="min-w-0 wrap-anywhere">{p.repositories.get(a.trigger.repositoryId)}</span>}
              <span className="text-foreground/75">
                {t(a.enabled && a.pausedReason === null ? 'specs.automations.state.active' : 'specs.automations.state.disabled')} · {doneWords(facts.find((f) => f.automationId === a.id) ?? { runs: 0, waiting: 0, pullRequests: 0 }, say)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {failing && (
        <div className="sm:ms-12" data-line-failing="">
          <AlertCard kind="warning" title={failing.title} text={failing.text} main={{ label: t('specs.automations.failing.look'), href: automationRunPath(orgSlug, projectKey, failing.runId) }} />
        </div>
      )}
      {asks && can.can && (
        <AskLine
          line={line}
          name={name}
          busy={busy}
          isUnpriced={p.isUnpriced === true}
          problem={problem}
          onSwitch={(month) => p.onSwitch(line.id, { on: true, maxCostUsdPerMonth: month })}
          onClose={() => {
            p.onAsk(null)
            switchRef.current?.focus()
          }}
        />
      )}
      {problem && !problem.month && (
        <p role="alert" className="text-label-sm text-destructive wrap-anywhere sm:ms-12" data-line-problem="">
          {t(problem.key, problem.values)}
        </p>
      )}
    </li>
  )
}

/** The six lines, in the order of the work. */
export function Lines(p: LinesProps) {
  const { t } = useTranslation()
  const id = useId()
  const { ask, canManage } = p.overview
  const onlyRead = useOnlyReadWords()
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col px-4 py-4 sm:px-5`} data-automation-lines="">
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.automations.lines.title')}</h2>
      <p className="mt-1 text-label-sm text-foreground/75">{t('specs.automations.lines.intro')}</p>
      {!canManage && (
        <p id="automation-lines-ask" className="mt-1 text-label-sm text-foreground/75" data-lines-ask="">
          {onlyRead ?? (ask.manage.length > 0 ? t('specs.automations.lines.askSomebody', { people: ask.manage.join(', ') }) : t('specs.automations.lines.askNobody'))}
        </p>
      )}
      <div role="status" className="text-label-sm" data-lines-said="">
        {p.said && (
          <p className="mt-2 rounded-md bg-success-tint px-3 py-2 wrap-anywhere">
            {p.said.text}{' '}
            {p.said.run && <ShellLink href={automationRunPath(p.orgSlug, p.projectKey, p.said.run)} className={SPECS_LINK}>{t('specs.automations.lines.openFirst')}</ShellLink>}
          </p>
        )}
      </div>
      <ul role="list" aria-labelledby={`${id}-title`} className="mt-2 flex min-w-0 flex-col">
        {p.overview.lines.map((line) => (
          <Line key={line.id} line={line} p={p} />
        ))}
      </ul>
    </section>
  )
}

/** The automations of a list that failed several times in a row, each with its reason and the run to look at. */
export function FailingOnes({ automations, facts, orgSlug, projectKey }: { automations: readonly Automation[]; facts: readonly AutomationFacts[]; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <>
      {automations.filter((a) => a.enabled).flatMap((a) => {
        const words = failingWords(facts.find((f) => f.automationId === a.id) ?? { failing: null }, a.action.type, (key, values) => t(key, values))
        return words
          ? [<AlertCard key={a.id} kind="warning" title={t('specs.automations.failing.titleNamed', { name: a.name, title: words.title })} text={words.text} main={{ label: t('specs.automations.failing.look'), href: automationRunPath(orgSlug, projectKey, words.runId) }} />]
          : []
      })}
    </>
  )
}

/** The automations that this person is asked to run as themselves, each with the way to the page that says what it may do and has Take over. */
export function AskedOnes({ automations, me, orgSlug, projectKey }: { automations: readonly Automation[]; me: string | null; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <>
      {automations.filter((a) => mayTakeOver(a, me)).map((a) => {
        const words = pendingWords(a, true, t('specs.automations.person.deleted'))
        return words && <AlertCard key={a.id} kind="question" title={t('specs.automations.asked.title', { name: a.name })} text={t(words.key, words.values)} main={{ label: t('specs.automations.asked.look'), href: automationPath(orgSlug, projectKey, a.id) }} />
      })}
    </>
  )
}
