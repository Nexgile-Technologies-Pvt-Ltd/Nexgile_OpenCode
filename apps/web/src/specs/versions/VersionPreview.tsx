/**
 * A version in place of the live editor (SPC-06 step 6): its Markdown parsed with SPC-15's `parseSpecMarkdown` into a
 * read-only editor of the document's schema, under a banner with the version's name and time and the actions Compare
 * with current, Restore (Admins and Owners, not on an approved document), Download this version and Back to current.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { EditorContent, useEditor, type AnyExtension } from '@tiptap/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentVersion } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, specEditorExtensions, type SpecDocumentKind } from '@nexgile/spec-editor'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { placesNow } from '../design-docs/places-now'
import { ReadOnlyLinks } from '../design-docs/ReadOnlyLinks'
import { copiesOut } from '../editor/copy-out'
import { createSourceBlockView } from '../editor/nodes/SourceBlockView'
import { DownloadLink } from '../restricted/DownloadLink'
import { KindBadge, useVersionTimes, useVersionTitle, VersionBy } from './parts'
import { setVersionView, versionDownloadPath, versionProblem, type VersionsClient } from './store'
import { useVersionSources, VersionSourceMarks } from '../sources/useVersionSources'
import { langOf } from '../text-lang'

export interface VersionPreviewProps {
  client: VersionsClient
  orgId: string
  documentId: string
  kind: SpecDocumentKind
  versionId: string
  canRestore: boolean
  /** Why Restore is not offered although the person may restore (an approved document). */
  restoreBlocked: string | null
  withoutSources?: boolean
  onRestore(version: DocumentVersion): void
}

export function VersionPreview({ client, orgId, documentId, kind, versionId, canRestore, restoreBlocked, withoutSources, onRestore }: VersionPreviewProps) {
  const { t } = useTranslation()
  const titleOf = useVersionTitle()
  const { dateTime } = useVersionTimes()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; version: DocumentVersion } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [round, setRound] = useState(0)

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    client.call('specs.versions.get', { params: { orgId, versionId } }).then(
      // an address may name a version of another document: here it is not found
      (version) => live && setState(version.documentId === documentId ? { status: 'ready', version } : { status: 'error', error: { code: 'not_found', status: 404 } }),
      (error) => live && setState({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, documentId, versionId, round])

  const back = () => setVersionView(documentId, { kind: 'live' })
  if (state.status === 'loading') return <SkeletonRows rows={8} label={t('specs.versions.preview.loading')} />
  if (state.status === 'error')
    return (
      <div className="flex flex-col gap-2">
        <SpecsProblemNotice problem={versionProblem(state.error)} onRetry={() => setRound((r) => r + 1)} />
        <SecondaryButton onClick={back}>{t('specs.versions.preview.back')}</SecondaryButton>
      </div>
    )
  const version = state.version
  const title = titleOf(version)
  return (
    <section className="flex flex-col gap-3" aria-label={t('specs.versions.preview.label', { name: title })} data-version-preview={version.id}>
      <div className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-3" role="status" data-version-banner="">
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={version.kind} />
          <h2 className="min-w-0 break-words text-label font-medium" data-version-title="">{title}</h2>
          <span className="text-label-sm text-foreground/70">{dateTime(version.createdAt)}</span>
          <VersionBy version={version} />
        </div>
        <p className="text-label-sm text-foreground/70">{t('specs.versions.preview.readOnly')}</p>
        <div className="flex flex-wrap gap-2">
          <PrimaryButton onClick={back} data-version-back="">{t('specs.versions.preview.back')}</PrimaryButton>
          <SecondaryButton onClick={() => setVersionView(documentId, { kind: 'compare', from: version.id, to: 'current' })} data-version-compare="">
            {t('specs.versions.preview.compare')}
          </SecondaryButton>
          {canRestore && !restoreBlocked && (
            <SecondaryButton onClick={() => onRestore(version)} data-version-restore="">{t('specs.versions.preview.restore')}</SecondaryButton>
          )}
          <DownloadLink
            href={versionDownloadPath(orgId, version.id)}
            get={(tab) => tab.download('specs.versions.download', { params: { orgId, versionId: version.id }, query: {} })}
            fallback="version.md"
            className="inline-flex items-center rounded-md border border-border px-3 py-1.5 text-label-sm underline-offset-2 hover:underline"
            data-version-download=""
          >
            {t('specs.versions.preview.download')}
          </DownloadLink>
        </div>
        {canRestore && restoreBlocked && <p className="text-label-sm text-foreground/70" data-version-restore-blocked="">{t(restoreBlocked)}</p>}
      </div>
      <ReadOnlyDocument client={client} orgId={orgId} documentId={documentId} versionId={version.id} markdown={version.markdown} kind={kind} label={title} {...(withoutSources ? { withoutSources } : {})} />
    </section>
  )
}

/** The Markdown in a read-only editor of the document's schema (SPC-15), with a mark after each place that had sources. */
function ReadOnlyDocument({ client, orgId, documentId, versionId, markdown, kind, label, withoutSources }: Pick<VersionPreviewProps, 'client' | 'orgId' | 'documentId' | 'versionId' | 'kind' | 'withoutSources'> & { markdown: string; label: string }) {
  const { t } = useTranslation()
  const content = useMemo(() => {
    try {
      return parseSpecMarkdown(markdown, kind).doc
    } catch {
      return null
    }
  }, [markdown, kind])
  // an API contract's text has its line numbers here too (DSI-1)
  const extensions = useMemo(
    () => [
      ...specEditorExtensions(kind).map((extension) =>
        extension.name === N.specSource
          ? (extension as unknown as { extend: (config: object) => AnyExtension }).extend({ addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createSourceBlockView(node, view) })
          : extension,
      ),
      VersionSourceMarks,
      copiesOut(t, () => placesNow(documentId)),
    ],
    [kind, t, documentId],
  )
  const editor = useEditor(
    {
      extensions,
      content: content ?? undefined,
      editable: false,
      editorProps: { attributes: { class: 'spec-editor-content', role: 'textbox', 'aria-multiline': 'true', 'aria-readonly': 'true', 'aria-label': t('specs.versions.preview.content', { name: label }), 'data-version-content': kind } },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [content, extensions],
  )
  // TRC-1.3: the sources the version had, marked in its text and listed in the Sources tab
  useVersionSources(client, editor, { orgId, documentId, kind, versionId, markdown, name: label, ...(withoutSources ? { withoutSources } : {}) })
  const lang = useMemo(() => langOf(markdown), [markdown])
  if (content === null) return <pre className="whitespace-pre-wrap break-words rounded-md border border-border p-3 text-label-sm" lang={lang} data-version-content={kind}>{markdown}</pre>
  return (
    <ReadOnlyLinks orgId={orgId} documentId={documentId} client={client}>
      <EditorContent editor={editor} lang={lang} />
    </ReadOnlyLinks>
  )
}
