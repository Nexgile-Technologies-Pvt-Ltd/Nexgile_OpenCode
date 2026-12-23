/**
 * `useDocumentGoals`: the goals of the project for the open document (SCP-14), and after each requirement that serves one
 * a mark with its IDs: "GOAL-3", and a sign when the goal changed or went and nobody decided about the requirement yet. A
 * press opens the dialog with the requirement's goals and their words.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Plugin } from '@tiptap/pm/state'
import { PluginKey } from '@tiptap/pm/state'
import type { GoalLink, PlatformClient } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { reportEditorProblem } from '../editor/report'
import { followMarks } from '../sources/follow-marks'
import { placeName } from '../sources/model'
import { countMarksPlugin, type MarkLook, type PlacedAnchor } from '../sources/source-marks'
import { placedMarks, type SourcesEditor } from '../sources/useRequirementSources'
import { documentGoalsFor, goalGroups, useDocumentGoalsSnapshot, type DocumentGoalsStore, type DocumentGoal } from './document-goals'
import { GOALS_FLAG } from './model'
import { openRequirementGoals } from './open-state'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** A target; after the importance of the same requirement. */
export const GOALS_LOOK: MarkLook = { key: new PluginKey('specGoalMarks'), className: 'spec-goal-mark', attribute: 'data-goal-mark', icon: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M8 7.9v.2', side: 5 }
export const goalMarksPlugin = (): Plugin => countMarksPlugin(GOALS_LOOK)

/** Requirements serve goals: other documents have no such marks. */
export const hasGoalMarks = (kind: string): boolean => kind === 'requirements'
/** The documents that ask for the goals: with requirements, or with the goals themselves. */
export const readsGoals = (kind: string): boolean => hasGoalMarks(kind) || kind === 'product' || kind === 'steering'

/** What a mark says: the IDs, and how many of the goals changed since. Null for a requirement whose goals are only proposed. */
export function markOf(links: readonly GoalLink[], place: string, t: Translate): { text: string; label: string; toCheck: number } | null {
  const counted = links.filter((l) => l.state !== 'proposed')
  if (counted.length === 0) return null
  const text = counted.map((l) => goalId(l.number)).join(', ')
  const open = counted.filter((l) => l.state === 'open')
  const label = t('specs.goals.mark', { place, goals: text })
  return { text, toCheck: open.length, label: open.length > 0 ? `${label} ${t('specs.goals.markOpen', { count: open.length, goals: open.map((l) => goalId(l.number)).join(', ') })}` : label }
}

export function followGoals(editor: SourcesEditor, store: DocumentGoalsStore, kind: string, deps: { t: Translate; report(error: unknown): void; open(anchor: string): void; debounceMs?: number }): () => void {
  const { t, ...rest } = deps
  const marks = (placed: readonly PlacedAnchor[]) => {
    const groups = goalGroups(store.snapshot()).filter((g) => g.sources.some((r) => r.links.some((l) => l.state !== 'proposed')))
    return placedMarks(groups, placed, (group, place) => markOf(group.sources.flatMap((r) => r.links), placeName(place, t), t)!)
  }
  return followMarks(editor, store, kind, GOALS_LOOK, { ...rest, marks })
}

export interface DocumentGoalsTarget {
  orgId: string
  projectId: string
  documentId: string
  kind: string
  /** The document is only shared with the person: the goals are the project's. */
  shared: boolean
  guest?: boolean
}

const NONE: readonly DocumentGoal[] = []

/** The goals; none while the switch is off, in a project without a goal that has an ID, and where nobody asks. */
export function useDocumentGoals(editor: Editor | null, target: DocumentGoalsTarget, client: Pick<PlatformClient, 'call'> = platform): readonly DocumentGoal[] {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, documentId, kind } = target
  const asks = readsGoals(kind) && !target.shared && !target.guest
  const isOn = useFlag(GOALS_FLAG, asks ? orgId : null) && asks
  const store = documentGoalsFor(client, orgId, documentId)
  useEffect(() => (isOn ? store.follow(projectId) : undefined), [isOn, projectId, store])
  useEffect(() => {
    if (!isOn || !hasGoalMarks(kind) || !editor || editor.isDestroyed) return
    return followGoals(editor, store, kind, {
      t: (key, values) => translate.current(key, values),
      report: (error) => reportEditorProblem(error, 'goals', documentId),
      open: (anchor) => openRequirementGoals(documentId, anchor),
    })
  }, [documentId, editor, isOn, kind, store])
  const { goals } = useDocumentGoalsSnapshot(store)
  return isOn ? goals : NONE
}
