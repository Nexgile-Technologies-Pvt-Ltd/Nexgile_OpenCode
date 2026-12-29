/**
 * Pieces the Tests pages share (TST-1.2): the sub-tabs (**Test cases**, TST-3.3's **Test runs**, TST-5.2's **Bugs**), a case's status
 * badge, its labels, the steps editor of the create dialog and the case page, and a case's problem notice; a run's
 * status, a result and a run's counts (TST-3.3).
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_LIMITS, type TestCaseOrigin, type TestCaseStatus, type TestResult, type TestResultCounts, type TestRunStatus, type WorkItemLabel } from '@nexgile/platform-client'
import { Bug, CirclePlay, FlaskConical, ListChecks, Scale, TableProperties } from 'lucide-react'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { OrConnectAi } from '../agent/missing-ai'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { useAnsweredAgain } from '../hooks/use-comes-back'
import { useNewScreens } from '../hooks/useNewScreens'
import { pasteMarkdown } from '../markdown-paste'
import { aiTestSetsPath, testBugsPath, testDataPath, testLinksPath, testRunsPath, testsPath } from '../paths'
import type { TestsProblem } from './errors'
import { faultOf, moveStep, newStep, removeStep, STATUS_KEYS, type CaseFault, type StepDraft } from './model'
import { completion, countedResults, RESULT_KEYS, RUN_STATUS_KEYS } from './runs-model'

export const FIELD = 'h-8 w-full rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'
export const AREA = 'min-h-20 w-full rounded-md border border-border bg-background p-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'
export const LABEL = 'text-label-sm font-medium'

/** The Tests tab's sub-tabs (TST-5.2 adds **Bugs**, DBR-7 **Rules** and DSI-7 **AI test sets** while their switches are on, OLD-8 **Test data** on the new screens). */
export function TestsNav({ orgSlug, projectKey, current }: { orgSlug: string; projectKey: string; current: 'cases' | 'runs' | 'bugs' | 'rules' | 'ai' | 'data' | null }) {
  const { t } = useTranslation()
  const orgId = useOptionalCurrentOrg()?.orgId ?? null
  const rules = useFlag('specs.test_case_rules', orgId)
  const ai = useFlag('specs.ai_features', orgId)
  const isNew = useNewScreens()
  const data = useFlag('specs.test_data', orgId)
  const links = [
    { id: 'cases' as const, label: t('specs.tests.nav.cases'), href: testsPath(orgSlug, projectKey), icon: ListChecks },
    { id: 'runs' as const, label: t('specs.tests.nav.runs'), href: testRunsPath(orgSlug, projectKey), icon: CirclePlay },
    { id: 'bugs' as const, label: t('specs.tests.nav.bugs'), href: testBugsPath(orgSlug, projectKey), icon: Bug },
    ...(rules ? [{ id: 'rules' as const, label: t('specs.tests.nav.rules'), href: testLinksPath(orgSlug, projectKey), icon: Scale }] : []),
    // what is there can still be read while the switch is off, from a link to it
    ...(ai || current === 'ai' ? [{ id: 'ai' as const, label: t('specs.tests.nav.ai'), href: aiTestSetsPath(orgSlug, projectKey), icon: FlaskConical }] : []),
    ...(isNew && (data || current === 'data') ? [{ id: 'data' as const, label: t('specs.tests.nav.data'), href: testDataPath(orgSlug, projectKey), icon: TableProperties }] : []),
  ]
  return <SpecsSubNav name="tests" label={t('specs.tests.nav.label')} current={current} links={links} />
}

export function CaseStatusBadge({ status }: { status: TestCaseStatus }) {
  const { t } = useTranslation()
  const tone = status === 'active' ? 'border-accent/50 bg-accent/10' : status === 'deprecated' ? 'border-border text-foreground/70 line-through decoration-foreground/40' : 'border-border bg-foreground/[0.04]'
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${tone}`} data-case-status={status}>{t(STATUS_KEYS[status])}</span>
}

export function RunStatusBadge({ status }: { status: TestRunStatus }) {
  const { t } = useTranslation()
  const tone = status === 'in_progress' ? 'border-accent/50 bg-accent/10' : status === 'completed' ? 'border-border bg-foreground/[0.06]' : 'border-dashed border-border'
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${tone}`} data-run-status={status}>{t(RUN_STATUS_KEYS[status])}</span>
}

