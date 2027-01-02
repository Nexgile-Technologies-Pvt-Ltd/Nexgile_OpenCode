/**
 * RUL-2 in the Rules tab: how far a rule can be relied on, as a symbol and words: read in the code, concluded (and
 * why), seen on a screen of a program whose source is lost (and what was seen), confirmed by a person (who, when), or without evidence. A confirmation of other words than the rule has now
 * says so and shows them.
 *
 * One button confirms the rule in the words shown, or takes the confirmation back: for people who may edit the document,
 * also while it is approved. `useConfirmRule` sends it; a rule that got other words meanwhile is read again first.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleCertainty, FeatureRuleView } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { certaintyWordsOf, evidenceNotes, reasonWords } from './certainty'
import { ruleLabel, type Words } from './model'

/** Who may say that a rule is right: who edits the document, also while it is approved (the server's `checkRight`). */
export const mayConfirmRules = (ctx: Pick<SpecDocumentContext, 'allowed' | 'locked' | 'shared'>): boolean =>
  ctx.shared !== true && (ctx.allowed.includes('document.edit') || (ctx.locked === true && ctx.allowed.includes('suggestion.decide')))

/** What a press that failed says. */
export function confirmProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.rules.confirm.off' }
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'reworded') return { key: 'specs.rules.confirm.reworded' }
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'not_in_text') return { key: 'specs.rules.confirm.notInText' }
  return specsProblem(error)
}

/** Who confirmed it and when: somebody here, or somebody without an account whose table a person here took over (EAS-6). */
export const confirmedWords = (c: NonNullable<FeatureRuleCertainty['confirmation']>, date: (iso: string) => string): Words =>
  c.expert !== undefined ? { key: c.byName ? 'specs.verdictFiles.by.broughtBy' : 'specs.verdictFiles.by.brought', values: { name: c.expert, date: date(c.at), ...(c.byName ? { by: c.byName } : {}) } }
  : c.byName ? { key: 'specs.rules.confirm.byOn', values: { name: c.byName, date: date(c.at) } } : { key: 'specs.rules.confirm.on', values: { date: date(c.at) } }

/** The state of one rule. `marked`: somebody said something of the feature's rules; else nothing is said of a rule without evidence. */
export function RuleCertaintyState({ certainty, marked, isOther = false, withoutCode = false, date }: { certainty: FeatureRuleCertainty; marked: boolean; /** The code does something else today. */ isOther?: boolean; /** The project has no code. */ withoutCode?: boolean; date(iso: string): string }) {
  const { t } = useTranslation()
  const { state, confirmation } = certainty
  const why = reasonWords(certainty)
  const notes = evidenceNotes(certainty)
  if (!marked && state === 'without_evidence' && !confirmation && notes.length === 0) return null
  const words = certaintyWordsOf(certainty, isOther, withoutCode)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-rule-certainty={state}>
      <p className="font-medium">
        <span aria-hidden="true">{words.symbol}</span> {t(words.sentence)}
      </p>
      {why && (
        <p className="min-w-0 break-words" dir="auto" data-rule-reason="">
          {t(why.key, why.values)}
        </p>
      )}
      {confirmation?.current && <p className="min-w-0 break-words text-foreground/70" data-rule-confirmed="now">{t(confirmedWords(confirmation, date).key, confirmedWords(confirmation, date).values)}</p>}
      {confirmation && !confirmation.current && (
        <div className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-2" data-rule-confirmed="earlier">
          <p className="font-medium">{t('specs.rules.confirm.earlier')}</p>
          <p className="min-w-0 break-words" dir="auto" data-rule-confirmed-text="">{confirmation.text}</p>
          <p className="min-w-0 break-words text-foreground/70">{t(confirmedWords(confirmation, date).key, confirmedWords(confirmation, date).values)}</p>
        </div>
      )}
      {notes.map((note) => (
        <p key={note.key} className="text-foreground/70" data-rule-evidence-note="">{t(note.key, note.values)}</p>
      ))}
    </div>
  )
}

