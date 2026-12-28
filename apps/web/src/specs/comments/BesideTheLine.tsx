/**
 * What the person is on now, an open comment or one that they are writing, beside its line (PGE-3). Where the text's part of the page
 * has the room (`MARGIN_FROM_REM`), the card stands at the height of the words it is about and goes with them, and the open tab of the panel
 * stays. Without the room, or without a line (a comment on the whole document, on words that are gone, or that is settled), it stands at the
 * top of the tab Comments, as before. So do the questions about the findings (RVW-5), as long as the person goes through them.
 *
 * Escape, and the button of the card, close it; the focus goes back to the mark in the text.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { platform } from '../../shell/platform'
import { InFrame, useFrameTabs } from '../editor/DocumentFrame'
import type { SpecDocumentContext } from '../editor/registries'
import { lineOfDraft } from './CommentHighlights'
import type { CommentStore } from './store'
import { walkStoreFor } from './walk/useWalk'

/** Between the card and the edge of the page, in pixels. */
const SPACE = 12

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Where the open comment, or the one that is being written, stands in the text; null when it has no line there, or something has to be said first. */
export function lineOf(ctx: Pick<SpecDocumentContext, 'editor' | 'kind'>, store: CommentStore): number | null {
  if (store.notice() !== null || walkStoreFor(platform, store).snapshot().isOpen) return null
  const draft = store.newThread()
  if (draft) return lineOfDraft(ctx.editor, ctx.kind, draft)
  const id = store.selected()
  return id === null ? null : (store.placed().get(id)?.from ?? null)
}

/** The same for who draws it: null too where the page has no room beside the text. */
export function useLineBeside(ctx: SpecDocumentContext, store: CommentStore): number | null {
  const walk = walkStoreFor(platform, store)
  useSyncExternalStore(store.subscribe, store.version, store.version)
  useSyncExternalStore(walk.subscribe, walk.snapshot, walk.snapshot)
  const { hasMargin } = useFrameTabs()
  // the line goes with the text while somebody types above it
  const read = () => (hasMargin ? lineOf(ctx, store) : null)
  return useSyncExternalStore(store.subscribePlaces, read, read)
}

export function BesideTheLine({ ctx, store, children }: { ctx: SpecDocumentContext; store: CommentStore; children: ReactNode }) {
  const line = useLineBeside(ctx, store)
  if (line === null) return children
  return <InFrame part="margin"><Card ctx={ctx} store={store} line={line}>{children}</Card></InFrame>
}

function Card({ ctx, store, line, children }: { ctx: SpecDocumentContext; store: CommentStore; line: number; children: ReactNode }) {
  const { t } = useTranslation()
  const { editor } = ctx
  const card = useRef<HTMLDivElement>(null)
  const about = store.newThread() ? 'new' : (store.selected() ?? '')
  const [spot, setSpot] = useState<{ about: string; top: number } | null>(null)
  const shown = useRef<string | null>(null)

  useBeforePaint(() => {
    const page = card.current?.closest<HTMLElement>('[data-frame-scroll]')
    const text = page?.querySelector<HTMLElement>('.frame-column')
    if (!page || !text || !editor) return
    const place = () => {
      if (editor.isDestroyed) return
      try {
        const top = editor.view.coordsAtPos(Math.min(line, editor.state.doc.content.size)).top - page.getBoundingClientRect().top + page.scrollTop
        setSpot({ about, top: Math.max(0, top) })
      } catch {
        // a place that is not drawn yet: the text grows when it is
      }
    }
    page.dataset.hasMargin = ''
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(text)
    return () => {
      observer?.disconnect()
      delete page.dataset.hasMargin
    }
  }, [editor, line, about])

  // a card near the lower edge comes up as far as it is cut off there, its line always stays in sight
  useBeforePaint(() => {
    const page = card.current?.closest<HTMLElement>('[data-frame-scroll]')
    if (!page || !card.current || spot?.about !== about || shown.current === about) return
    shown.current = about
    const [seen, here] = [page.getBoundingClientRect(), card.current.getBoundingClientRect()]
    const cutOff = Math.min(here.bottom + SPACE - seen.bottom, here.top - SPACE - seen.top)
    if (cutOff > 0) page.scrollTop += cutOff
  }, [spot, about])

  const close = () => {
    const id = store.selected()
    store.startNewThread(null)
    store.select(null)
    if (id !== null) focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-marker="${CSS.escape(id)}"], [data-finding-chip="${CSS.escape(id)}"]`))
    else editor?.commands.focus(null, { scrollIntoView: false })
  }
  return (
    <div
      ref={card}
      role="group"
      aria-label={t('specs.frame.besideLine')}
      className="beside-the-line"
      style={spot ? { marginBlockStart: `${spot.top}px` } : { visibility: 'hidden' }}
      onKeyDown={(event) => {
        // what is being written is closed with its own button
        if (event.key !== 'Escape' || event.defaultPrevented || (event.target instanceof HTMLElement && event.target.closest('textarea, input, [role="menu"], dialog'))) return
        event.preventDefault()
        close()
      }}
      data-beside-the-line=""
    >
      {children}
    </div>
  )
}
