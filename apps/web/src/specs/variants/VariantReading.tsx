/**
 * **Show for** a variant (SCP-10): a bar above a document of a project with variants, and in place of the editor the
 * text that holds for the chosen one, with its values. The text is worked out from the open document and follows it as
 * people write; nobody edits it. The choice is in the page's address (`?variant=DE,PRO`), so a link, a reload and Back
 * keep it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { EditorContent, useEditor } from '@tiptap/react'
import type { PlatformClient } from '@nexgile/platform-client'
import { parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { documentLanguage } from '@nexgile/spec-model/ears-languages'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { hasVariantMarks, variantView, type VariantView } from '@nexgile/spec-model/variant-view'
import { formatList } from '../../format'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { navigateShell, useShellSearch } from '../../shell/router'
import { serializedDoc } from '../checks/serialized'
import { ReadOnlyLinks } from '../design-docs/ReadOnlyLinks'
import { withNodeViews } from '../editor/extensions'
import { reportEditorProblem } from '../editor/report'
import { DownloadLink } from '../restricted/DownloadLink'
import { isPersonEdit } from '../suggestions/suggest-plugin'
import { langOf } from '../text-lang'
import { VariantSelects } from './fields'
import { oneName, searchWithVariant, VARIANT_PARAM, variantOfSearch } from './model'
import { useOpenRuleVariants } from './open-state'

/** Documents whose rules can have marks: not an API contract's source, a skill or a knowledge note. */
const KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'feature', 'system_design'])
export const hasVariantTexts = (kind: string): boolean => KINDS.has(kind)

/** The variant that the page's address names, and the way to another one. */
export function useShownVariant(variants: ProjectVariants): { codes: string[]; show(codes: readonly string[]): void } {
  const search = useShellSearch()
  const codes = useMemo(() => variantOfSearch(search, variants), [search, variants])
  return { codes, show: (next) => navigateShell(`${window.location.pathname}${searchWithVariant(window.location.search, next)}${window.location.hash}`) }
}

/** After somebody typed: the text of the variant follows this much later. */
export const VIEW_DEBOUNCE_MS = 300

/** The text of the variant in the open document as it is now; null while there is none, or when it cannot be read. */
export function useVariantView(editor: Editor | null, kind: SpecDocumentKind, variants: ProjectVariants, codes: readonly string[], documentId: string): VariantView | null {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = () => {
      timer = null
      if (editor.isDestroyed) return
      try {
        setText(serializedDoc(editor.state.doc).markdown)
      } catch (error) {
        // a text that cannot be written as Markdown right now: the last one stays until the next change
        reportEditorProblem(error, 'variant', documentId)
      }
    }
    const onUpdate = () => {
      timer ??= setTimeout(read, VIEW_DEBOUNCE_MS)
    }
    read()
    editor.on('update', onUpdate)
    return () => {
      if (timer !== null) clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [documentId, editor])
  return useMemo(() => {
    if (text === null || codes.length === 0) return null
    const language = hasVariantMarks(text) ? documentLanguage(text, text.split('\n')).language : 'en'
    return variantView(text, kind, variants, codes, { language })
  }, [codes, kind, text, variants])
}

export function VariantBar({ variants, codes, onShow }: { variants: ProjectVariants; codes: readonly string[]; onShow(codes: string[]): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('specs.variants.show.label')} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm" data-variant-bar={codes.join(',')}>
      <span className="font-medium">{t('specs.variants.show.label')}</span>
      <VariantSelects variants={variants} codes={codes} onChange={onShow} none={t('specs.variants.show.all')} label={t('specs.variants.show.label')} />
    </div>
  )
}

/** The document that the text is of: its images and prototypes are read there. */
export interface VariantSource {
  orgId: string
  projectId: string
  documentId: string
  client: Pick<PlatformClient, 'call'>
}

