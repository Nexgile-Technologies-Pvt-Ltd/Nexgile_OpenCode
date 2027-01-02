/**
 * BIG-2: a page that the agent wrote, as wide as a page and as it will be when it is taken over, with its flags and sources beside the
 * words. Whoever may take it over changes the words in it and leaves requirements out; for everybody else it is only shown.
 */
import { Extension, type AnyExtension } from '@tiptap/core'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageFlag, PageToTakeSource } from '@nexgile/platform-client'
import { serializeSpecDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import { formatNumber } from '../../format'
import { platform } from '../../shell/platform'
import { codeReferenceNamesPlugin } from '../design-docs/CodeReferenceNames'
import { pressLink } from '../design-docs/link-opening'
import { waitAfter } from '../editor/edit-mapping'
import { withNodeViews } from '../editor/extensions'
import { ALONE_PAGE, aloneExtensions, pageOf } from '../editor/page-alone'
import { frontMatterGuardPlugin } from '../product-docs/front-matter-guard'
import { placeName, SOURCE_KIND_KEYS } from '../sources/model'
import { FOLLOW_DEBOUNCE_MS, placesIn } from '../sources/useRequirementSources'
import { langOf } from '../text-lang'
import { KIND_LOOK } from '../components/KindChip'
import { flagWords } from './model'
import { CHOICE, drawPageMarks, pageMarksPlugin, showPageMarks, type MarkWords } from './page-marks'
import './written-page.css'

/** A page of a design names its code behind each statement and starts with lines for agents: it reads here as it will in the project. */
const Marks = Extension.create({ name: 'writtenPageMarks', addProseMirrorPlugins: () => [pageMarksPlugin(), codeReferenceNamesPlugin(), frontMatterGuardPlugin(() => undefined)] })

export interface WrittenPageProps {
  orgId: string
  projectId: string
  kind: SpecDocumentKind
  /** The text it opens with; another page, or the agent's text again, is another `key`. */
  markdown: string
  flags: readonly PageFlag[]
  sources: readonly PageToTakeSource[]
  /** The requirements that are left out. */
  left: readonly string[]
  label: string
  describedBy?: string | undefined
  /** `read` gives the page as it is written now: a long one is not read at every letter. Without it the page is only shown. */
  onChange?: ((read: () => string) => void) | undefined
  onLeave?: ((anchor: string, title: string, isLeft: boolean) => void) | undefined
  /** A sentence (an i18n key) to say. */
  onSay(key: string): void
  onEditor?: ((editor: Editor | null) => void) | undefined
}

export function WrittenPage({ orgId, projectId, kind, markdown, flags, sources, left, label, describedBy, onChange, onLeave, onSay, onEditor }: WrittenPageProps) {
  const { t } = useTranslation()
  const [first] = useState(() => pageOf(markdown, kind))
  const [openSources, setOpenSources] = useState<ReadonlySet<string>>(new Set())
  const calls = useRef({ onChange, onLeave, onSay })
  calls.current = { onChange, onLeave, onSay }
  const editable = onChange !== undefined && first !== null
  const extensions = useMemo<AnyExtension[]>(
    () => [...withNodeViews(kind, t, { orgId, projectId, documentId: '', deps: { client: platform }, frames: () => false }), ...aloneExtensions(kind, t), Marks],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another kind or project is another page
    [t],
  )
  const attributes = {
    class: 'spec-editor-content',
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': label,
    'data-written-page': '',
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    // A page that is only read is a stop of the keyboard too: it scrolls, and what it says is read there
    ...(editable ? {} : { 'aria-readonly': 'true', tabindex: '0' }),
  }
  const editor = useEditor(
    {
      extensions,
      content: first ?? undefined,
      editable,
      editorProps: { attributes },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      onUpdate: ({ editor: now }) => {
        const { doc } = now.state
        calls.current.onChange?.(() => serializeSpecDoc(doc))
      },
    },
    [extensions],
  )
  useEffect(() => {
    editor.setOptions({ editable, editorProps: { attributes } })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `attributes` is made of these
  }, [editor, editable, label, describedBy])
  useEffect(() => {
    onEditor?.(editor)
    return () => onEditor?.(null)
  }, [editor, onEditor])

  const words = useMemo<MarkWords>(
    () => ({
      leaveOut: t('specs.takeOver.leaveOut'),
      putBack: t('specs.takeOver.putBack'),
      leftOut: t('specs.takeOver.leftOut'),
      leaveOutOf: (place) => t('specs.takeOver.leaveOutOf', { place: `${place.id} ${place.text}`.trim() }),
      putBackOf: (place) => t('specs.takeOver.putBackOf', { place: `${place.id} ${place.text}`.trim() }),
      kind: (is) => t(KIND_LOOK[is].word),
      flag: (flag) => flagWords(flag, t),
      sources: (count, place) => t('specs.sources.mark', { count, place: placeName(place, t) }),
      concluded: t('specs.takeOver.concluded'),
      concludedOf: (place) => t('specs.takeOver.concludedOf', { place: placeName(place, t) }),
      beside: (count) => t('specs.takeOver.concludedBeside', { n: formatNumber(count) }),
      besideOf: (count, place) => t('specs.takeOver.concludedBesideOf', { count, n: formatNumber(count), place: placeName(place, t) }),
      sourceKind: (source) => t(SOURCE_KIND_KEYS[source.kind]),
    }),
    [t],
  )
  /** The button that was pressed is drawn anew with other words: the keyboard stays at it. */
  const pressed = useRef<string | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const draw = () => {
      timer = null
      if (editor.isDestroyed) return
      let marks
      try {
        const placed = placesIn(editor, kind)
        marks = drawPageMarks(editor.state.doc, placed, {
          flags,
          sources,
          open: openSources,
          left: new Set(left),
          mayChoose: editable && calls.current.onLeave !== undefined,
          words,
          onChoose: (anchor) => {
            pressed.current = `[${CHOICE}="${CSS.escape(anchor)}"]`
            const title = placesIn(editor, kind).find((p) => p.anchor.id === anchor)?.anchor.text ?? ''
            calls.current.onLeave?.(anchor, title, !left.includes(anchor))
          },
          onSources: (anchor) => {
            pressed.current = `[data-source-mark="${CSS.escape(anchor)}"]`
            setOpenSources((now) => {
              const next = new Set(now)
              if (!next.delete(anchor)) next.add(anchor)
              return next
            })
          },
        })
      } catch {
        // a text that cannot be written as Markdown right now: the marks of before stay until the next change
        return
      }
      editor.view.dispatch(showPageMarks(editor.state, marks))
      if (pressed.current) editor.view.dom.querySelector<HTMLElement>(pressed.current)?.focus({ preventScroll: true })
      pressed.current = null
    }
    const onUpdate = (event?: Parameters<typeof waitAfter>[0]) => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(draw, waitAfter(event, FOLLOW_DEBOUNCE_MS))
    }
    editor.on('update', onUpdate)
    draw()
    return () => {
      editor.off('update', onUpdate)
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor, kind, flags, sources, openSources, left, editable, words])

  const lang = useMemo(() => langOf(markdown), [markdown])
  const press = (event: { nativeEvent: MouseEvent }) =>
    void pressLink(event.nativeEvent, { places: { linkOf: () => undefined, pathOf: () => null, unknown: 'specs.takeOver.linkLater' }, editable, say: (key) => calls.current.onSay(key) })
  // A text that no document of its kind can hold is still text, and can be read
  if (first === null) return <pre className="written-page-raw" tabIndex={0} aria-label={label} data-written-page="raw" lang={lang}>{markdown}</pre>
  /** Escape closes the sources that were opened last, and the keyboard goes on at their number. */
  const escape = (event: { key: string; stopPropagation(): void }) => {
    const last = [...openSources].at(-1)
    if (event.key !== 'Escape' || last === undefined) return
    event.stopPropagation()
    pressed.current = `[data-source-mark="${CSS.escape(last)}"]`
    setOpenSources(new Set([...openSources].slice(0, -1)))
  }
  return (
    <div className={`written-page ${ALONE_PAGE}`} onClickCapture={press} onAuxClickCapture={press} onKeyDownCapture={escape}>
      <EditorContent editor={editor} lang={lang} />
    </div>
  )
}
