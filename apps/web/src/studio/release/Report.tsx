/** The report of a version's tests in words (STU-8, docs/agents/test-report.md): what the rules say to it, what did not pass, how old it is and who added it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleHelp, CircleX, ShieldQuestion } from 'lucide-react'
import { createIdempotencyKey, STUDIO_RELEASE_LIMITS, STUDIO_RULES_WITHOUT_EXCEPTION, type StudioTestReport, type StudioTestRule } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL, Refused, SUMMARY, useStep, WordsField } from './parts'
import { useUnsent } from './unsent'
import { nameOr } from './words'

const OUTCOMES = {
  held: { icon: CircleCheck, word: 'studio.releases.report.outcome.held', look: 'text-[color:var(--success-text)]' },
  broken: { icon: CircleX, word: 'studio.releases.report.outcome.broken', look: 'text-destructive' },
  excused: { icon: ShieldQuestion, word: 'studio.releases.report.outcome.excused', look: '' },
  not_checked: { icon: CircleHelp, word: 'studio.releases.report.outcome.notChecked', look: 'text-secondary' },
} as const
const RULES: Readonly<Record<StudioTestRule, string>> = {
  has_must: 'studio.releases.report.rule.hasMust', must_pass: 'studio.releases.report.rule.mustPass', nothing_forbidden: 'studio.releases.report.rule.nothingForbidden',
  enough_runs: 'studio.releases.report.rule.enoughRuns', not_worse: 'studio.releases.report.rule.notWorse', cost: 'studio.releases.report.rule.cost',
}
const DAY_MS = 86_400_000
const dayAfter = (days: number): string => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10)

export function Report({ report, onAllow }: { report: StudioTestReport; onAllow: ((rule: StudioTestRule, words: string, until: string, idempotencyKey: string) => Promise<void>) | null }) {
  const { t } = useTranslation()
  const { rules, counts, models, reserves, comparedWith, exceptions, notPassed, countsDays, ageDays } = report
  const days = [countsDays.report, countsDays.organization].filter((one) => one !== null).sort((a, b) => a - b)[0]
  const broken = rules.filter(({ rule, outcome }) => outcome === 'broken' && !STUDIO_RULES_WITHOUT_EXCEPTION.includes(rule))
  return (
    <div className="flex min-w-0 flex-col gap-3" data-test-report={report.result} data-report-reasons={report.reasons.length}>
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
      {comparedWith && <p dir="auto" className="text-label-sm text-secondary">{t('studio.releases.report.comparedWith', { version: comparedWith.version })}</p>}
      {counts.locked > 0 && <p className="text-label-sm text-secondary" data-report-locked={counts.locked}>{t('studio.releases.report.locked', { count: counts.locked, number: formatNumber(counts.locked) })}</p>}
      {reserves.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere">{formatList(reserves.map(({ name, passed }) => t(passed ? 'studio.releases.report.reservePassed' : 'studio.releases.report.reserveFailed', { name })))}</p>}
      {exceptions.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1" data-report-exceptions={exceptions.length}>
          {exceptions.map(({ rule, person, reason, until }, index) => <li key={index} dir="auto" className="min-w-0 wrap-anywhere">{t('studio.releases.report.exception', { rule: t(RULES[rule]), person, until: formatDate(`${until}T12:00:00Z`), reason })}</li>)}
        </ul>
      )}
      {notPassed.length > 0 && (
        <details open={notPassed.length <= 5 || undefined} data-not-passed={notPassed.length}>
          <summary className={SUMMARY}>{t('studio.releases.report.notPassed', { count: notPassed.length, number: formatNumber(notPassed.length) })}</summary>
          <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5">
            {notPassed.map(({ id, title, must, passed, runs, why }) => (
              <li key={id} dir="auto" className="min-w-0 wrap-anywhere" data-not-passed-one={id}>
                <span className="font-medium">{title ?? t('studio.releases.report.lockedCase', { number: id })}</span> {t('studio.releases.report.passedRuns', { passed: formatNumber(passed), runs: formatNumber(runs) })}{must && ` ${t('studio.releases.report.must')}`}
                {why && <span className="block text-label-sm text-secondary">{why}</span>}
              </li>
            ))}
            {report.more && <li>{t('studio.releases.report.more')}</li>}
          </ul>
        </details>
      )}
      {onAllow && broken.length > 0 && <Exception key={report.id} report={report} rules={broken.map(({ rule }) => rule)} onAllow={onAllow} />}
    </div>
  )
}

/** An exception stands in the report for ever, so whoever gives one writes why and until when. */
function Exception({ report, rules, onAllow }: { report: StudioTestReport; rules: readonly StudioTestRule[]; onAllow: NonNullable<Parameters<typeof Report>[0]['onAllow']> }) {
  const { t } = useTranslation()
  const id = useId()
  const [rule, setRule] = useState(rules[0]!)
  const [until, setUntil] = useState(() => dayAfter(30))
  const [words, setWords] = useUnsent(`exception.${report.id}`)
  const [isTouched, setTouched] = useState(false)
  const [key] = useState(createIdempotencyKey)
  const { busy, error, run } = useStep()
  const isMissing = isTouched && words.trim() === ''
  const submit = () => {
    setTouched(true)
    if (words.trim() === '' || until === '') return
    void run('allow', async () => {
      await onAllow(rule, words, until, `${key}-${rule}`)
      setWords('')
    })
  }
  return (
    <details data-allow-exception="">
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
          <input id={`${id}-until`} type="date" value={until} min={dayAfter(0)} max={dayAfter(STUDIO_RELEASE_LIMITS.exceptionDays)} onChange={(event) => setUntil(event.target.value)} disabled={busy !== null} className={`${FIELD} h-9 w-fit`} />
        </div>
        <WordsField name="exception" label={t('studio.releases.exception.why')} hint={t('studio.releases.exception.whyHint')} value={words} onChange={setWords} isMissing={isMissing} disabled={busy !== null} />
        <Refused error={error} />
        <SecondaryButton type="submit" disabled={busy !== null} className="w-fit">{t(busy ? 'studio.releases.exception.busy' : 'studio.releases.exception.give')}</SecondaryButton>
      </form>
    </details>
  )
}
