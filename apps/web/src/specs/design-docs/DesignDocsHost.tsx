/**
 * SPC-09's, DOC-4's and DOC-3's part of a document page, rendered once beside the editor: it gives the editor the
 * statuses of the document's links and where they lead, as the links route reads them (`LinkStatusDecorations.ts`,
 * `link-opening.ts`), its mentions as chips
 * (`MentionChips.ts`) and the project's component registry (`DesignBlockView.ts`'s names: a card warns about a name
 * defined twice and links to its page; `#` opens its picker while there is a name), and holds the link picker and the
 * mention picker (`@`, `#`).
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { MarksInCards } from '../do-not-touch/MarksBeside'
import { useNewScreens } from '../hooks/useNewScreens'
import { designComponentPath, projectOfPath } from '../paths'
import { blockNamesOf } from './DesignBlockView'
import { LinkPickerHost } from './CodeLinkPicker'
import { usersByName } from './integration-model'
import { linkCodeOf } from './links-model'
import { linkStatusKey, type LinkStatusMeta } from './LinkStatusDecorations'
import { useDocumentLinks } from './links-store'
import { backlinkPath } from './LinksPanel'
import { mentionChipsKey, type MentionChipsMeta } from './MentionChips'
import { MentionPickerHost } from './MentionPicker'
import { mentionPath } from './mentions-model'
import { useDocumentMentions } from './mentions-store'
import { namesOutside, useDesignRegistry } from './registry-store'

/**
 * `part` (SGN-7): the names of the project's other documents are not read for somebody with a part of it. `isDesign`: what must not be touched
 * at a component stands in its card (MAP-5); `mayDecide`: whether the person may answer a difference there.
 */
export function DesignDocsHost({ orgId, projectId, documentId, editor, part = false, isDesign = false, mayDecide = false }: { orgId: string; projectId: string; documentId: string; editor: Editor | null; part?: boolean; isDesign?: boolean; mayDecide?: boolean }) {
  const isNew = useNewScreens()
  const view = useDocumentLinks(orgId, projectId, documentId)
  const mentions = useDocumentMentions(orgId, projectId, documentId)
  const registry = useDesignRegistry(orgId, part ? null : projectId)
  const org = useOptionalCurrentOrg()
  const projectKey = typeof window === 'undefined' ? null : (projectOfPath(window.location.pathname)?.key ?? null)
  const orgSlug = org?.slug ?? null
  const list = view.list
  useEffect(() => {
    if (!editor || editor.isDestroyed || !list) return
    // not a change of the document: kept out of undo and of the shared document
    const meta: LinkStatusMeta = { links: list.items, code: linkCodeOf(list), pathOf: d => backlinkPath(orgSlug, projectKey, d) }
    editor.view.dispatch(editor.state.tr.setMeta(linkStatusKey, meta).setMeta('addToHistory', false))
  }, [editor, list, orgSlug, projectKey])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const meta: MentionChipsMeta = { mentions, pathOf: m => (orgSlug && projectKey ? mentionPath(m, orgSlug, projectKey) : null) }
    editor.view.dispatch(editor.state.tr.setMeta(mentionChipsKey, meta).setMeta('addToHistory', false))
  }, [editor, mentions, orgSlug, projectKey])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    blockNamesOf(editor.view).setRemote(namesOutside(registry, documentId), usersByName(registry))
  }, [documentId, editor, registry])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    blockNamesOf(editor.view).setLinks(name => (orgSlug && projectKey ? designComponentPath(orgSlug, projectKey, name) : null), path => navigateShell(path))
  }, [editor, orgSlug, projectKey])
  return (
    <>
      {isNew && isDesign && !part && editor && orgSlug && projectKey && <MarksInCards client={platform} orgId={orgId} projectId={projectId} documentId={documentId} at={{ orgSlug, projectKey }} mayDecide={mayDecide} editor={editor} />}
      <LinkPickerHost orgId={orgId} projectId={projectId} documentId={documentId} editor={editor} />
      <MentionPickerHost orgId={orgId} projectId={projectId} documentId={documentId} orgSlug={orgSlug} projectKey={projectKey} editor={editor} />
    </>
  )
}
