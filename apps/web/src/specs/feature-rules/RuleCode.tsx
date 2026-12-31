/**
 * OLD-3 beside a rule in the Rules tab: what an agent said that did not write the rule and read it beside the lines of code it
 * rests on, when, and at which commit (docs/specs/rule-verdicts.md). It is not a confirmation: the state of the rule
 * (RuleCertainty.tsx) stays what the code and the people say. A rule that nobody read as it is now has no such line.
 */
import { useTranslation } from 'react-i18next'
import { openPointKey, type CodeVerdict, type FeatureRuleView, type RuleCodeCheck } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { openPointPath } from '../paths'
import { holding } from './model'
import type { DecisionPlace } from './RuleDecision'

const WORDS = {
  agrees: { symbol: '✓', key: 'specs.rules.code.agrees' },
  wrong: { symbol: '≠', key: 'specs.rules.code.wrong' },
  not_whole: { symbol: '≠', key: 'specs.rules.code.notWhole' },
  cannot_tell: { symbol: '?', key: 'specs.rules.code.cannotTell' },
} as const satisfies Record<CodeVerdict, { symbol: string; key: string }>
/** The code is another one since: what was said is not about the lines of now. */
const CHANGED = { symbol: '↻', key: 'specs.rules.code.changed' } as const

/** How many rules of the text were read beside their code of now, and how many of them agree; null: none was. */
export function codeCounts(rules: readonly Pick<FeatureRuleView, 'inText' | 'codeCheck' | 'hasCriteria'>[]): { agree: number; checked: number } | null {
  const checked = holding(rules).filter((r) => r.inText && r.codeCheck && !r.codeCheck.codeChanged)
  return checked.length === 0 ? null : { agree: checked.filter((r) => r.codeCheck!.verdict === 'agrees').length, checked: checked.length }
}

export function RuleCodeState({ check, place, date }: { check: RuleCodeCheck; /** Where the project is; null outside a project's pages. */ place: DecisionPlace | null; date(iso: string): string }) {
  const { t } = useTranslation()
  const words = check.codeChanged ? CHANGED : WORDS[check.verdict]
  const said = check.verdict !== 'agrees' && !check.codeChanged
  return (
    <div className="flex min-w-0 flex-col gap-1" data-rule-code={check.codeChanged ? 'changed' : check.verdict}>
      <p className="font-medium">
        <span aria-hidden="true">{words.symbol}</span> {t(words.key)}
      </p>
      {said && check.says && <p className="min-w-0 break-words" dir="auto" data-rule-code-says="">{t('specs.rules.code.says', { text: check.says })}</p>}
      {said && check.why && <p className="min-w-0 break-words" dir="auto" data-rule-code-why="">{check.why}</p>}
      {check.suggested ? (
        <p className="min-w-0 break-words" data-rule-code-suggested="">{t(check.chosen ? 'specs.rules.code.chosenWait' : 'specs.rules.code.suggested')}</p>
      ) : (
        check.chosen && <p className="min-w-0 break-words" data-rule-code-chosen="">{t('specs.rules.code.chosen')}</p>
      )}
      {check.point !== null && (
        <p className="min-w-0 break-words">
          {place ? (
            <ShellLink href={openPointPath(place.orgSlug, place.projectKey, check.point)} className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-rule-code-point={check.point}>{t('specs.rules.code.point', { point: openPointKey(check.point) })}</ShellLink>
          ) : (
            t('specs.rules.code.point', { point: openPointKey(check.point) })
          )}
        </p>
      )}
      <p className="text-foreground/70" data-rule-code-checked="">{check.commit ? t('specs.rules.code.checkedAt', { date: date(check.at), commit: check.commit.slice(0, 7) }) : t('specs.rules.code.checkedOn', { date: date(check.at) })}</p>
    </div>
  )
}
