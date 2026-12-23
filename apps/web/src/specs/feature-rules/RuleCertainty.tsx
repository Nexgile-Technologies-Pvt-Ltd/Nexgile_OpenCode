/**
 * RUL-2 in the Rules tab: how far a rule can be relied on, as a symbol and words: read in the code, concluded (and
 * why), seen on a screen of a program whose source is lost (and what was seen), confirmed by a person (who, when), or without evidence. A confirmation of other words than the rule has now
 * says so and shows them.
 *
 * One button confirms the rule in the words shown, or takes the confirmation back: for people who may edit the document,
 * also while it is approved. `useConfirmRule` sends it; a rule that got other words meanwhile is read again first.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleCertainty, FeatureRuleView } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { CERTAINTY_WORDS, evidenceNotes } from './certainty'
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

/** Who confirmed it and when. */
export const confirmedWords = (c: NonNullable<FeatureRuleCertainty['confirmation']>, date: (iso: string) => string): Words =>
  c.byName ? { key: 'specs.rules.confirm.byOn', values: { name: c.byName, date: date(c.at) } } : { key: 'specs.rules.confirm.on', values: { date: date(c.at) } }

/** The state of one rule. `marked`: somebody said something of the feature's rules; else nothing is said of a rule without evidence. */
export function RuleCertaintyState({ certainty, marked, date }: { certainty: FeatureRuleCertainty; marked: boolean; date(iso: string): string }) {
  const { t } = useTranslation()
  const { state, reason, confirmation } = certainty
  const notes = evidenceNotes(certainty)
  if (!marked && state === 'without_evidence' && !confirmation && notes.length === 0) return null
  const words = CERTAINTY_WORDS[state]
  return (
    <div className="flex min-w-0 flex-col gap-1" data-rule-certainty={state}>
      <p className="font-medium">
        <span aria-hidden="true">{words.symbol}</span> {t(words.sentence)}
      </p>
      {(state === 'concluded' || state === 'observed') && reason && (
        <p className="min-w-0 break-words" dir="auto" data-rule-reason="">
          {t(state === 'observed' ? 'specs.rules.certainty.seen' : 'specs.rules.certainty.why', { reason })}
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
  /** The rule whose press is on its way. */
  busy: string | null
  /** What went wrong, at its rule. */
  problem: { ruleId: string; problem: SpecsProblem } | null
  /** What a screen reader hears after a press. */
  said: Words | null
}

/** Confirms, or takes back: one button, so that the focus stays on it. */
export function ConfirmRuleButton({ rule, state, onPress }: { rule: FeatureRuleView; state: ConfirmState; onPress(rule: FeatureRuleView): void }) {
  const { t } = useTranslation()
  if (!rule.certainty) return null
  const confirmed = rule.certainty.confirmation?.current === true
  const busy = state.busy === rule.id
  const values = { rule: ruleLabel(rule, 60) }
  return (
    <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => state.busy === null && onPress(rule)} aria-disabled={busy || undefined} aria-label={confirmed ? t('specs.rules.confirm.takeBackLabel', values) : t('specs.rules.confirm.actionLabel', values)} data-rule-confirm={confirmed ? 'take-back' : 'confirm'}>
      {confirmed ? t('specs.rules.confirm.takeBack') : t('specs.rules.confirm.action')}
    </SecondaryButton>
  )
}

export function ConfirmProblem({ rule, state }: { rule: FeatureRuleView; state: ConfirmState }) {
  const { t } = useTranslation()
  if (state.problem?.ruleId !== rule.id || state.problem.problem.silent) return null
  return (
    <div data-rule-confirm-problem={state.problem.problem.key}>
      <Notice tone="error">{t(state.problem.problem.key, state.problem.problem.values)}</Notice>
    </div>
  )
}

const IDLE: ConfirmState = { busy: null, problem: null, said: null }

/** The presses of a document's rules. `onChanged` reads the list again: after a success, and when the rule was reworded meanwhile. */
export function useConfirmRule(client: Pick<SpecsClient, 'call'>, ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>, onChanged: () => Promise<void>): { state: ConfirmState; press(rule: FeatureRuleView): Promise<void> } {
  const [state, setState] = useState<ConfirmState>(IDLE)
  const busy = useRef(false)
  const { orgId, documentId } = ctx
  const press = useCallback(
    async (rule: FeatureRuleView) => {
      if (busy.current) return
      busy.current = true
      setState({ busy: rule.id, problem: null, said: null })
      const confirmed = rule.certainty?.confirmation?.current === true
      const params = { orgId, documentId, ruleId: rule.id }
      try {
        if (confirmed) await client.call('specs.featureRules.unconfirm', { params })
        else await client.call('specs.featureRules.confirm', { params, body: { text: rule.text } })
        await onChanged()
        setState({ ...IDLE, said: { key: confirmed ? 'specs.rules.confirm.tookBack' : 'specs.rules.confirm.done', values: { rule: ruleLabel(rule, 60) } } })
      } catch (error) {
        if (codeOf(error) === 'conflict' || codeOf(error) === 'not_found') await onChanged()
        setState({ ...IDLE, problem: { ruleId: rule.id, problem: confirmProblem(error) } })
      } finally {
        busy.current = false
      }
    },
    [client, documentId, onChanged, orgId],
  )
  return { state, press }
}
