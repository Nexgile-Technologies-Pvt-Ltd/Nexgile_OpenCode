/**
 * RVW-2: the place that a finding contradicts, repeats or differs from, in the side sheet beside the text (`?sheet=passage:<thread>`).
 * The words of both places stand at the top, one under the other, because the sheet can cover the text. Of a document the whole text follows
 * below, to read, with the passage marked and in view.
 *
 * A document that does not exist any more, or that the person may not open, is not told apart from one another.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { EditorContent, useEditor } from '@tiptap/react'
import type { FindingKind, SpecDocument } from '@nexgile/platform-client'
import { isSafeHref } from '@nexgile/spec-editor/links'
import { findQuoteInDoc, parseSpecMarkdown, specEditorExtensions, type SpecDocumentKind } from '@nexgile/spec-editor'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { KindChip } from '../components/KindChip'
import { SideSheet, type SheetContent } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { ReadOnlyLinks } from '../design-docs/ReadOnlyLinks'
import { reportEditorProblem } from '../editor/report'
import type { SpecDocumentContext } from '../editor/registries'
import { scrollerOf } from '../editor/open-at-text'
import { shownText } from '../editor/shown-text'
import { placeHref } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { placesIn } from '../sources/useRequirementSources'
import { langOf } from '../text-lang'
import { showThreadText } from './attach'
import { CommentMarkdown } from './markdown'
import { anchorWords, otherHref, placeWords, type ReadablePlace } from './other-place'
import type { CommentStore } from './store'
import { usePlaceAt } from './useFindings'

export const PASSAGE = 'passage'
export const passageSheet = (threadId: string): SheetRef => ({ kind: PASSAGE, id: threadId })

export function PassageSheet({ sheet, ctx, store }: { sheet: SheetRef; ctx: SpecDocumentContext; store: CommentStore }) {
  const { t } = useTranslation()
  const thread = store.get(sheet.id) ?? null
  const other = thread?.other?.readable ? thread.other : null
  const { is, document } = useDocumentToRead(ctx.orgId, other?.document?.id ?? null)
  // the passage of this page stands beside the sheet
  const wanted = thread?.id ?? null
  useEffect(() => {
    if (wanted) showThreadText(ctx.editor, store, wanted)
  }, [ctx.editor, store, wanted])
  const placeAt = usePlaceAt(ctx, thread !== null)
  if (!thread || !other) return <SideSheet sheet={sheet} title="" is={thread || store.loaded() ? 'missing' : 'loading'} />
  const here = placeAt(store.placed().get(thread.id)?.from)
  const href = otherHref(other, window.location.pathname)
  return (
    <SideSheet
      sheet={sheet}
      title={<span className="wrap-anywhere">{[placeWords(other, t), other.anchor && anchorWords(other.anchor)].filter(Boolean).join(', ')}</span>}
      is={is}
      {...(href ? { openFull: other.type === 'document' && other.anchor ? placeHref(href, other.anchor) : href } : {})}
    >
      <div className="flex flex-col gap-4 p-5" data-passage-sheet={other.type}>
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-passage-both="">
          {thread.kind && <KindChip kind={thread.kind} />}
          {thread.comments[0] && <CommentMarkdown body={thread.comments[0].body} mentionLabel={(name) => t('specs.comments.thread.mention', { name })} />}
          <Passage title={here ? t('specs.comments.kinds.thisPageAt', { place: anchorWords(here.id, here.text) }) : t('specs.comments.kinds.thisPage')}>
            {thread.anchor.type === 'range' ? shownText(thread.anchor.quote.exact, t) : t('specs.comments.thread.wholeDocument')}
          </Passage>
          <Passage title={placeWords(other, t)}>{other.code ? linesOf(other.code, t) : other.quote ? shownText(other.quote, t) : t('specs.comments.thread.wholeDocument')}</Passage>
        </div>
        {document && <PassageText document={document} name={other.name} quote={other.quote} anchor={other.anchor} mark={thread.kind ?? 'differs'} orgId={ctx.orgId} />}
        {other.fileId && href && (
          <ShellLink href={href} className="w-fit rounded-sm text-label-sm text-accent underline underline-offset-2" data-passage-file="">
            {t('specs.comments.kinds.openFile', { name: other.name })}
          </ShellLink>
        )}
        {other.ticket?.url && isSafeHref(other.ticket.url) && (
          <a href={other.ticket.url} target="_blank" rel="noopener noreferrer nofollow" className="w-fit rounded-sm text-label-sm text-accent underline underline-offset-2" data-passage-ticket="">
            {t('specs.comments.kinds.openFile', { name: other.ticket.key })}
          </a>
        )}
      </div>
    </SideSheet>
  )
}

const linesOf = (code: NonNullable<ReadablePlace['code']>, t: (key: string, values?: Record<string, unknown>) => string): string =>
  t(code.endLine > code.line ? 'specs.comments.kinds.codeLines' : 'specs.comments.kinds.codeLine', { path: code.repository ? `${code.repository}: ${code.path}` : code.path, line: code.line, end: code.endLine })

const Passage = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-0.5">
    <p className="font-medium wrap-anywhere">{title}</p>
    <blockquote className="border-s-2 border-border ps-2 wrap-anywhere text-foreground/80">{children}</blockquote>
  </div>
)

/** The document of the other place, read once for each that is opened. */
export function useDocumentToRead(orgId: string, documentId: string | null): { is: SheetContent; document: SpecDocument | null } {
  const [read, setRead] = useState<{ id: string; document: SpecDocument | null; problem: SpecsProblem | null; isReading: boolean } | null>(null)
  const wanted = useRef(documentId)
  wanted.current = documentId
  const load = useCallback(async () => {
    if (!documentId) return
    setRead((was) => ({ id: documentId, document: null, problem: was?.id === documentId ? was.problem : null, isReading: true }))
    const answer = await platform.call('specs.document.get', { params: { orgId, documentId } }).then(
      (document) => ({ document, problem: null }),
      (error: unknown) => ({ document: null, problem: specsProblem(error) }),
    )
    if (wanted.current === documentId) setRead({ id: documentId, ...answer, isReading: false })
  }, [documentId, orgId])
  useEffect(() => void load(), [load])
  if (!documentId) return { is: 'ready', document: null }
  if (read?.id !== documentId) return { is: 'loading', document: null }
  if (read.problem?.gone || read.problem?.notAllowed) return { is: 'missing', document: null }
  if (read.problem) return { is: { problem: read.problem, onRetry: () => void load(), isRetrying: read.isReading }, document: null }
  return { is: read.document ? 'ready' : 'loading', document: read.document }
}

