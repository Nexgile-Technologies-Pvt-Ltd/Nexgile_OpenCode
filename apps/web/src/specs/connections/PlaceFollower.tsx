/**
 * The open text and the sheet of connections beside it (LNK-2): which requirement was pressed in the text goes to the sheet, and the one
 * whose connections it shows is marked in the text. The number of each criterion is a button that opens its connections (LNK-3). Draws
 * nothing of its own.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { serializedDoc } from '../checks/serialized'
import { SOURCED_KINDS } from '../sources/model'
import { mayEditSources } from '../sources/rights'
import { anchorAt } from '../sources/source-marks'
import { sourcesStoreFor } from '../sources/store'
import { placesIn, showPlaceSoon, startAddingSource } from '../sources/useRequirementSources'
import { isFirstText } from '../editor/edit-mapping'
import type { SpecDocumentContext } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { platform } from '../../shell/platform'
import { useSheet } from '../components/sheet-address'
import { connectionsPlace, documentOfRef, refOfPlace } from './connections-address'
import { openConnections } from './open-connections'
import { placeMarkKey, setPlaceMark } from './place-mark'
import { hasPlaceNumbers, numbersOfPlaces, placeWords, setPlaceNumbers, showsNumbers } from './place-numbers'
import { offerLinking, offerText, placeWasPressed } from './pressed-place'

/** After the last change of the text the mark is put at its place again. */
const FOLLOW_MS = 400
/** A text of more blocks than this opens first, and gets its numbers once the page has nothing else to do: they take as long as the text. */
const LONG_BLOCKS = 1_000
/** They come after this time also where the page is busy. */
const IDLE_MAX_MS = 2_000

/** Calls `steps` one after the other, each when the browser has time, soon where it cannot say so (Safari). Returns the way to call them off. */
function whenIdle(steps: readonly (() => void)[]): () => void {
  let callOff = () => undefined as void
  const next = (i: number) => {
    const step = () => {
      if (i + 1 < steps.length) next(i + 1)
      steps[i]!()
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(step, { timeout: IDLE_MAX_MS })
      callOff = () => window.cancelIdleCallback(idle)
    } else {
      const timer = setTimeout(step, 200)
      callOff = () => clearTimeout(timer)
    }
  }
  next(0)
  return () => callOff()
}

export interface PlaceFollowerProps {
  editor: Editor | null
  ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId' | 'kind' | 'allowed' | 'locked' | 'shared' | 'guest' | 'part'>
  /** The document is open: what this device kept of it is brought up to date, or it is offline. */
  isOpen: boolean
}

