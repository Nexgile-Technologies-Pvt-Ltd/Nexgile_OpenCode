/**
 * `useRuleMarks`: the rules of the open feature document, read from `GET …/documents/:id/rules` when the document opens,
 * a second after something in the project changed (a link, a spec's work items, the text saved), when the window gets the
 * focus back, and at once after a confirmation in the Rules tab. The marks of the changing ones (IMP-3) and of how far
 * each can be relied on (RUL-2), and what was decided about one that looks wrong (RUL-4), go to the editor's `ruleMarksPlugin`, the numbers to the line above the text
 * (`rule-list.ts`).
 *
 * Nothing is shown while they are not read, while the kill switch `specs.rule_states` is off, and once the server refuses them (switched
 * off meanwhile: 403 `feature_disabled`; the feature gone: 404). A failed or slow read keeps the marks shown; an answer older
 * than one that came back first is dropped.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { FeatureRuleList } from '@nexgile/platform-client'
import { shortName } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { refusesCounts } from '../tests/useCriterionTests'
import { onProjectEvent } from '../versions/store'
import { certaintyWordsOf, isOtherRule, markedCounts } from './certainty'
import { markWords } from './model'
import { onRulesChanged, publishRules } from './rule-list'
import { codeWrongMark, codeWrongOf, decisionMark } from './decision-mark'
import { ruleMarksKey, setRuleMarks, type RuleMark } from './rule-marks'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The wait after an event of the project before the rules are read again (several events, one read). */
export const RULES_SETTLE_MS = 1_000

export interface RuleMarksTarget {
  orgId: string
  projectId: string
  documentId: string
}

export type RuleMarksEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed'>

export interface RuleMarksDeps {
  api: Pick<SpecsClient, 'call'>
  t: Translate
  onEvent?: (orgId: string, projectId: string, listener: (event: { verb: string }) => void) => () => void
  settleMs?: number
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/**
 * The marks of one answer, for the rules in the text: the state of each, once anybody said anything of the feature's
 * rules, and what a spec changes. A title is cut: the mark stands in a line.
 */
export function ruleMarksOf(list: Pick<FeatureRuleList, 'items' | 'certainty' | 'withoutCode'>, t: Translate): RuleMark[] {
  const states = markedCounts(list) !== null
  return list.items.flatMap((item) => {
    if (!item.inText) return []
    const rule = { id: item.id, ref: item.ref, text: item.text }
    const marks: RuleMark[] = []
    if (states && item.certainty) {
      const { state } = item.certainty
      const words = certaintyWordsOf(item.certainty, isOtherRule(item), list.withoutCode)
      // where only a source says it, the mark of its sources stands there and says so
      if (!words.unmarked) marks.push({ rule, text: t(words.word), label: t('specs.rules.certainty.markLabel', { text: t(words.sentence) }), certainty: state, symbol: words.symbol })
    }
    if (item.decision) {
      const words = decisionMark(item.decision, item.text)
      const text = t(words.key, words.values)
      marks.push({ rule, text, label: t('specs.rules.decision.mark.label', { text }), decision: item.decision.verdict ?? 'open' })
    }
    const wrong = codeWrongOf(item)
    if (wrong) {
      const words = codeWrongMark(wrong)
      const text = t(words.key, words.values)
      marks.push({ rule, text, label: t('specs.rules.decision.mark.label', { text }), decision: 'code' })
    }
    const words = item.state === 'changing' ? markWords(item.changes.map((c) => ({ ...c, spec: { ...c.spec, title: shortName(c.spec.title, 60) } }))) : null
    if (words) {
      const text = t(words.key, words.values)
      marks.push({ rule, text, label: t('specs.rules.mark.label', { text }) })
    }
    return marks
  })
}

/** Null: there are none, and the marks that stood in the text go. */
function showRules(editor: RuleMarksEditor, documentId: string, list: FeatureRuleList | null, t: Translate): void {
  publishRules(documentId, list)
  if (editor.isDestroyed || !ruleMarksKey.getState(editor.state)) return
  editor.view.dispatch(setRuleMarks(editor.state.tr, list ? ruleMarksOf(list, t) : []))
}

export function startRuleMarks(editor: RuleMarksEditor, target: RuleMarksTarget, deps: RuleMarksDeps): () => void {
  const settleMs = deps.settleMs ?? RULES_SETTLE_MS
  const subscribe = deps.onEvent ?? onProjectEvent
  const win = deps.win === undefined ? (typeof window === 'undefined' ? null : window) : deps.win
  let stopped = false
  let asked = 0
  let shown = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const show = (list: FeatureRuleList | null) => {
    if (!stopped) showRules(editor, target.documentId, list, deps.t)
  }
  const load = async () => {
    timer = null
    if (stopped) return
    const mine = ++asked
    try {
      const list = await deps.api.call('specs.featureRules.list', { params: { orgId: target.orgId, documentId: target.documentId } })
      if (stopped || mine < shown) return
      shown = mine
      show(list)
    } catch (error) {
      if (stopped || mine < shown || !refusesCounts(error)) return
      shown = mine
      show(null)
    }
  }
  const soon = () => {
    if (stopped || timer !== null) return
    timer = setTimeout(() => void load(), settleMs)
  }
  const stopEvents = subscribe(target.orgId, target.projectId, soon)
  const stopChanged = onRulesChanged(target.documentId, () => void load())
  win?.addEventListener('focus', soon)
  void load()
  return () => {
    stopped = true
    publishRules(target.documentId, null)
    if (timer !== null) clearTimeout(timer)
    stopEvents()
    stopChanged()
    win?.removeEventListener('focus', soon)
  }
}

/** The marks of the open document, for a feature; else nothing. */
export function useRuleMarks(editor: Editor | null, target: RuleMarksTarget & { kind: string }, api: Pick<SpecsClient, 'call'> = platform): void {
  // no editor: nothing is shown here, and a guest may not ask what the organisation has switched off
  const isOn = useFlag('specs.rule_states', editor ? target.orgId : null)
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, documentId, kind } = target
  useEffect(() => {
    if (!editor || editor.isDestroyed || kind !== 'feature') return
    const say: Translate = (key, values) => translate.current(key, values)
    if (!isOn) return showRules(editor, documentId, null, say)
    return startRuleMarks(editor, { orgId, projectId, documentId }, { api, t: say })
  }, [api, documentId, editor, isOn, kind, orgId, projectId])
}
