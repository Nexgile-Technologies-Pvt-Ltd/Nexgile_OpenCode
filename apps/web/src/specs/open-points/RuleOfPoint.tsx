/**
 * RUL-4: a rule of a feature that looks wrong, on the page of its open point: what the product does today (the rule with
 * its lines of code), and after the decision that the code is wrong, what the fix waits for: its bug, the changed code,
 * the rule's new words. Everything here is the server's answer; the document says what the product does today until a
 * person accepts the new words there.
 */
import { useKeptOpen } from '../../shell/kept-place'
import { SPECS_LINK_WRAP as LINK } from '../components/specs-styles'
import { useTranslation } from 'react-i18next'
import { isOtherToday, type CodeToday, type OpenPoint, type OpenPointBug, type OpenPointRule, type RuleFixStage } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { SecondaryButton } from '../../pages/page-parts'
import { documentPath } from '../agent/chat/answer-changes'
import { CodeTodayNote } from '../components/CodeTodayNote'
import { ShellLink } from '../components/parts'
import { testBugPath, workItemPath } from '../paths'
import { CodeLines } from '../sources/CodeLines'
import { BugStatusBadge } from '../tests/bug-parts'
import type { Place } from './parts'

/** Pieces of code at first; the others are one press away. */
export const CODE_SHOWN = 3

/** The rule in the list and in the dialogs: its id and its words. */
export function RuleWords({ rule, short = false }: { rule: { ref: string | null; text: string }; short?: boolean }) {
  return (
    <p className={`min-w-0 wrap-anywhere ${short ? 'line-clamp-3 text-label-sm' : 'text-label'}`} dir="auto" data-point-rule-text="">
      {rule.ref && <span className="font-medium">{rule.ref} </span>}
      {rule.text}
    </p>
  )
}

/** Whether the rule was given other words since all its lines of code were named: nothing shows that the product does what it says now. */
export const isAheadOfCode = (rule: Pick<OpenPointRule, 'evidence'> | null): boolean => rule !== null && rule.evidence.length > 0 && rule.evidence.every((c) => c.earlier === true)

/** QAL-2: whether it is known that the code does something else today, or nobody can say that it does not. */
export const isOtherThanCode = (rule: Pick<OpenPointRule, 'codeToday'> | null): boolean => rule?.codeToday?.some(isOtherToday) ?? false

/** The heading over the rule: what the product does today, unless its words are ahead of the code, the code is another one, or a test says that it may not be so. */
export const ruleHeading = (rule: Pick<OpenPointRule, 'evidence' | 'codeToday'> | null): string => (isAheadOfCode(rule) || isOtherThanCode(rule) ? 'specs.openPoints.rule.says' : 'specs.openPoints.rule.today')

/** What speaks against the rule beside its point; what was decided at the point itself stands there already. */
export const todayBeside = (point: Pick<OpenPoint, 'rule' | 'number'>): CodeToday[] => (point.rule?.codeToday ?? []).flatMap((c) => (c.openPoint !== point.number ? [c] : c.differences.length > 0 ? [{ ...c, openPoint: null }] : []))

/** A rule that was to stay, whose words or code are others since: somebody looks again. After a fix that is what was asked for. */
const changedSince = (point: Pick<OpenPoint, 'rule' | 'state' | 'verdict'>): boolean => point.state === 'decided' && point.verdict === 'keep' && point.rule?.changed === true

export function RuleOfPoint({ point, at }: { point: Pick<OpenPoint, 'rule' | 'number' | 'state' | 'verdict' | 'hidesCode'>; at: Place }) {
  const { t } = useTranslation()
  const [all, setAll] = useKeptOpen('point-rule-code')
  const { rule } = point
  if (!rule) return null
  const feature = rule.document
  const href = feature ? documentPath({ documentId: feature.id, kind: feature.kind as never, name: feature.name, specSlug: feature.specSlug }, at) : null
  const other = rule.now !== null && rule.now !== rule.text
  const shown = all ? rule.evidence : rule.evidence.slice(0, CODE_SHOWN)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-point-rule={rule.id ?? ''} data-point-rule-gone={rule.now === null || undefined}>
      <RuleWords rule={rule} />
      {feature && (
        <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70">
          {t('specs.openPoints.rule.in')} {href ? <ShellLink href={href} className={`${LINK} text-foreground`} data-point-rule-feature=""><span dir="auto">{feature.title}</span></ShellLink> : <span dir="auto">{feature.title}</span>}
        </p>
      )}
      {rule.now === null && <p className="text-label-sm font-medium">{t('specs.openPoints.rule.gone')}</p>}
      {other && (
        <div className="flex min-w-0 flex-col gap-0.5 border-l-2 border-accent pl-2 text-label-sm" data-point-rule-now="">
          <span className="font-medium">{t('specs.openPoints.rule.now')}</span>
          <span className="min-w-0 wrap-anywhere" dir="auto">{rule.now}</span>
        </div>
      )}
      <CodeTodayNote today={todayBeside(point)} at={at} />
      {rule.evidence.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-point-code-hidden={point.hidesCode}>{t(point.hidesCode ? 'specs.openPoints.codeForMembers' : 'specs.openPoints.rule.noCode')}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-3 text-label-sm" aria-label={t('specs.openPoints.rule.code')} data-point-rule-code={rule.evidence.length}>
          {shown.map((code, i) => (
            <li key={`${code.path}:${code.lineFrom}:${i}`} className="flex min-w-0 flex-col gap-1">
              <span className="min-w-0 font-mono wrap-anywhere">{code.path}</span>
              <CodeLines code={code} onStillRight={null} busy={false} isMarkable={false} />
            </li>
          ))}
        </ul>
      )}
      {rule.evidence.length > shown.length && <SecondaryButton className="w-fit" onClick={() => setAll(true)} data-point-rule-code-all="">{t('specs.openPoints.rule.moreCode', { count: rule.evidence.length - shown.length })}</SecondaryButton>}
      {changedSince(point) && <p className="text-label-sm font-medium" data-point-rule-changed="">{t('specs.openPoints.rule.changed')}</p>}
    </div>
  )
}

