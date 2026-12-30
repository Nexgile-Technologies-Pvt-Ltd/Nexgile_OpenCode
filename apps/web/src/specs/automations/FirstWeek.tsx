/**
 * SWI-1, "The first week together": who approves a run may tick the automations that keep its result true from then on
 * (docs/specs/automations.md). Each is off until it is ticked, and stands there with what a month of it costs.
 *
 * For the page that approves a run (RPO-7's today, WHL-2's and WHL-5's of the plan #2219):
 *
 * 1. `useFirstWeek` says which of them the person can switch on now: [] while `specs.full_depth` is off, without the right, or when nothing is left.
 * 2. `FirstWeek` shows them, with the ticks of the page around it.
 * 3. Once the run has started, `switchOnFirstWeek` switches the ticked ones on; a run never waits for them, and one that fails does not stop the others.
 * 4. `FirstWeekSaid` says what came of it.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AUTOMATION_OFFERS, createIdempotencyKey, type AutomationLine, type AutomationOfferId } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { formatList } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { about, firstWords, monthWords, OFFER_KEYS } from './offers-model'
import { lineProblem } from './overview-model'

export type FirstWeekLine = Pick<AutomationLine, 'plan'> & { id: AutomationOfferId; month: NonNullable<AutomationLine['month']> }

/** The lines that are off and that the person can switch on, in the order of the offers. */
export function firstWeekOf(overview: { lines: readonly AutomationLine[]; canManage: boolean; canSetRisky: boolean }): FirstWeekLine[] {
  if (!overview.canManage) return []
  return AUTOMATION_OFFERS.flatMap((id) => {
    const line = overview.lines.find((l) => l.id === id)
    return line?.month && !line.on && line.missing === null && (!line.adminsOnly || overview.canSetRisky) ? [{ id, plan: line.plan, month: line.month }] : []
  })
}

export function useFirstWeek(client: SpecsClient, orgId: string, projectId: string, isWanted: boolean): readonly FirstWeekLine[] {
  const isOn = useFlag('specs.full_depth', orgId) && isWanted
  const of = `${orgId}:${projectId}`
  const [read, setRead] = useState<{ of: string; lines: readonly FirstWeekLine[] } | null>(null)
  useEffect(() => {
    if (!isOn) return
    let isHere = true
    client.call('specs.automations.overview', { params: { orgId, projectId } }).then(
      (overview) => isHere && setRead({ of, lines: firstWeekOf(overview) }),
      // the run is what the person came for: without an answer they find the automations on their own page
      () => undefined,
    )
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId, of, isOn])
  return isOn && read?.of === of ? read.lines : NONE
}
const NONE: readonly FirstWeekLine[] = []

export function FirstWeek({ lines, chosen, busy = false, onChoose }: { lines: readonly FirstWeekLine[]; chosen: ReadonlySet<AutomationOfferId>; busy?: boolean; onChoose(chosen: ReadonlySet<AutomationOfferId>): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (lines.length === 0) return null
  const say = (key: string, values?: Record<string, string | number>) => t(key, values)
  const ticked = lines.filter((l) => chosen.has(l.id))
  const sum = ticked.reduce<number | null>((all, l) => (all === null || l.month.cost.usd === null ? null : all + l.month.cost.usd), 0)
  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border px-3 pt-1 pb-3 text-label-sm" aria-describedby={`${id}-text`} data-first-week={lines.length}>
      <legend className="px-1 font-medium wrap-anywhere">{t('specs.automations.firstWeek.title')}</legend>
      <p id={`${id}-text`} className="text-foreground/75 wrap-anywhere">{t('specs.automations.firstWeek.text')}</p>
      {lines.map((line) => {
        const month = monthWords(line.month.cost, line.id, say)
        const check = line.plan.firstCheck && firstWords({ offer: 'compare', first: { runs: 0, documents: line.plan.firstCheck.documents, usd: line.plan.firstCheck.estimatedCostUsd } }, say)
        return (
          <div key={line.id} className="flex min-w-0 items-start gap-2.5">
            <input
              id={`${id}-${line.id}`}
              type="checkbox"
              checked={chosen.has(line.id)}
              aria-describedby={`${id}-${line.id}-says`}
              onChange={(event) => onChoose(new Set(event.target.checked ? [...chosen, line.id] : [...chosen].filter((c) => c !== line.id)))}
              className="mt-0.5 size-4 shrink-0 accent-accent-solid pointer-coarse:size-5"
              data-first-week-choose={line.id}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <label htmlFor={`${id}-${line.id}`} className="min-w-0 font-medium wrap-anywhere pointer-coarse:py-1.5">{t(OFFER_KEYS[line.id].name)}</label>
              <span id={`${id}-${line.id}-says`} className="min-w-0 text-foreground/75 wrap-anywhere">
                {t(OFFER_KEYS[line.id].what)} <span data-first-week-cost={line.month.cost.usd ?? 'unknown'}>{month ? t('specs.automations.offers.would.month', { cost: month }) : t('specs.automations.offers.cost.unknown')}{month && '.'}</span>
                {check && ` ${check}`}
              </span>
            </div>
          </div>
        )
      })}
      <p role="status" className="text-foreground wrap-anywhere empty:hidden" data-first-week-sum="">{ticked.length > 1 && sum !== null ? t('specs.automations.firstWeek.together', { cost: about(sum) }) : ''}</p>
    </fieldset>
  )
}

export interface FirstWeekAnswer {
  line: AutomationOfferId
  /** Null: it is on. */
  problem: SpecsProblem | null
}

/** Switches the ticked ones on, one after the other. Nothing is thrown: what did not go is said by `FirstWeekSaid`. */
export async function switchOnFirstWeek(client: SpecsClient, params: { orgId: string; projectId: string }, chosen: ReadonlySet<AutomationOfferId>): Promise<FirstWeekAnswer[]> {
  const answers: FirstWeekAnswer[] = []
  for (const line of AUTOMATION_OFFERS.filter((id) => chosen.has(id))) {
    const problem = await client.call('specs.automations.switchLine', { params: { orgId: params.orgId, projectId: params.projectId, lineId: line }, body: { on: true } }, { idempotencyKey: createIdempotencyKey() }).then(() => null, lineProblem)
    answers.push({ line, problem })
  }
  return answers
}

export function FirstWeekSaid({ answers, orgSlug, projectKey }: { answers: readonly FirstWeekAnswer[]; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (answers.length === 0) return null
  const on = answers.filter((a) => a.problem === null).map((a) => t(OFFER_KEYS[a.line].name))
  const all = <ShellLink href={automationsPath(orgSlug, projectKey)} className={SPECS_LINK}>{t('specs.automations.list.label')}</ShellLink>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-first-week-said={on.length}>
      {on.length > 0 && <Notice tone="info">{t('specs.automations.firstWeek.on', { count: on.length, names: formatList(on.map((name) => `“${name}”`)) })} {all}</Notice>}
      {answers.map((a) => a.problem && (
        <Notice key={a.line}>
          <span data-first-week-failed={a.line}>{t('specs.automations.firstWeek.failed', { name: t(OFFER_KEYS[a.line].name), why: t(a.problem.key, a.problem.values) })}</span> {all}
        </Notice>
      ))}
    </div>
  )
}
