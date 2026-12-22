/**
 * `useRuleMarks`: the changing rules of the open feature document (IMP-3), read from `GET …/documents/:id/rules` when
 * the document opens, a second after something in the project changed (a link, a spec's work items, the text saved),
 * and when the window gets the focus back. They are handed to the editor's `ruleMarksPlugin`.
 *
 * Nothing is shown while they are not read, and none once the server refuses them (the kill switch `specs.rule_states`
 * off: 403 `feature_disabled`; the feature gone: 404). A failed or slow read keeps the marks shown; an answer older
 * than one that came back first is dropped.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { FeatureRuleList } from '@nexgile/platform-client'
import { shortName } from '../../shell/display'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { refusesCounts } from '../tests/useCriterionTests'
import { onProjectEvent } from '../versions/store'
import { markWords } from './model'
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

/** The marks of one answer: the rules in the text that a spec changes. A title is cut: the mark stands in a line. */
export function ruleMarksOf(list: Pick<FeatureRuleList, 'items'>, t: Translate): RuleMark[] {
  return list.items.flatMap((rule) => {
    if (rule.state !== 'changing' || !rule.inText) return []
    const words = markWords(rule.changes.map((c) => ({ ...c, spec: { ...c.spec, title: shortName(c.spec.title, 60) } })))
    if (!words) return []
    const text = t(words.key, words.values)
    return [{ rule: { id: rule.id, ref: rule.ref, text: rule.text }, text, label: t('specs.rules.mark.label', { text }) }]
  })
}

export function startRuleMarks(editor: RuleMarksEditor, target: RuleMarksTarget, deps: RuleMarksDeps): () => void {
  const settleMs = deps.settleMs ?? RULES_SETTLE_MS
  const subscribe = deps.onEvent ?? onProjectEvent
  const win = deps.win === undefined ? (typeof window === 'undefined' ? null : window) : deps.win
  let stopped = false
  let asked = 0
  let shown = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const show = (marks: readonly RuleMark[]) => {
    if (stopped || editor.isDestroyed || !ruleMarksKey.getState(editor.state)) return
    editor.view.dispatch(setRuleMarks(editor.state.tr, marks))
  }
  const load = async () => {
    timer = null
    if (stopped) return
    const mine = ++asked
    try {
      const list = await deps.api.call('specs.featureRules.list', { params: { orgId: target.orgId, documentId: target.documentId } })
      if (stopped || mine < shown) return
      shown = mine
      show(ruleMarksOf(list, deps.t))
    } catch (error) {
      if (stopped || mine < shown || !refusesCounts(error)) return
      shown = mine
      show([])
    }
  }
  const soon = () => {
    if (stopped || timer !== null) return
    timer = setTimeout(() => void load(), settleMs)
  }
  const stopEvents = subscribe(target.orgId, target.projectId, soon)
  win?.addEventListener('focus', soon)
  void load()
  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    stopEvents()
    win?.removeEventListener('focus', soon)
  }
}

/** The marks of the open document, for a feature; else nothing. */
export function useRuleMarks(editor: Editor | null, target: RuleMarksTarget & { kind: string }, api: Pick<SpecsClient, 'call'> = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, documentId, kind } = target
  useEffect(() => {
    if (!editor || editor.isDestroyed || kind !== 'feature') return
    return startRuleMarks(editor, { orgId, projectId, documentId }, { api, t: (key, values) => translate.current(key, values) })
  }, [api, documentId, editor, kind, orgId, projectId])
}
