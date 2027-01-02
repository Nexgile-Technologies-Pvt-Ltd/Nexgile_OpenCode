/**
 * A document as a frozen release holds it (SCP-4): its Markdown in SPC-15's schema with the live page's node views
 * (tasks, tables, diagrams, images, prototypes), read only: nothing is bound to the live document, so nothing here can
 * change it. Its links stay in the release (`links.ts`); a link to something the release does not hold is a button that
 * says so (`onElsewhere`).
 */
import { EditorContent, useEditor } from '@tiptap/react'
import type { AnyExtension, Editor } from '@tiptap/core'
import { useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, ReleaseDocumentText } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { navigateShell } from '../../shell/router'
import { headingPosition, moveToHeading, slugOfHash } from '../agent/chat/cited-heading'
import { copiesOut } from '../editor/copy-out'
import { withNodeViews } from '../editor/extensions'
import { langOf } from '../text-lang'
import { frozenLink, type FrozenLink, type FrozenPlace } from './links'

const ELSEWHERE = 'data-frozen-elsewhere'

/** SPC-15's link mark drawn with where each link leads in the release. */
function withFrozenLinks(extensions: AnyExtension[], linkOf: (href: string) => FrozenLink | null): AnyExtension[] {
  return extensions.map((extension) =>
    extension.name === N.link
      ? (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          renderHTML: ({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) => {
            const href = typeof HTMLAttributes.href === 'string' ? HTMLAttributes.href : ''
            const link = linkOf(href)
            if (link === null) return ['span', { class: 'spec-link-unsafe', 'data-href': href }, 0]
            if (link.kind === 'elsewhere') return ['span', { class: 'cursor-pointer underline decoration-dashed underline-offset-2', role: 'button', tabindex: '0', [ELSEWHERE]: href }, 0]
            if (link.kind === 'outside') return ['a', { href: link.href, target: '_blank', rel: 'noopener noreferrer nofollow', 'data-frozen-link': 'outside' }, 0]
            return ['a', { href: link.href, 'data-frozen-link': link.kind }, 0]
          },
        })
      : extension,
  )
}

export interface FrozenDocumentProps {
  orgId: string
  projectId: string
  document: ReleaseDocumentText
  place: FrozenPlace
  client: Pick<PlatformClient, 'call'>
  /** A link to something the release does not hold was pressed: `from`, which takes the focus back. */
  onElsewhere(link: Extract<FrozenLink, { kind: 'elsewhere' }>, from: HTMLElement): void
}

/** Goes to a heading: into view, and the focus on it, so that a reader without a mouse goes on from there. */
function goToHeading(editor: Editor, slug: string): void {
  if (!moveToHeading(editor, slug)) return
  const dom = editor.view.nodeDOM(headingPosition(editor, slug)!)
  if (!(dom instanceof HTMLElement)) return
  dom.tabIndex = -1
  dom.focus({ preventScroll: true })
}

export function FrozenDocument({ orgId, projectId, document, place, client, onElsewhere }: FrozenDocumentProps) {
  const { t } = useTranslation()
  const kind = document.kind as SpecDocumentKind
  const content = useMemo(() => {
    try {
      return parseSpecMarkdown(document.markdown, kind).doc
    } catch {
      return null
    }
  }, [document.markdown, kind])
  const extensions = useMemo(
    () => [
      ...withFrozenLinks(
        withNodeViews(kind, t, { orgId, projectId, documentId: document.documentId, deps: { client }, frames: () => ensureWebFrames({ crash: webCrashReporter }) }, true),
        (href) => frozenLink(href, place),
      ),
      copiesOut(t),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the place of one document of one release never changes
    [kind, t, orgId, projectId, document.documentId, client],
  )
  const editor = useEditor(
    {
      extensions,
      content: content ?? undefined,
      editable: false,
      editorProps: { attributes: { class: 'spec-editor-content', role: 'article', 'aria-label': t('specs.releases.view.documentLabel', { title: document.title }), 'data-frozen-document': document.documentId } },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [content, extensions],
  )

  // `#<heading>` of the address, once the document is drawn; again when the address changes on this document
  const editorRef = useRef(editor)
  editorRef.current = editor
  useEffect(() => {
    const go = () => {
      const slug = slugOfHash(window.location.hash)
      if (slug && editorRef.current) goToHeading(editorRef.current, slug)
    }
    const frame = requestAnimationFrame(go)
    window.addEventListener('hashchange', go)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('hashchange', go)
    }
  }, [editor])

  /** Says what a pressed link leads to when the release does not hold it; false for any other press. */
  function sayElsewhere(event: MouseEvent | KeyboardEvent): boolean {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>(`[${ELSEWHERE}]`) : null
    const link = el ? frozenLink(el.getAttribute(ELSEWHERE) ?? '', place) : null
    if (!el || link?.kind !== 'elsewhere') return false
    event.preventDefault()
    onElsewhere(link, el)
    return true
  }

  function onClick(event: MouseEvent) {
    if (sayElsewhere(event)) return
    const a = event.target instanceof Element ? event.target.closest('a[data-frozen-link]') : null
    if (!a || a.getAttribute('data-frozen-link') === 'outside') return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const href = a.getAttribute('href') ?? ''
    const hash = href.indexOf('#')
    // a heading of the document that is open: no page change, only the place
    if (hash >= 0 && href.slice(0, hash) === window.location.pathname) {
      window.history.pushState(null, '', href)
      const slug = slugOfHash(href.slice(hash))
      if (slug && editor) goToHeading(editor, slug)
      return
    }
    navigateShell(href)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') sayElsewhere(event)
  }

  const lang = useMemo(() => langOf(document.markdown), [document.markdown])
  if (content === null) return <pre className="whitespace-pre-wrap rounded-md border border-border p-3 text-label-sm wrap-anywhere" lang={lang} data-frozen-document={document.documentId}>{document.markdown}</pre>
  return (
    // the links and buttons inside take the focus; the area itself only listens
    <div className="spec-editor min-w-0" onClick={onClick} onKeyDown={onKeyDown}>
      <EditorContent editor={editor} lang={lang} />
    </div>
  )
}
