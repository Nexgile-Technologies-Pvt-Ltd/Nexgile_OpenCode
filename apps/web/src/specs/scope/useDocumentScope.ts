/**
 * `useDocumentScope`: after each requirement somebody sorted or estimated, a mark with its importance and its effort
 * (SCP-11): "Must · M", "Not now". A press opens the Scope board of the spec.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Plugin } from '@tiptap/pm/state'
import { PluginKey } from '@tiptap/pm/state'
import type { PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { reportEditorProblem } from '../editor/report'
import { scopePath } from '../paths'
import { placeName } from '../sources/model'
import { followMarks } from '../sources/follow-marks'
import { countMarksPlugin, type MarkLook, type PlacedAnchor } from '../sources/source-marks'
import { placedMarks, type SourcesEditor } from '../sources/useRequirementSources'
import { documentScopeFor, requirementGroups, type DocumentScopeStore } from './document-scope'
import { COLUMN_KEYS, columnOf, daysText, decisionText, SCOPE_FLAG } from './model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Scales; after the demands of the same place. */
export const SCOPE_LOOK: MarkLook = { key: new PluginKey('specScopeMarks'), className: 'spec-scope-mark', attribute: 'data-scope-mark', icon: 'M8 2v12M4.5 14h7M3 4.5h10M3 4.5 1.5 9h3zM13 4.5 11.5 9h3z', side: 4 }
export const scopeMarksPlugin = (): Plugin => countMarksPlugin(SCOPE_LOOK)

/** The requirements of a requirements document have marks; the headings of other documents are no requirements of the board. */
export const hasScopeMarks = (kind: string): boolean => kind === 'requirements'

/** Follows what `store` knows in `editor` and marks its places; the function returned stops it and takes the marks away. */
export function followScope(editor: SourcesEditor, store: DocumentScopeStore, kind: string, deps: { t: Translate; report(error: unknown): void; open(anchor: string): void; debounceMs?: number }): () => void {
  const { t, ...rest } = deps
  const marks = (placed: readonly PlacedAnchor[]) =>
    placedMarks(requirementGroups(store.snapshot()), placed, (group, place) => {
      const [r] = group.sources
      const effort = !r?.effort ? null : 'size' in r.effort ? r.effort.size : t('specs.scope.days', { count: r.effort.days, days: daysText(r.effort.days, formatNumber) })
      const text = r ? [t(COLUMN_KEYS[columnOf(r.importance)]), effort].filter(Boolean).join(' · ') : ''
      return { toCheck: 0, text, label: t('specs.scope.mark', { shown: text, place: placeName(place, t), decision: r ? decisionText(r, t, formatNumber) : '' }) }
    })
  return followMarks(editor, store, kind, SCOPE_LOOK, { ...rest, marks })
}

export interface DocumentScopeTarget {
  orgId: string
  orgSlug?: string | undefined
  projectId: string
  projectKey?: string | undefined
  specId: string | null
  documentId: string
  kind: string
  shared: boolean
  guest?: boolean
}

/** Not on a document only shared with the person: the board is the project's. A guest's page never asks for the organisation's flags either. */
export function useDocumentScope(editor: Editor | null, target: DocumentScopeTarget, client: Pick<PlatformClient, 'call'> = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, orgSlug, projectId, projectKey, specId, documentId, kind } = target
  const isOn = useFlag(SCOPE_FLAG, target.guest ? null : orgId) && hasScopeMarks(kind) && specId !== null && Boolean(orgSlug && projectKey) && !target.shared && !target.guest
  useEffect(() => (isOn ? documentScopeFor(client, orgId, documentId).follow(projectId) : undefined), [client, documentId, isOn, orgId, projectId])
  useEffect(() => {
    if (!isOn || !editor || editor.isDestroyed) return
    return followScope(editor, documentScopeFor(client, orgId, documentId), kind, {
      t: (key, values) => translate.current(key, values),
      report: (error) => reportEditorProblem(error, 'scope', documentId),
      open: () => navigateShell(scopePath(orgSlug!, projectKey!, { type: 'spec', id: specId! })),
    })
  }, [client, documentId, editor, isOn, kind, orgId, orgSlug, projectKey, specId])
}