export function PlaceFollower({ editor, ctx, isOpen }: PlaceFollowerProps) {
  const { t, i18n } = useTranslation()
  // the sheet is there for people of the whole project; the others read the numbers, so that everybody means the same by "1.2"
  const isOn = !ctx.shared && !ctx.guest && !ctx.part
  const { orgId, documentId, kind } = ctx
  const hasRequirements = hasPlaceNumbers(kind)
  const pressAt = useRef<(pos: number) => void>(() => undefined)
  useEffect(() => {
    if (!isOn || !editor || editor.isDestroyed) return
    // who only reads has no caret: a press says where they are
    let pos = editor.state.selection.from
    let isPressed = false
    const at = (next: number) => {
      isPressed = true
      pos = next
      placeWasPressed()
    }
    const onSelection = () => at(editor.state.selection.from)
    const onPress = (event: MouseEvent) => {
      const found = editor.view.editable ? null : editor.view.posAtCoords({ left: event.clientX, top: event.clientY })
      if (found) at(found.pos)
    }
    const text = editor.view.dom
    const stop = offerText({
      documentId,
      hasRequirements,
      read: () => {
        if (!isPressed || !hasRequirements || editor.isDestroyed) return null
        const anchor = anchorAt(placesIn(editor, kind), Math.min(pos, editor.state.doc.content.size))
        return anchor && anchor.kind !== 'heading' ? anchor.id : null
      },
    })
    pressAt.current = at
    editor.on('selectionUpdate', onSelection)
    text.addEventListener('click', onPress)
    return () => {
      editor.off('selectionUpdate', onSelection)
      text.removeEventListener('click', onPress)
      stop()
    }
  }, [isOn, editor, documentId, hasRequirements, kind])

  const opened = useRef(isOpen)
  /** The drawing of a long text that is not open yet. */
  const waits = useRef<(() => void) | null>(null)
  useEffect(() => {
    opened.current = isOpen
    if (isOpen) waits.current?.()
  }, [isOpen])

  useEffect(() => {
    if (!hasRequirements || !editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let callOff: (() => void) | null = null
    const open = (anchor: string) => {
      const place = placesIn(editor, kind).find((p) => p.anchor.id === anchor)
      if (!place) return
      pressAt.current(place.from)
      openConnections(refOfPlace(documentId, anchor))
    }
    let isOver = false
    // Each keeps what it read for the next one: a very long text is read for half a second, in which nobody could press or type
    const read = [() => serializedDoc(editor.state.doc), () => placesIn(editor, kind)].map((step) => () => {
      try {
        if (!editor.isDestroyed) step()
      } catch {
        // `draw` meets the same and says it
      }
    })
    const draw = () => {
      callOff = null
      if (editor.isDestroyed) return
      try {
        const numbers = numbersOfPlaces(editor.state.doc, placesIn(editor, kind))
        if (!showsNumbers(editor.state, numbers)) editor.view.dispatch(setPlaceNumbers(editor.state.tr, { numbers, open: isOn ? open : null, label: (number, anchor) => placeWords(number, anchor, t) }))
      } catch (error) {
        // a text that cannot be written as Markdown right now keeps the numbers it has
        reportEditorProblem(error, 'sources', documentId)
      }
    }
    const drawSoon = () => {
      timer = null
      waits.current = null
      if (isOver || editor.isDestroyed) return
      if (editor.state.doc.childCount <= LONG_BLOCKS) draw()
      else if (opened.current) callOff = whenIdle([...read, draw])
      else waits.current = drawSoon
    }
    const wait = () => {
      if (timer !== null) clearTimeout(timer)
      callOff?.()
      timer = callOff = waits.current = null
    }
    const onUpdate = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return
      wait()
      // the first time before the text is painted, where that takes no time
      if (isFirstText(transaction)) queueMicrotask(() => timer === null && drawSoon())
      else timer = setTimeout(drawSoon, FOLLOW_MS)
    }
    editor.on('transaction', onUpdate)
    drawSoon()
    return () => {
      isOver = true
      editor.off('transaction', onUpdate)
      wait()
      if (!editor.isDestroyed) editor.view.dispatch(setPlaceNumbers(editor.state.tr, null))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the words change with the language
  }, [isOn, hasRequirements, editor, documentId, kind, i18n.language])

  const canLink = isOn && editor !== null && SOURCED_KINDS.has(kind) && mayEditSources(ctx)
  useEffect(() => {
    if (!canLink || !editor) return
    return offerLinking({
      documentId,
      link: (anchor) => {
        if (!editor.isDestroyed) startAddingSource(editor, sourcesStoreFor(platform, orgId, documentId), kind, anchor)
      },
    })
  }, [canLink, editor, orgId, documentId, kind])

  const place = connectionsPlace(useSheet())
  const shown = place && documentOfRef(place.of)
  const anchor = isOn && shown?.documentId === documentId ? shown.anchor : null
  useEffect(() => {
    if (!editor || editor.isDestroyed || anchor === null) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const mark = () => {
      timer = null
      if (!editor.isDestroyed) editor.view.dispatch(setPlaceMark(editor.state.tr, placesIn(editor, kind).find((p) => p.anchor.id === anchor) ?? null))
    }
    const follow = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(mark, FOLLOW_MS)
    }
    const onUpdate = ({ transaction }: { transaction: { docChanged: boolean } }) => transaction.docChanged && follow()
    editor.on('transaction', onUpdate)
    mark()
    return () => {
      editor.off('transaction', onUpdate)
      if (timer !== null) clearTimeout(timer)
      if (!editor.isDestroyed && placeMarkKey.getState(editor.state)) editor.view.dispatch(setPlaceMark(editor.state.tr, null))
    }
  }, [editor, anchor, kind])

  // an address that names the requirement, opened anew: the text goes there once. The focus stays in the sheet, which opens with the page
  const isPlaced = editor !== null
  useEffect(() => {
    if (!editor || anchor === null || editor.view.dom.contains(document.activeElement)) return
    return showPlaceSoon(editor, kind, anchor)
    // Only when the page opens: a press in the text is there already
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaced])
  return null
}
