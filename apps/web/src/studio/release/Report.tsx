/** The report of a version's tests in words (STU-8, docs/agents/test-report.md): what the rules say to it, what did not pass, how old it is and who added it. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleHelp, CircleX, ShieldQuestion } from 'lucide-react'
import { STUDIO_RELEASE_LIMITS, STUDIO_RULES_WITHOUT_EXCEPTION, type StudioTestReport, type StudioTestRule } from '@nexgile/platform-client'
import { formatDateTime, formatDay, formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { dollars } from '../runtimes/runtime-words'
import { FIELD, LABEL, Refused, SUMMARY, useStep, WordsField } from './parts'
import { useUnsentText } from '../unsent'
import { Beside, FoundList } from './Beside'
import { ReportGroups } from './ReportGroups'
import { ReportVariants } from './ReportVariants'
import { ReportJudges } from './ReportJudges'
import { nameOr, percentWords, timeWords } from './words'

const OUTCOMES = {
  held: { icon: CircleCheck, word: 'studio.releases.report.outcome.held', look: 'text-[color:var(--success-text)]' },
  broken: { icon: CircleX, word: 'studio.releases.report.outcome.broken', look: 'text-destructive' },
  excused: { icon: ShieldQuestion, word: 'studio.releases.report.outcome.excused', look: '' },
  not_checked: { icon: CircleHelp, word: 'studio.releases.report.outcome.notChecked', look: 'text-secondary' },
} as const
const RULES: Readonly<Record<StudioTestRule, string>> = {
  has_must: 'studio.releases.report.rule.hasMust', must_pass: 'studio.releases.report.rule.mustPass', nothing_forbidden: 'studio.releases.report.rule.nothingForbidden',
  no_critical: 'studio.releases.report.rule.noCritical', enough_runs: 'studio.releases.report.rule.enoughRuns', not_worse: 'studio.releases.report.rule.notWorse', cost: 'studio.releases.report.rule.cost',
  better_than_one_agent: 'studio.releases.report.rule.betterThanOneAgent',
}
const DAY_MS = 86_400_000
/** On the page of its set, found by its number. */
export const rowHrefOf = (orgSlug: string, projectId: string) => ({ setId, caseId }: { setId: string; caseId: string }): string => studioProjectPath(orgSlug, projectId, 'tests', { set: setId, cases: 'ready', search: caseId })
const dayAfter = (days: number): string => new Date(serverNow() + days * DAY_MS).toISOString().slice(0, 10)

/**
 * `fix`: what helps with the cases that did not pass. It stands beside them. `version`: of the package. `wish`: what the judges found stands above on this page already, and somebody has
 * pressed so many times that the release may go out all the same. `rowHref`: where a real run of a test set stands (EVA-6).
 */