/** A result in words, with a mark that does not rely on colour alone (✓, ✕, ■, ↷, ⊘, ○). */
const RESULT_MARKS: Readonly<Record<TestResult, string>> = { pass: '✓', fail: '✕', blocked: '■', skipped: '↷', invalid: '⊘', untested: '○' }
const RESULT_TONES: Readonly<Record<TestResult, string>> = {
  pass: 'border-success/50 bg-success/10',
  fail: 'border-destructive/50 bg-destructive/10',
  blocked: 'border-info/50 bg-info/10',
  skipped: 'border-border bg-foreground/[0.04]',
  invalid: 'border-border bg-foreground/[0.04]',
  untested: 'border-dashed border-border',
}

export function ResultBadge({ result }: { result: TestResult }) {
  const { t } = useTranslation()
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-label-sm ${RESULT_TONES[result]}`} data-result={result}>
      <span aria-hidden="true">{RESULT_MARKS[result]}</span>
      {t(RESULT_KEYS[result])}
    </span>
  )
}

/** The key that a case has in the tool it was imported from (DBR-7), with the tool's name; a link when it is known where it opens there. */
export function OriginKey({ origin }: { origin: Pick<TestCaseOrigin, 'tool' | 'key' | 'url'> }) {
  const { t } = useTranslation()
  const name = <bdi className="font-mono">{origin.key}</bdi>
  return (
    <>
      <bdi>{origin.tool}</bdi>{' '}
      {origin.url ? (
        <a href={origin.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2" aria-label={t('specs.tests.origin.openLabel', { key: origin.key, tool: origin.tool })} data-origin-link="">{name}</a>
      ) : name}
    </>
  )
}

/** "Agent": a result the test agent recorded (Run with agent, TST-4), next to its result badge. */
export function AgentMark() {
  const { t } = useTranslation()
  return (
    <span className="inline-flex w-fit shrink-0 items-center rounded border border-accent/50 bg-accent/[0.06] px-1.5 text-label-sm text-foreground" title={t('specs.tests.agent.markTitle')} data-agent-mark="">
      <span aria-hidden="true">{t('specs.tests.agent.mark')}</span>
      <span className="sr-only">{t('specs.tests.agent.markTitle')}</span>
    </span>
  )
}

/** A run's progress (tested of all, with a bar) and its results with a count each. */
export function RunCounts({ counts, compact = false }: { counts: TestResultCounts; compact?: boolean }) {
  const { t } = useTranslation()
  const done = completion(counts)
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${compact ? '' : 'max-w-md'}`} data-run-counts={`${done.tested}/${done.total}`}>
      <p className="text-label-sm" data-run-completion={done.percent}>{t('specs.tests.run.completion', { tested: done.tested, total: done.total, percent: done.percent })}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08]" aria-hidden="true">
        <div className="h-full bg-accent-solid" style={{ width: `${done.percent}%` }} />
      </div>
      {counts.total > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-label-sm text-foreground/70" aria-label={t('specs.tests.run.countsLabel')}>
          {countedResults(counts).map(({ result, count }) => (
            <li key={result} data-run-count={result}>{t('specs.tests.run.count', { result: t(RESULT_KEYS[result]), count })}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A case's labels as plain-text chips (a name is never markup). */
export function LabelChips({ labels, children }: { labels: readonly Pick<WorkItemLabel, 'id' | 'name'>[]; children?: (label: Pick<WorkItemLabel, 'id' | 'name'>) => ReactNode }) {
  if (labels.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1" data-case-labels="">
      {labels.map((l) => (
        <li key={l.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-case-label={l.name}>
          <span className="min-w-0 truncate" dir="auto">{l.name}</span>
          {children?.(l)}
        </li>
      ))}
    </ul>
  )
}

/** A field's sentence under it, linked to the field with `aria-describedby`. */
export function FieldFault({ id, fault }: { id: string; fault: CaseFault | undefined }) {
  const { t } = useTranslation()
  if (!fault) return null
  return <p id={id} className="text-label-sm text-destructive" data-case-fault={fault.field}>{t(fault.key, fault.values)}</p>
}

/**
 * The steps editor: each step's action and expected result (both required, at most 4,000 characters), Move up, Move
 * down and Remove, and **Add step** (at most 50). Each button names its step for a screen reader.
 */
export function StepsEditor({ steps, faults, busy, onChange }: { steps: readonly StepDraft[]; faults: readonly CaseFault[]; busy: boolean; onChange(next: StepDraft[]): void }) {
  const { t } = useTranslation()
  const uid = useId()
  const set = (index: number, part: 'action' | 'expected', value: string) => onChange(steps.map((s, i) => (i === index ? { ...s, [part]: value } : s)))
  const listFault = faultOf(faults, 'steps')
  return (
    <fieldset className="flex flex-col gap-3" data-steps-editor="" aria-describedby={listFault ? `${uid}-steps-fault` : undefined}>
      <legend className={`${LABEL} mb-1`}>{t('specs.tests.field.steps')}</legend>
      {steps.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.tests.steps.none')}</p>}
      <ol className="flex flex-col gap-3">
        {steps.map((step, index) => {
          const n = index + 1
          const actionFault = faultOf(faults, `steps.${index}.action`)
          const expectedFault = faultOf(faults, `steps.${index}.expected`)
          return (
            <li key={step.key} className="flex flex-col gap-2 rounded-md border border-border p-3" data-step={n}>
              <p className="text-label-sm font-medium" id={`${uid}-${step.key}-name`}>{t('specs.tests.steps.number', { n })}</p>
              <div className="grid gap-2 md:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${uid}-${step.key}-action`} className="text-label-sm text-foreground/70">{t('specs.tests.steps.action')}</label>
                  <textarea
                    id={`${uid}-${step.key}-action`}
                    className={`${AREA} ${actionFault ? 'border-destructive' : ''}`}
                    value={step.action}
                    disabled={busy}
                    maxLength={TEST_LIMITS.stepChars * 2}
                    aria-invalid={actionFault ? true : undefined}
                    aria-describedby={actionFault ? `${uid}-${step.key}-action-fault` : undefined}
                    onChange={(event) => set(index, 'action', event.target.value)}
                    onPaste={pasteMarkdown}
                    data-step-action=""
                  />
                  <FieldFault id={`${uid}-${step.key}-action-fault`} fault={actionFault} />
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${uid}-${step.key}-expected`} className="text-label-sm text-foreground/70">{t('specs.tests.steps.expected')}</label>
                  <textarea
                    id={`${uid}-${step.key}-expected`}
                    className={`${AREA} ${expectedFault ? 'border-destructive' : ''}`}
                    value={step.expected}
                    disabled={busy}
                    maxLength={TEST_LIMITS.stepChars * 2}
                    aria-invalid={expectedFault ? true : undefined}
                    aria-describedby={expectedFault ? `${uid}-${step.key}-expected-fault` : undefined}
                    onChange={(event) => set(index, 'expected', event.target.value)}
                    onPaste={pasteMarkdown}
                    data-step-expected=""
                  />
                  <FieldFault id={`${uid}-${step.key}-expected-fault`} fault={expectedFault} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy || index === 0} onClick={() => onChange(moveStep(steps, index, -1))} aria-label={t('specs.tests.steps.upOne', { n })} data-step-up="">
                  {t('specs.tests.steps.up')}
                </SecondaryButton>
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy || index === steps.length - 1} onClick={() => onChange(moveStep(steps, index, 1))} aria-label={t('specs.tests.steps.downOne', { n })} data-step-down="">
                  {t('specs.tests.steps.down')}
                </SecondaryButton>
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => onChange(removeStep(steps, index))} aria-label={t('specs.tests.steps.removeOne', { n })} data-step-remove="">
                  {t('specs.tests.steps.remove')}
                </SecondaryButton>
              </div>
            </li>
          )
        })}
      </ol>
      <FieldFault id={`${uid}-steps-fault`} fault={listFault} />
      <div>
        <SecondaryButton className="h-8 px-2 text-label-sm" disabled={busy || steps.length >= TEST_LIMITS.stepsPerCase} onClick={() => onChange([...steps, newStep()])} data-step-add="">
          {t('specs.tests.steps.add')}
        </SecondaryButton>
      </div>
    </fieldset>
  )
}

/**
 * A failed call's sentence, with Retry when a retry may work. `stays`: nothing else is on the page because its read
 * failed, so the sentence stands there and does not go away as a toast does.
 */
export function TestsProblemNotice({ problem, onRetry, retrying = false, stays = false }: { problem: TestsProblem | null; onRetry?: () => void; retrying?: boolean; stays?: boolean }) {
  const { t } = useTranslation()
  useAnsweredAgain(problem, onRetry)
  if (!problem || problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-tests-problem={problem.key}>
      <OrConnectAi problem={problem}>{stays || (onRetry && problem.retryable) ? <Notice>{t(problem.key, problem.values)}</Notice> : <RequestError problem={problem} />}</OrConnectAi>
      {onRetry && (problem.retryable ?? false) && (
        <SecondaryButton onClick={onRetry} disabled={retrying} aria-disabled={retrying}>
          {retrying ? t('specs.project.retrying') : t('specs.project.retry')}
        </SecondaryButton>
      )}
    </div>
  )
}