/** The Markdown of one variant in a read-only editor of the document's schema, drawn as the page draws the whole text. */
function ReadOnlyText({ markdown, kind, label, source }: { markdown: string; kind: SpecDocumentKind; label: string; source: VariantSource }) {
  const { t } = useTranslation()
  const { orgId, projectId, documentId, client } = source
  const extensions = useMemo(
    () => withNodeViews(kind, t, { orgId, projectId, documentId, deps: { client }, frames: () => ensureWebFrames({ crash: webCrashReporter }) }, true),
    [kind, t, orgId, projectId, documentId, client],
  )
  const content = useMemo(() => {
    try {
      return parseSpecMarkdown(markdown, kind).doc
    } catch {
      return null
    }
  }, [markdown, kind])
  const editor = useEditor(
    {
      extensions,
      content: content ?? undefined,
      editable: false,
      editorProps: { attributes: { class: 'spec-editor-content', role: 'textbox', 'aria-multiline': 'true', 'aria-readonly': 'true', 'aria-label': label, tabindex: '0', 'data-variant-text': kind } },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [extensions, label],
  )
  const shown = useRef(content)
  useEffect(() => {
    if (!editor || editor.isDestroyed || content === null || shown.current === content) return
    shown.current = content
    // the place where somebody reads stays: the text is replaced, not the page
    editor.commands.setContent(content, { emitUpdate: false })
  }, [content, editor])
  const lang = useMemo(() => langOf(markdown), [markdown])
  if (content === null) return <pre className="whitespace-pre-wrap break-words rounded-md border border-border p-3 text-label-sm" lang={lang} data-variant-text={kind}>{markdown}</pre>
  return (
    <ReadOnlyLinks orgId={orgId} documentId={documentId} client={client}>
      <EditorContent editor={editor} lang={lang} />
    </ReadOnlyLinks>
  )
}

/** More than this is not listed: the checks name them all. */
const MISSING_SHOWN = 10

export interface VariantStageProps {
  view: VariantView | null
  kind: SpecDocumentKind
  name: string
  title: string
  /** The variant's codes, and the address of the same text as a file. */
  codes: readonly string[]
  downloadHref: string
  source: VariantSource
  onBack(): void
}

/** What stands in place of the editor while a variant is shown (unit tests render it with `react-dom/server`). */
export function VariantStage({ view, kind, name, title, codes, downloadHref, source, onBack }: VariantStageProps) {
  const { t } = useTranslation()
  if (view === null) return <div className="min-h-64 rounded-md border border-border" aria-busy="true" data-variant-stage="loading" />
  // a rule without an id is named by its words, whose full stop the sentence has already
  const missing = view.missing.slice(0, MISSING_SHOWN).map((m) => t('specs.variants.show.missingAt', { value: m.name, rule: m.rule.replace(/\.$/, '') }))
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.variants.show.region', { name })} data-variant-stage="ready">
      <div className="flex min-w-0 flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-3 text-label-sm" data-variant-banner="">
        <p className="wrap-anywhere" role="status" data-variant-left={view.left}>
          <strong className="block font-medium" dir="auto">{t('specs.variants.show.region', { name })}</strong>{' '}
          {view.left === 0 ? t('specs.variants.show.leftNone') : t('specs.variants.show.left', { count: view.left })} {t('specs.variants.show.readOnly')}
        </p>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={onBack} data-variant-back="">{t('specs.variants.show.back')}</SecondaryButton>
          <DownloadLink
            href={downloadHref}
            get={(tab) => tab.download('specs.document.markdown', { params: { orgId: source.orgId, documentId: source.documentId }, query: { download: '1', variant: codes.join(',') } })}
            fallback="document.md"
            className={SECONDARY_BUTTON_CLASS}
            data-variant-download=""
          >
            {t('specs.variants.show.download')}
          </DownloadLink>
        </div>
      </div>
      {view.missing.length > 0 && (
        <div data-variant-missing={view.missing.length}>
          <Notice>
            {t('specs.variants.show.missing', { count: view.missing.length, places: formatList(missing) })}
            {view.missing.length > MISSING_SHOWN && ` ${t('specs.variants.show.missingMore', { count: view.missing.length - MISSING_SHOWN })}`}
          </Notice>
        </div>
      )}
      {view.unknown.length > 0 && (
        <div data-variant-unknown={view.unknown.join(' ')}>
          <Notice>{t('specs.variants.show.unknown', { count: view.unknown.length, codes: formatList(view.unknown) })}</Notice>
        </div>
      )}
      <ReadOnlyText markdown={view.markdown} kind={kind} label={t('specs.variants.show.text', { title, name })} source={source} />
    </section>
  )
}

export interface VariantReadingProps extends VariantSource {
  editor: Editor | null
  kind: SpecDocumentKind
  title: string
  variants: ProjectVariants
  shown: ReturnType<typeof useShownVariant>
}

/** The bar, and while a variant is shown its text; the page hides the editor meanwhile. */
export function VariantReading({ editor, orgId, projectId, documentId, client, kind, title, variants, shown }: VariantReadingProps) {
  const { codes, show } = shown
  const bar = useRef<HTMLDivElement>(null)
  const view = useVariantView(codes.length > 0 ? editor : null, kind, variants, codes, documentId)
  const isShown = codes.length > 0
  const back = useRef(show)
  back.current = show
  // a comment, a finding or a button that goes to a place in the text: the place is in the whole one
  useEffect(() => {
    if (!isShown || !editor) return
    const onTransaction = ({ transaction: tr }: { transaction: Transaction }) => {
      if (!isPersonEdit(tr) && (tr.docChanged || !tr.selectionSet)) return
      back.current([])
      requestAnimationFrame(() => {
        if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.scrollIntoView())
      })
    }
    editor.on('transaction', onTransaction)
    return () => {
      editor.off('transaction', onTransaction)
    }
  }, [editor, isShown])
  const isRuleOpen = useOpenRuleVariants(documentId)
  useEffect(() => {
    if (isRuleOpen && isShown) back.current([])
  }, [isRuleOpen, isShown])
  return (
    <div ref={bar} className="flex min-w-0 flex-col gap-3">
      <VariantBar variants={variants} codes={codes} onShow={show} />
      {isShown && (
        <VariantStage
          view={view}
          kind={kind}
          name={oneName(codes, variants)}
          title={title}
          codes={codes}
          downloadHref={`/api/v1/orgs/${encodeURIComponent(orgId)}/documents/${encodeURIComponent(documentId)}/markdown?download=1&${VARIANT_PARAM}=${codes.map(encodeURIComponent).join(',')}`}
          source={{ orgId, projectId, documentId, client }}
          onBack={() => {
            show([])
            // the button goes with the text
            bar.current?.querySelector<HTMLElement>('select')?.focus()
          }}
        />
      )}
    </div>
  )
}
