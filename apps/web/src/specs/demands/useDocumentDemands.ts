/**
 * `useDocumentDemands`: the demands of tenders and contracts that the open document answers (SCP-1), and a mark with
 * their number after each requirement that answers one. A press of a mark opens the Demands tab at its place.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Plugin, Transaction } from '@tiptap/pm/state'
import { PluginKey } from '@tiptap/pm/state'
import { DecorationSet } from '@tiptap/pm/view'
import { DEMAND_REQUIREMENT_KINDS } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { waitAfter } from '../editor/edit-mapping'
import { refreshSpecSidePanels, showSpecSidePanel } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { placeName } from '../sources/model'
import { countMarksPlugin, setCountMarks, type MarkLook, type PlacedAnchor } from '../sources/source-marks'
import { FOLLOW_DEBOUNCE_MS, placedMarks, placesIn, type SourcesEditor } from '../sources/useRequirementSources'
import type { DemandsClient } from './parts'
import { documentDemandsFor, markedGroups, placed as placedOf, type DocumentDemandsStore } from './document-demands'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const DEMANDS_PANEL_ID = 'demands'

/** A sheet with a tick for each line; after the sources of the same place. */
export const DEMAND_LOOK: MarkLook = { key: new PluginKey('specDemandMarks'), className: 'spec-demand-mark', attribute: 'data-demand-mark', icon: 'M3 2h10v12H3zM5 6l1 1 1.5-2M9 6h2.5M5 10.5l1 1 1.5-2M9 10.5h2.5', side: 3 }
export const demandMarksPlugin = (): Plugin => countMarksPlugin(DEMAND_LOOK)

export const answersDemands = (kind: string): boolean => (DEMAND_REQUIREMENT_KINDS as readonly string[]).includes(kind)

/** Follows the demands of `store` in `editor` and marks their places; the function returned stops it and takes the marks away. */
export function followDemands(editor: SourcesEditor, store: DocumentDemandsStore, kind: string, deps: { t: Translate; report(error: unknown): void; open(anchor: string): void; debounceMs?: number }): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let shown = store.snapshot().demands
  const draw = (placed: readonly PlacedAnchor[]) => {
    const drawn = editor.isDestroyed ? undefined : DEMAND_LOOK.key.getState(editor.state)
    const marks = placedMarks(markedGroups(store.snapshot()), placed, (group, place) => {
      const name = placeName(place, deps.t)
      const known = group.sources.filter((d) => 'demandId' in d).length
      const words = [known > 0 ? deps.t('specs.demands.document.mark', { count: known, place: name }) : null, known < group.sources.length ? deps.t('specs.demands.document.markLimited', { place: name }) : null]
      return { toCheck: 0, label: words.filter(Boolean).join('. ') }
    })
    // most documents answer no demand: they get no transaction either
    if (!drawn || (marks.length === 0 && drawn.decorations === DecorationSet.empty)) return
    editor.view.dispatch(setCountMarks(DEMAND_LOOK, editor.state.tr, marks, deps.open))
  }
  const run = () => {
    timer = null
    if (editor.isDestroyed) return
    if (placedOf(store.snapshot()).length === 0) return draw([])
    try {
      const placed = placesIn(editor, kind)
      store.setText(placed.map((p) => p.anchor))
      draw(placed)
    } catch (error) {
      // a text that cannot be written as Markdown right now: no marks until the next change
      draw([])
      deps.report(error)
    }
  }
  const soon = (ms: number) => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(run, ms)
  }
  const onUpdate = (event?: { transaction?: Transaction }) => soon(waitAfter(event, deps.debounceMs ?? FOLLOW_DEBOUNCE_MS))
  const stop = store.subscribe(() => {
    if (store.snapshot().demands === shown) return
    shown = store.snapshot().demands
    soon(0)
  })
  editor.on('update', onUpdate)
  run()
  return () => {
    if (timer !== null) clearTimeout(timer)
    stop()
    editor.off('update', onUpdate)
    draw([])
  }
}

/** Not on a document only shared with the person: a demand is the project's. A guest's page never asks for the organisation's flags either. */
export function useDocumentDemands(editor: Editor | null, target: { orgId: string; projectId: string; documentId: string; kind: string; shared: boolean; guest?: boolean }, client: Pick<DemandsClient, 'call'> = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, documentId, kind } = target
  const on = useFlag('specs.demands', target.guest ? null : orgId) && answersDemands(kind) && !target.shared && !target.guest
  useEffect(() => {
    if (!on) return
    const store = documentDemandsFor(client, orgId, documentId)
    // the tab shows once there is a demand
    let any = false
    const stopTab = store.subscribe(() => {
      if (any === placedOf(store.snapshot()).length > 0) return
      any = !any
      refreshSpecSidePanels()
    })
    void store.refresh()
    const stopWatch = store.watch(projectId)
    return () => {
      stopTab()
      stopWatch()
    }
  }, [client, documentId, on, orgId, projectId])
  useEffect(() => {
    if (!on || !editor || editor.isDestroyed) return
    const store = documentDemandsFor(client, orgId, documentId)
    return followDemands(editor, store, kind, {
      t: (key, values) => translate.current(key, values),
      report: (error) => reportEditorProblem(error, 'demands', documentId),
      open: (anchor) => {
        store.show(anchor)
        showSpecSidePanel(DEMANDS_PANEL_ID)
      },
    })
  }, [client, documentId, editor, kind, on, orgId])
}