export function Report({ orgId, report, version, wish, onAllow, fix, rowHref }: { orgId: string; report: StudioTestReport; version?: string; wish?: number; fix?: ReactNode; rowHref?: ((row: NonNullable<StudioTestReport['notPassed'][number]['row']>) => string) | undefined; onAllow: ((rule: StudioTestRule, words: string, until: string, idempotencyKey: string) => Promise<void>) | null }) {
  const { t } = useTranslation()
  const { rules, counts, models, reserves, comparedWith, exceptions, notPassed, countsDays, ageDays } = report
  const days = [countsDays.report, countsDays.organization].filter((one) => one !== null).sort((a, b) => a - b)[0]
  const broken = rules.filter(({ rule, outcome }) => outcome === 'broken' && !STUDIO_RULES_WITHOUT_EXCEPTION.includes(rule))
  const [wished, setWished] = useState(0)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-test-report={report.result} data-report-reasons={report.reasons.length}>
      {wish === undefined && <Beside orgId={orgId} report={report} version={version ?? t('studio.releases.beside.thisVersion')} onAllow={onAllow && (() => setWished((before) => before + 1))} />}
      <p dir="auto" className="wrap-anywhere">
        {t('studio.releases.report.ran', { count: counts.cases, number: formatNumber(counts.cases), runs: formatNumber(counts.runs), time: formatDateTime(report.testedAt) })}{' '}
        <span data-report-age={ageDays}>{ageDays === 0 ? t('studio.releases.report.today') : t('studio.releases.report.age', { count: ageDays, number: formatNumber(ageDays) })}</span>{' '}
        {days === undefined ? t('studio.releases.report.countsForEver') : t('studio.releases.report.countsDays', { count: days, number: formatNumber(days) })}
      </p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-report-source={report.source}>
        {t(report.source === 'runtime' ? 'studio.releases.report.byRuntime' : 'studio.releases.report.byFile', { name: nameOr(t, report.addedBy), time: formatDateTime(report.addedAt) })}
      </p>
      {models.length > 0 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.releases.report.models', { models: formatList(models.map(({ name, version }) => (version === null || version === name ? name : `${name} (${version})`))) })}</p>}
      <ul role="list" className="flex min-w-0 flex-col gap-2">
        {rules.map(({ rule, outcome, message }) => {
          const { icon: Icon, word, look } = OUTCOMES[outcome]
          return (
            <li key={rule} className="flex min-w-0 gap-2" data-report-rule={rule} data-outcome={outcome}>
              <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
              <div className="min-w-0">
                <p className="font-medium wrap-anywhere">{t(word, { rule: t(RULES[rule]) })}</p>
                <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{message}</p>
              </div>
            </li>
          )
        })}
      </ul>
      {report.oneAgent?.numbers && <TeamAndOne {...report.oneAgent.numbers} />}
      <FoundList orgId={orgId} report={report} />
      <ReportJudges orgId={orgId} report={report} />
      <ReportGroups report={report} />
      {comparedWith && <p dir="auto" className="text-label-sm text-secondary">{t('studio.releases.report.comparedWith', { version: comparedWith.version })}</p>}
      {counts.locked > 0 && <p className="text-label-sm text-secondary" data-report-locked={counts.locked}>{t(counts.withOpen ? 'studio.releases.report.withOpen' : 'studio.releases.report.locked', { count: counts.locked, number: formatNumber(counts.locked) })}</p>}
      {(counts.rows ?? 0) > 0 && <p className="text-label-sm text-secondary" data-report-rows={counts.rows}>{t('studio.releases.report.rows', { count: counts.rows!, number: formatNumber(counts.rows!) })}</p>}
      {reserves.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere">{formatList(reserves.map(({ name, passed }) => t(passed ? 'studio.releases.report.reservePassed' : 'studio.releases.report.reserveFailed', { name })))}</p>}
      {exceptions.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1" data-report-exceptions={exceptions.length}>
          {exceptions.map(({ rule, person, reason, until }, index) => <li key={index} dir="auto" className="min-w-0 wrap-anywhere">{t('studio.releases.report.exception', { rule: t(RULES[rule]), person, until: formatDay(until), reason })}</li>)}
        </ul>
      )}
      {notPassed.length > 0 && (
        <details open={notPassed.length <= 5 || undefined} data-not-passed={notPassed.length}>
          <summary className={SUMMARY}>{t('studio.releases.report.notPassed', { count: notPassed.length, number: formatNumber(notPassed.length) })}</summary>
          <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5">
            {notPassed.map(({ id, title, must, passed, runs, why, row, variants }) => (
              <li key={id} dir="auto" className="min-w-0 wrap-anywhere" data-not-passed-one={id}>
                <span className="font-medium">{title ?? t(counts.withOpen ? 'studio.releases.report.caseOfSet' : 'studio.releases.report.lockedCase', { number: id })}</span> {t('studio.releases.report.passedRuns', { passed: formatNumber(passed), runs: formatNumber(runs) })}{must && ` ${t('studio.releases.report.must')}`}
                {row && rowHref && <> <ShellLink href={rowHref(row)} className={LINK} data-to-run={row.caseId}>{t('studio.releases.report.toRun')}<span className="sr-only">: {title}</span></ShellLink></>}
                {variants ? <ReportVariants name={title ?? id} {...variants} /> : why && <span className="block text-label-sm text-secondary">{why}</span>}
              </li>
            ))}
            {report.more && <li>{t('studio.releases.report.more')}</li>}
          </ul>
        </details>
      )}
      {fix}
      {onAllow && broken.length > 0 && <Exception key={report.id} report={report} rules={broken.map(({ rule }) => rule)} wish={wish ?? wished} onAllow={onAllow} />}
    </div>
  )
}

type Numbers = NonNullable<NonNullable<StudioTestReport['oneAgent']>['numbers']>

