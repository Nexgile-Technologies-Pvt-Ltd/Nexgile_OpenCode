/**
 * The sources of a version shown in place of the text (TRC-1.3): read when the version opens, marked in its text like
 * those of the document, and listed by the Sources tab until the version closes (`SourcesStore.showVersion`).
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Extension, type Editor } from '@tiptap/core'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { useFlag } from '../../shell/flags'
import { showSpecSidePanel } from '../editor/registries'
import { groupSources, placesAsStored, SOURCED_KINDS } from './model'
import { setSourceMarks, sourceMarksPlugin } from './source-marks'
import { sourcesStoreFor, type SourcesClient } from './store'
import { marksOf, placesIn, SOURCES_PANEL_ID } from './useRequirementSources'

/** The marks' plugin for the version's read-only editor. */
export const VersionSourceMarks = Extension.create({ name: 'versionSourceMarks', addProseMirrorPlugins: () => [sourceMarksPlugin()] })

export interface VersionSourcesTarget {
  orgId: string
  documentId: string
  kind: string
  versionId: string
  markdown: string
  /** The version's name, as its banner says. */
  name: string
  /** A guest, or somebody with a part of the project: they are shown no sources (`useRequirementSources`), and none are asked for. */
  withoutSources?: boolean
}

export function useVersionSources(client: SourcesClient, editor: Editor | null, { orgId, documentId, kind, versionId, markdown, name, withoutSources = false }: VersionSourcesTarget): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const on = useFlag('specs.requirement_sources', orgId) && !withoutSources && SOURCED_KINDS.has(kind)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!on) return
    let current = true
    const store = sourcesStoreFor(client, orgId, documentId)
    const base = { versionId, name, sources: [], anchors: sourceAnchorsOf(markdown, kind), error: null, retry: () => setRound((n) => n + 1) }
    store.showVersion({ ...base, status: 'loading' })
    client.call('specs.sources.version', { params: { orgId, versionId } }).then(
      ({ items }) => {
        if (!current) return
        store.showVersion({ ...base, status: 'ready', sources: items })
        if (!editor || editor.isDestroyed || items.length === 0) return
        const marks = marksOf(groupSources(items, placesAsStored(items), base.anchors), placesIn(editor, kind), (key, values) => translate.current(key, values))
        editor.view.dispatch(
          setSourceMarks(editor.state.tr, marks, (anchor) => {
            store.show(anchor)
            showSpecSidePanel(SOURCES_PANEL_ID)
          }),
        )
      },
      (error: unknown) => current && store.showVersion({ ...base, status: 'error', error }),
    )
    return () => {
      current = false
      store.showVersion(null)
    }
  }, [client, documentId, editor, kind, markdown, name, on, orgId, round, versionId])
}
