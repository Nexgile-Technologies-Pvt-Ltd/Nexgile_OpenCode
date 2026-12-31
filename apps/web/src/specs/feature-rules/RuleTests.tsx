/**
 * RUL-8 beside a rule in the Rules tab: its test cases, the limits that no case is on yet, and what the runs on the old
 * system showed. "Seen in the running system" is not a confirmation: the state of the rule (RuleCertainty.tsx) stays what
 * the code and the people say. A result that differs has an open point, where a person says whether the rule or the test
 * is wrong.
 */
import { useTranslation } from 'react-i18next'
import { openPointKey, type FeatureRuleTests, type FeatureRuleView, type TestLimitSide } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { openPointPath, testRunPath, testsPath } from '../paths'
import { holding } from './model'
import type { DecisionPlace } from './RuleDecision'

const LINK = 'min-w-0 rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

const MISSING_KEYS: Readonly<Record<TestLimitSide, string>> = {
  below: 'specs.rules.tests.below',
  at: 'specs.rules.tests.at',
  above: 'specs.rules.tests.above',
}

/** How many rules of the text have a test case, and how many were seen; null while no rule has a case. */
export function testedCounts(rules: readonly Pick<FeatureRuleView, 'inText' | 'tests' | 'hasCriteria'>[]): { tested: number; seen: number; rules: number } | null {
  const inText = holding(rules).filter((r) => r.inText && r.tests)
  const tested = inText.filter((r) => r.tests!.cases > 0).length
  return tested === 0 ? null : { tested, seen: inText.filter((r) => r.tests!.seen?.state === 'seen').length, rules: inText.length }
}

export interface RuleTestsStateProps {
  ruleId: string
  tests: FeatureRuleTests
  /** Some rule of the feature has a test case; else nothing is said of a rule without one. */
  marked: boolean
  /** Where the project is, for the ways to the cases, the run and the point; null outside a project's pages. */
  place: DecisionPlace | null
  date(iso: string): string
}

export function RuleTestsState({ ruleId, tests, marked, place, date }: RuleTestsStateProps) {
  const { t } = useTranslation()
  if (tests.cases === 0) return marked ? <p className="text-foreground/70" data-rule-tests={0}>{t('specs.rules.tests.none')}</p> : null
  const { seen } = tests
  const counted = tests.active === tests.cases ? t('specs.rules.tests.cases', { count: tests.cases }) : t('specs.rules.tests.casesOf', { count: tests.cases, active: tests.active })
  return (
    <div className="flex min-w-0 flex-col gap-1" data-rule-tests={tests.cases} data-rule-seen={seen?.state}>
      {seen && (
        <p className="min-w-0 break-words font-medium">
          <span aria-hidden="true">{seen.state === 'seen' ? '✓' : '≠'}</span> {t(seen.state === 'seen' ? 'specs.rules.tests.seen' : 'specs.rules.tests.differs', { date: date(seen.at) })}
          {seen.execution && place && (
            <>
              {' '}
              <ShellLink href={testRunPath(place.orgSlug, place.projectKey, seen.execution.runId, `?execution=${encodeURIComponent(seen.execution.id)}`)} className={LINK} data-rule-seen-in={seen.execution.caseKey}>
                {t('specs.rules.tests.result', { key: seen.execution.caseKey })}
              </ShellLink>
            </>
          )}
          {seen.point !== null && (
            <>
              {' '}
              {place ? <ShellLink href={openPointPath(place.orgSlug, place.projectKey, seen.point)} className={`${LINK} whitespace-nowrap font-mono`} data-rule-seen-point={seen.point}>{openPointKey(seen.point)}</ShellLink> : <span className="font-mono">{openPointKey(seen.point)}</span>}
            </>
          )}
        </p>
      )}
      <p className="min-w-0 break-words text-foreground/70">
        {place ? <ShellLink href={testsPath(place.orgSlug, place.projectKey, `?rule=${encodeURIComponent(ruleId)}`)} className={`${LINK} inline-block min-h-6`} data-rule-cases="">{counted}</ShellLink> : counted}
      </p>
      {tests.limits.map((l) => (
        <p key={l.limit} className="min-w-0 break-words text-foreground/70" data-rule-limit-missing={l.sides.join(' ')}>
          {t('specs.rules.tests.missing', { limit: l.limit, sides: l.sides.map((s) => t(MISSING_KEYS[s])).join(', ') })}
        </p>
      ))}
    </div>
  )
}