export interface ConfirmState {
  /** The rules whose press is on its way. */
  busy: readonly string[]
  /** What went wrong, by the rule's id. */
  problems: Readonly<Record<string, SpecsProblem>>
  /** What a screen reader hears after a press. */
  said: Words | null
}

/** Confirms, or takes back: one button, so that the focus stays on it. */
export function ConfirmRuleButton({ rule, state, onPress }: { rule: FeatureRuleView; state: ConfirmState; onPress(rule: FeatureRuleView): void }) {
  const { t } = useTranslation()
  if (!rule.certainty) return null
  const confirmed = rule.certainty.confirmation?.current === true
  const busy = state.busy.includes(rule.id)
  const values = { rule: ruleLabel(rule, 60) }
  return (
    <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => onPress(rule)} aria-disabled={busy || undefined} aria-label={confirmed ? t('specs.rules.confirm.takeBackLabel', values) : t('specs.rules.confirm.actionLabel', values)} data-rule-confirm={confirmed ? 'take-back' : 'confirm'}>
      {confirmed ? t('specs.rules.confirm.takeBack') : t('specs.rules.confirm.action')}
    </SecondaryButton>
  )
}

export function ConfirmProblem({ rule, state }: { rule: FeatureRuleView; state: ConfirmState }) {
  const { t } = useTranslation()
  const problem = state.problems[rule.id]
  if (!problem || problem.silent) return null
  return (
    <div data-rule-confirm-problem={problem.key}>
      <Notice tone="error">{t(problem.key, problem.values)}</Notice>
    </div>
  )
}

const IDLE: ConfirmState = { busy: [], problems: {}, said: null }

/**
 * The presses of a document's rules, each on its own: a person who goes down the list presses the next rule while the
 * last one is still being stored, and none is lost. Only a second press of the same rule waits for its answer.
 */
export function confirmPresses(client: Pick<SpecsClient, 'call'>, ids: { orgId: string; documentId: string }, onChanged: () => Promise<void>, set: (next: (state: ConfirmState) => ConfirmState) => void): (rule: FeatureRuleView) => Promise<void> {
  const onTheWay = new Set<string>()
  const without = (problems: ConfirmState['problems'], ruleId: string) => Object.fromEntries(Object.entries(problems).filter(([id]) => id !== ruleId))
  return async (rule) => {
    if (onTheWay.has(rule.id)) return
    onTheWay.add(rule.id)
    set((s) => ({ busy: [...onTheWay], problems: without(s.problems, rule.id), said: null }))
    const confirmed = rule.certainty?.confirmation?.current === true
    const params = { ...ids, ruleId: rule.id }
    try {
      if (confirmed) await client.call('specs.featureRules.unconfirm', { params })
      else await client.call('specs.featureRules.confirm', { params, body: { text: rule.text } })
      await onChanged()
      onTheWay.delete(rule.id)
      set((s) => ({ ...s, busy: [...onTheWay], said: { key: confirmed ? 'specs.rules.confirm.tookBack' : 'specs.rules.confirm.done', values: { rule: ruleLabel(rule, 60) } } }))
    } catch (error) {
      if (codeOf(error) === 'conflict' || codeOf(error) === 'not_found') await onChanged()
      onTheWay.delete(rule.id)
      set((s) => ({ ...s, busy: [...onTheWay], problems: { ...s.problems, [rule.id]: confirmProblem(error) } }))
    }
  }
}

/** The presses of a document's rules. `onChanged` reads the list again: after a success, and when the rule was reworded meanwhile. */
export function useConfirmRule(client: Pick<SpecsClient, 'call'>, ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>, onChanged: () => Promise<void>): { state: ConfirmState; press(rule: FeatureRuleView): Promise<void> } {
  const [state, setState] = useState<ConfirmState>(IDLE)
  const { orgId, documentId } = ctx
  const press = useMemo(() => confirmPresses(client, { orgId, documentId }, onChanged, setState), [client, documentId, onChanged, orgId])
  return { state, press }
}
