/**
 * QAL-2 beside a rule in the Rules tab: a check found that the code does something else, and somebody said that the code is wrong. It names
 * the work item that changes the code and the question that was answered (the mark in the text is in decision-mark.ts). The rule keeps
 * its words: they say what is right.
 */
import { useTranslation } from 'react-i18next'
import type { FeatureRuleCodeWrong } from '@nexgile/platform-client'
import { differenceSheet } from '../comments/OpenDifference'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { useNewScreens } from '../hooks/useNewScreens'
import { ItemLink } from '../items/ItemLink'
import { differencePath } from '../paths'
import type { DecisionPlace } from './RuleDecision'

const LINK = 'min-w-0 rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** On the new screens the question opens beside the text (DFT-3). */
function DifferenceOf({ orgSlug, projectKey, number, children }: DecisionPlace & { number: number; children: string }) {
  const look = { href: differencePath(orgSlug, projectKey, number), className: LINK, 'data-rule-difference': number }
  return useNewScreens() ? <SheetLink {...look} sheet={differenceSheet(number)}>{children}</SheetLink> : <ShellLink {...look}>{children}</ShellLink>
}

export function RuleCodeWrong({ wrong: w, place, date }: { wrong: FeatureRuleCodeWrong; place: DecisionPlace | null; date(iso: string): string }) {
  const { t } = useTranslation()
  const question = t('specs.rules.codeWrong.difference', { number: w.difference })
  return (
    <div className="flex min-w-0 flex-col gap-1 border-l-2 border-accent-solid pl-2" data-rule-code-wrong={w.difference}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-medium">
        <span>{t('specs.rules.decision.fixCode')}</span>
        {w.item && (place ? <ItemLink {...place} itemKey={w.item} className={`${LINK} font-mono`} data-rule-item={w.item}>{w.item}</ItemLink> : <span className="font-mono">{w.item}</span>)}
        {place ? <DifferenceOf {...place} number={w.difference}>{question}</DifferenceOf> : <span>{question}</span>}
      </p>
      {w.at && <p className="min-w-0 break-words text-foreground/70">{w.byName ? t('specs.rules.confirm.byOn', { name: w.byName, date: date(w.at) }) : t('specs.rules.confirm.on', { date: date(w.at) })}</p>}
      <p className="min-w-0 break-words text-foreground/70">{t(w.item ? 'specs.rules.decision.stage.bugRight' : 'specs.rules.decision.stage.noBug')}</p>
    </div>
  )
}