export function BugLink({ bug, at }: { bug: Pick<OpenPointBug, 'key' | 'number'>; at: Pick<Place, 'orgSlug' | 'projectKey'> }) {
  return <ShellLink href={testBugPath(at.orgSlug, at.projectKey, bug.number)} className={`${LINK} font-mono`} data-point-bug={bug.key}>{bug.key}</ShellLink>
}

/** What each stage says, under the bug. */
const STAGE_KEYS: Readonly<Record<RuleFixStage, string>> = {
  no_bug: 'specs.openPoints.fix.noBug',
  bug: 'specs.openPoints.fix.bug',
  declined: 'specs.openPoints.fix.declined',
  code: 'specs.openPoints.fix.code',
  wording: 'specs.openPoints.fix.wording',
  suggested: 'specs.openPoints.fix.suggested',
  done: 'specs.openPoints.fix.done',
}

/** IMP-7: an oddity has no words in a document that would change with the code, so its bug says the whole of it. */
const ODDITY_STAGE_KEYS: Partial<Record<RuleFixStage, string>> = { bug: 'specs.oddities.fixing.bug', declined: 'specs.oddities.fixing.declined', done: 'specs.oddities.fixing.done' }

/** Of a rule that says what is right already: it needs no new words, the code is to follow. */
const RIGHT_STAGE_KEYS: Partial<Record<RuleFixStage, string>> = { bug: 'specs.openPoints.fix.bugRight', code: 'specs.openPoints.fix.codeRight', done: 'specs.openPoints.fix.doneRight' }

const saysRight = ({ rule, decision }: Pick<OpenPoint, 'rule' | 'decision'>): boolean => rule?.now != null && decision?.decision != null && ruleKey(ruleWords(rule.now)) === ruleKey(ruleWords(decision.decision))

export interface FixStateProps {
  point: OpenPoint
  at: Place
  busy: boolean
  /** Files the bug; null for who may not, and while bugs are turned off. */
  onFileBug: (() => void) | null
  /** Makes a work item of the bug; null for who may not. */
  onPromote: (() => void) | null
  /** Suggests the rule's new words in its feature; null for who may not. */
  onWording: (() => void) | null
}

/** After **The code is wrong**: the bug, and what comes next. */
export function FixState({ point, at, busy, onFileBug, onPromote, onWording }: FixStateProps) {
  const { t } = useTranslation()
  if (!point.fix) return null
  const { stage, bug } = point.fix
  const feature = point.rule?.document
  const href = feature ? documentPath({ documentId: feature.id, kind: feature.kind as never, name: feature.name, specSlug: feature.specSlug }, at) : null
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm" data-point-fix={stage}>
      {bug && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <BugLink bug={bug} at={at} />
          <BugStatusBadge status={bug.status} />
          <span className="min-w-0 wrap-anywhere" dir="auto">{bug.title}</span>
        </p>
      )}
      {bug && bug.workItems.length > 0 && (
        <p className="flex min-w-0 flex-wrap gap-x-2" data-point-bug-items={bug.workItems.length}>
          <span className="text-foreground/70">{t('specs.openPoints.fix.plannedIn')}</span>
          {bug.workItems.map((item) => <ShellLink key={item.id} href={workItemPath(at.orgSlug, at.projectKey, item.key)} className={`${LINK} font-mono`}>{item.key}</ShellLink>)}
        </p>
      )}
      <p className="min-w-0 wrap-anywhere" data-point-fix-says="">
        {t((point.kind === 'oddity' ? ODDITY_STAGE_KEYS[stage] : saysRight(point) ? RIGHT_STAGE_KEYS[stage] : undefined) ?? STAGE_KEYS[stage])}
        {stage === 'suggested' && href && <> <ShellLink href={href} className={LINK} data-point-fix-document="">{t('specs.openPoints.fix.openDocument')}</ShellLink></>}
      </p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {stage === 'no_bug' && onFileBug && <SecondaryButton onClick={onFileBug} disabled={busy} data-point-action="file-bug">{t('specs.openPoints.fix.fileBug')}</SecondaryButton>}
        {stage === 'bug' && bug?.status === 'unresolved' && bug.workItems.length === 0 && onPromote && <SecondaryButton onClick={onPromote} disabled={busy} data-point-action="promote">{t('specs.openPoints.fix.promote')}</SecondaryButton>}
        {stage === 'wording' && onWording && <SecondaryButton onClick={onWording} disabled={busy} data-point-action="wording">{t('specs.openPoints.fix.suggest')}</SecondaryButton>}
      </div>
    </div>
  )
}
