/**
 * **Rules without a test** of the Impact tab (IMP-2, docs/specs/hold-behavior.md): the rules of the report that no test
 * holds, each with the values on both sides of its limits, and **Hold today's behaviour**, which makes the work items that
 * write such tests before the spec changes anything. Under it the rules that are held: by which item, with which tests, and
 * whether those tests have to change with the spec or have to stay as they are.
 *
 * Rules that are known to have no test are chosen at first; one of which nobody knows it is listed and left to the person,
 * and then the heading does not say that there is none.
 * A rule of another project is held there. With **By hand** a rule gets a draft test case that a person carries out.
 */
import { useKeptMost } from '../../shell/kept-place'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { testCaseKey, type HoldImpactBody, type ImpactEntry, type ImpactHeld, type ImpactReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { STATUS_KEYS } from '../items/model'
import { testCasePath, workItemPath } from '../paths'
import { chosenAtFirst, howOf, mayBeHeld, rulesOfHolds, SHOWN, valuesOfRule, type ImpactProblem } from './model'

/** Asks for the items, and answers what was made, or why nothing was. */
export type HoldRules = (rules: HoldImpactBody['rules']) => Promise<{ held: ImpactHeld } | { problem: ImpactProblem }>

const projectOfItem = (key: string) => key.slice(0, key.lastIndexOf('-'))
const RULE = 'flex min-w-0 flex-col gap-1 px-3 py-2.5 text-label-sm'

function RuleName({ entry }: { entry: ImpactEntry }) {
  return (
    <span className="min-w-0 wrap-anywhere">
      {entry.what && <span className="font-mono font-medium">{entry.what} </span>}
      <bdi>{entry.name}</bdi>
    </span>
  )
}

export interface ImpactHoldsProps {
  report: Pick<ImpactReport, 'counts' | 'groups' | 'starts'>
  orgSlug: string
  /** Null for people who may not make work items, and while it is turned off. */
  onHold: HoldRules | null
  /** Test cases are there (`specs.tests`): a rule can be held by hand. */
  byHandOn: boolean
}

export function ImpactHolds({ report, orgSlug, onHold, byHandOn }: ImpactHoldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { open, held } = rulesOfHolds(report)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => chosenAtFirst(report))
  const [byHand, setByHand] = useState<ReadonlySet<string>>(new Set())
  const [limit, setLimit] = useKeptMost('impact-rules', SHOWN)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ImpactProblem | null>(null)
  const [made, setMade] = useState<ImpactHeld['items'] | null>(null)
  const running = useRef(false)
  const answer = useRef<HTMLParagraphElement>(null)
  // the button goes with the last rule: what was made takes the focus
  useEffect(() => {
    if (made) answer.current?.focus()
  }, [made])
  if (open.length === 0 && held.length === 0) return null

  const unknown = open.filter((e) => e.tested === null).length
  const may = onHold ? open.filter(mayBeHeld) : []
  const wanted = may.filter((e) => chosen.has(e.key))
  const change = (of: ReadonlySet<string>, set: (next: ReadonlySet<string>) => void) => (key: string, on: boolean) => {
    const next = new Set(of)
    if (on) next.add(key)
    else next.delete(key)
    set(next)
  }
  const choose = change(chosen, setChosen)
  const chooseByHand = change(byHand, setByHand)

  async function hold() {
    if (!onHold || running.current || wanted.length === 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setMade(null)
    const result = await onHold(wanted.map(({ key }) => ({ key, ...(byHandOn && byHand.has(key) ? { byHand: true } : {}) })))
    running.current = false
    setBusy(false)
    if ('problem' in result) setProblem(result.problem)
    else setMade(result.held.items)
  }
  const itemLink = (key: string) => <ShellLink key={key} href={workItemPath(orgSlug, projectOfItem(key), key)} className="font-mono font-medium underline underline-offset-2">{key}</ShellLink>

  return (
    <div className="flex min-w-0 flex-col gap-5" data-impact-holds="">
      {open.length > 0 && (
        <section aria-labelledby={`${id}-open`} className="flex min-w-0 flex-col gap-2" data-impact-without-test={open.length} aria-busy={busy}>
          <h2 id={`${id}-open`} className="text-label font-semibold">{t(unknown > 0 ? 'specs.impact.hold.titleUnknown' : 'specs.impact.hold.title')} <span className="font-normal text-foreground/70 tabular-nums">({formatNumber(open.length)})</span></h2>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t(unknown === 0 ? 'specs.impact.hold.intro' : unknown < open.length ? 'specs.impact.hold.introSome' : 'specs.impact.hold.introUnknown')}{onHold && ` ${t('specs.impact.hold.how')}`}</p>
          <ul className={SPECS_LIST}>
            {open.slice(0, limit).map((entry) => {
              const values = valuesOfRule(entry, t)
              const canHold = onHold !== null && mayBeHeld(entry)
              const isChosen = chosen.has(entry.key)
              return (
                <li key={entry.key} className={RULE} data-impact-rule={entry.key} data-impact-rule-tested={entry.tested === false ? 'no' : 'unknown'}>
                  {canHold
                    ? (
                        <label className="flex min-w-0 items-start gap-2">
                          <input type="checkbox" className="mt-0.5 shrink-0" checked={isChosen} onChange={(event) => choose(entry.key, event.target.checked)} data-impact-rule-choose="" />
                          <RuleName entry={entry} />
                        </label>
                      )
                    : <p><RuleName entry={entry} /></p>}
                  <div className={`flex min-w-0 flex-col gap-1 ${canHold ? 'ps-5' : ''}`}>
                    <p className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-foreground/70">
                      <span>{howOf(entry, report.starts, t)}</span>
                      {entry.in && <span className="min-w-0 wrap-anywhere">{t('specs.codeUses.in', { name: entry.in })}</span>}
                      {entry.tested === null && <span className="rounded border border-border px-1.5">{t('specs.impact.hold.notKnown')}</span>}
                    </p>
                    {values && <p className="wrap-anywhere" data-impact-rule-values="">{t('specs.impact.hold.values', { values })}</p>}
                    {entry.project && <p className="text-foreground/70 wrap-anywhere">{t('specs.impact.hold.otherProject', { project: entry.project.name })}</p>}
                    {canHold && byHandOn && isChosen && (
                      <label className="flex w-fit items-center gap-2">
                        <input type="checkbox" checked={byHand.has(entry.key)} onChange={(event) => chooseByHand(entry.key, event.target.checked)} aria-label={t('specs.impact.hold.byHandLabel', { rule: entry.what || entry.name })} data-impact-rule-by-hand="" />
                        {t('specs.impact.hold.byHand')}
                      </label>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          {open.length > limit && <SecondaryButton className="self-start" onClick={() => setLimit(limit + SHOWN)} data-impact-rules-more="">{t('specs.impact.showMore', { count: Math.min(SHOWN, open.length - limit), left: formatNumber(open.length - limit) })}</SecondaryButton>}
          {may.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2">
              {byHandOn && wanted.length > 0 && <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.impact.hold.byHandHint')}</p>}
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <PrimaryButton onClick={() => void hold()} disabled={wanted.length === 0} aria-disabled={busy || wanted.length === 0} aria-describedby={`${id}-chosen`} data-impact-hold={wanted.length}>{t(busy ? 'specs.impact.hold.busy' : 'specs.impact.hold.action')}</PrimaryButton>
                <span id={`${id}-chosen`} className="text-label-sm text-foreground/70">{t('specs.impact.hold.chosen', { count: wanted.length, chosen: formatNumber(wanted.length), all: formatNumber(may.length) })}</span>
                {may.length > 1 && <SecondaryButton className="h-7 !px-2 text-label-sm" onClick={() => setChosen(new Set(wanted.length === may.length ? [] : may.map((e) => e.key)))} data-impact-choose-all="">{t(wanted.length === may.length ? 'specs.impact.hold.chooseNone' : 'specs.impact.hold.chooseAll')}</SecondaryButton>}
              </div>
            </div>
          )}
        </section>
      )}
      <SpecsProblemNotice problem={problem} />
      <div role="status" className="empty:hidden">
        {made && (
          <p ref={answer} tabIndex={-1} className="rounded-sm text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent wrap-anywhere" data-impact-held-items={made.map((i) => i.key).join(' ')}>
            {made.map((i, at) => <span key={i.key}>{at > 0 && ' '}{itemLink(i.key)} {t(i.isNew ? 'specs.impact.hold.made' : 'specs.impact.hold.wasThere', { count: i.rules })}</span>)}
          </p>
        )}
      </div>
      {held.length > 0 && (
        <section aria-labelledby={`${id}-held`} className="flex min-w-0 flex-col gap-2" data-impact-held={held.length}>
          <h2 id={`${id}-held`} className="text-label font-semibold">{t('specs.impact.hold.heldTitle')} <span className="font-normal text-foreground/70 tabular-nums">({formatNumber(held.length)})</span></h2>
          <ul className={SPECS_LIST}>
            {held.map((entry) => {
              const { item, status, testCase, tests } = entry.hold
              const changes = entry.how === 'changes'
              // the item is finished, and no test that its pull request brought names this rule
              const missing = status === 'done' && tests.length === 0 && testCase === null
              return (
                <li key={entry.key} className={RULE} data-impact-held-rule={entry.key} data-impact-held-changes={changes ? '' : undefined} data-impact-held-missing={missing ? '' : undefined}>
                  <p><RuleName entry={entry} /></p>
                  <p className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
                    <span>{itemLink(item)} <span className="text-foreground/70">{t(STATUS_KEYS[status])}</span></span>
                    {testCase !== null && <ShellLink href={testCasePath(orgSlug, projectOfItem(item), testCase)} className="font-mono underline underline-offset-2">{testCaseKey(testCase)}</ShellLink>}
                  </p>
                  <p className="text-foreground/70 wrap-anywhere">
                    {missing ? t('specs.impact.hold.testsMissing') : t(changes ? 'specs.impact.hold.testsChange' : 'specs.impact.hold.testsStay', { count: tests.length })}
                    {tests.length > 0 && <> <bdi className="font-mono" data-impact-held-tests="">{tests.join(', ')}</bdi></>}
                  </p>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