export interface PassageTextProps {
  document: SpecDocument
  name: string
  /** The words to mark, and where they stand when they cannot be found. */
  quote: string | null
  anchor: string | null
  mark: FindingKind
  orgId: string
}

/** The text of the other document, to read, at the passage. */
export function PassageText({ document, name, quote, anchor, mark: findingKind, orgId }: PassageTextProps) {
  const { t } = useTranslation()
  const kind = document.kind as SpecDocumentKind
  const content = useMemo(() => {
    try {
      return parseSpecMarkdown(document.markdown, kind).doc
    } catch {
      return null
    }
  }, [document.markdown, kind])
  const extensions = useMemo(() => specEditorExtensions(kind), [kind])
  const editor = useEditor(
    {
      extensions,
      content: content ?? undefined,
      editable: false,
      editorProps: { attributes: { class: 'spec-editor-content', role: 'textbox', 'aria-multiline': 'true', 'aria-readonly': 'true', 'aria-label': t('specs.comments.kinds.otherText', { name }), 'data-passage-text': kind } },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [content, extensions],
  )
  useEffect(() => {
    if (!editor || editor.isDestroyed || content === null) return
    const found = quote ? findQuoteInDoc(editor.state.doc, { exact: quote, prefix: '', suffix: '' }) : null
    let range = found?.from !== undefined && found.to !== undefined ? { from: found.from, to: found.to } : null
    // words that were changed since, or that stand there more than once: at the criterion then
    if (!range && anchor) range = placesIn(editor, kind).find((one) => one.anchor.id === anchor) ?? null
    if (!range) return
    const { from, to } = range
    editor.registerPlugin(
      new Plugin({
        props: {
          decorations: (state) => DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'spec-finding-words spec-finding-active spec-finding-part', 'data-finding-kind': findingKind, 'data-passage-there': '' })]),
        },
      }),
    )
    const mark = editor.view.dom.querySelector('[data-passage-there]')
    const scroller = mark && scrollerOf(mark)
    if (!mark || !scroller) return
    scroller.scrollTop += mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3
  }, [editor, content, quote, anchor, kind, findingKind])
  const lang = useMemo(() => langOf(document.markdown), [document.markdown])
  if (content === null) {
    reportEditorProblem(new Error('The text of the other place cannot be read'), 'panel', document.id)
    return <pre className="text-label-sm wrap-anywhere whitespace-pre-wrap" lang={lang} data-passage-text={kind}>{document.markdown}</pre>
  }
  return (
    <div className="spec-editor relative">
      <ReadOnlyLinks orgId={orgId} documentId={document.id} client={platform}>
        <EditorContent editor={editor} lang={lang} />
      </ReadOnlyLinks>
    </div>
  )
}