/** Several agents cost more than one, so whoever releases them sees what they are better at. */
function TeamAndOne({ cases, runs, team, alone }: Numbers) {
  const { t } = useTranslation()
  const caption = t('studio.releases.report.team.caption', { count: cases, number: formatNumber(cases) })
  const unknown = t('studio.releases.report.team.unknown')
  const rows: [key: keyof Numbers['team'], word: string, say: (of: Numbers['team']) => string][] = [
    ['passedRuns', t('studio.releases.report.team.passedRuns'), (of) => percentWords(of.passedRuns)],
    ['solvedEveryTime', t('studio.releases.report.team.solvedEveryTime', { count: runs, number: formatNumber(runs) }), (of) => percentWords(of.solvedEveryTime)],
    ['costUsd', t('studio.releases.report.team.cost'), (of) => (of.costUsd === null ? unknown : dollars(of.costUsd))],
    ['ms', t('studio.releases.report.team.time'), (of) => (of.ms === null ? unknown : timeWords(t, of.ms))],
  ]
  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-1" data-team-and-one={cases}>
      <table className="w-full text-label-sm tabular-nums">
        <caption className="pb-1 text-start font-medium">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            <td />
            <th scope="col" className="px-2 py-1 text-end font-medium">{t('studio.releases.report.team.team')}</th>
            <th scope="col" className="py-1 ps-2 text-end font-medium">{t('studio.releases.report.team.alone')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, word, say]) => (
            <tr key={key} className="border-b border-border last:border-b-0" data-team-row={key}>
              <th scope="row" className="py-1 pe-3 text-start font-normal">{word}</th>
              <td className="px-2 py-1 text-end">{say(team)}</td>
              <td className="py-1 ps-2 text-end">{say(alone)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-label-sm text-secondary">{t('studio.releases.report.team.about')}</p>
    </div>
  )
}

/** An exception stands in the report for ever, so whoever gives one writes why and until when. */
function Exception({ report, rules, wish, onAllow }: { report: StudioTestReport; rules: readonly StudioTestRule[]; wish: number; onAllow: NonNullable<Parameters<typeof Report>[0]['onAllow']> }) {
  const { t } = useTranslation()
  const id = useId()
  const [rule, setRule] = useState(rules[0]!)
  const [until, setUntil] = useState(() => dayAfter(30))
  const [words, setWords] = useUnsentText(`release.exception.${report.id}`)
  const [isTouched, setTouched] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep()
  const place = useRef<HTMLDetailsElement>(null)
  const isCritical = rules.includes('no_critical')
  // "Release all the same" leads here, to the box in which the reason belongs
  useEffect(() => {
    if (wish === 0 || !place.current) return
    if (isCritical) setRule('no_critical')
    place.current.open = true
    place.current.querySelector('textarea')?.focus()
  }, [wish, isCritical])
  const isMissing = isTouched && words.trim() === ''
  const noDay = isTouched && until === ''
  const submit = () => {
    setTouched(true)
    if (words.trim() === '' || until === '') return
    void run('allow', async () => {
      await once({ rule, words, until }, (idempotencyKey) => onAllow(rule, words, until, idempotencyKey))
      setWords('')
    })
  }
  return (
    <details ref={place} data-allow-exception="">
      <summary className={SUMMARY}>{t('studio.releases.exception.title')}</summary>
      <form noValidate onSubmit={(event) => { event.preventDefault(); submit() }} className="mt-2 flex min-w-0 max-w-2xl flex-col gap-3">
        <p>{t('studio.releases.exception.about')}</p>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-rule`} className={LABEL}>{t('studio.releases.exception.rule')}</label>
          <select id={`${id}-rule`} value={rule} onChange={(event) => setRule(event.target.value as StudioTestRule)} disabled={busy !== null} className={`${FIELD} h-9 w-full`}>
            {rules.map((one) => <option key={one} value={one}>{t(RULES[one])}</option>)}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-until`} className={LABEL}>{t('studio.releases.exception.until')}</label>
          <input id={`${id}-until`} type="date" value={until} min={dayAfter(0)} max={dayAfter(STUDIO_RELEASE_LIMITS.exceptionDays)} onChange={(event) => setUntil(event.target.value)} disabled={busy !== null} aria-required="true" aria-invalid={noDay || undefined} aria-describedby={noDay ? `${id}-no-day` : undefined} className={`${FIELD} h-9 w-fit`} />
          {noDay && <p id={`${id}-no-day`} className="text-label-sm text-destructive" data-day-missing="">{t('studio.releases.exception.untilMissing')}</p>}
        </div>
        <WordsField name="exception" label={t('studio.releases.exception.why')} hint={t('studio.releases.exception.whyHint')} value={words} onChange={setWords} isMissing={isMissing} disabled={busy !== null} />
        <Refused error={error} />
        <SecondaryButton type="submit" disabled={busy !== null} className="w-fit">{t(busy ? 'studio.releases.exception.busy' : 'studio.releases.exception.give')}</SecondaryButton>
      </form>
    </details>
  )
}
