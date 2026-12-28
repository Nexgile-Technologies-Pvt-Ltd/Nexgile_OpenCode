/**
 * The open text and the sheet of connections beside it (LNK-2): which requirement was pressed in the text goes to the sheet, and the one
 * whose connections it shows is marked in the text. Draws nothing.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { SOURCED_KINDS } from '../sources/model'
import { mayEditSources } from '../sources/rights'
import { anchorAt } from '../sources/source-marks'
import { sourcesStoreFor } from '../sources/store'
import { goToPlaceSoon, placesIn, startAddingSource } from '../sources/useRequirementSources'
import type { SpecDocumentContext } from '../editor/registries'
import { platform } from '../../shell/platform'
import { useSheet } from '../components/sheet-address'
import { useNewScreens } from '../hooks/useNewScreens'
import { connectionsPlace, documentOfRef } from './connections-address'
import { placeMarkKey, setPlaceMark } from './place-mark'
import { offerLinking, offerText, placeWasPressed } from './pressed-place'

/** Texts whose requirements have numbers. A design is connected as a whole. */
const WITH_REQUIREMENTS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'feature'])
/** After the last change of the text the mark is put at its place again. */
const FOLLOW_MS = 400

export function PlaceFollower({ editor, ctx }: { editor: Editor | null; ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId' | 'kind' | 'allowed' | 'locked'> }) {
  const isOn = useNewScreens()
  const { orgId, documentId, kind } = ctx
  const hasRequirements = WITH_REQUIREMENTS.has(kind)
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
    editor.on('selectionUpdate', onSelection)
    text.addEventListener('click', onPress)
    return () => {
      editor.off('selectionUpdate', onSelection)
      text.removeEventListener('click', onPress)
      stop()
    }
  }, [isOn, editor, documentId, hasRequirements, kind])

  const canLink = isOn && editor !== null && SOURCED_KINDS.has(kind) && mayEditSources(ctx)
  useEffect(() => {
    if (!canLink || !editor) return
    return offerLinking(() => {
      if (!editor.isDestroyed) startAddingSource(editor, sourcesStoreFor(platform, orgId, documentId), kind)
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

  // an address that names the requirement, opened anew: the text goes there once
  const isPlaced = editor !== null
  useEffect(() => {
    if (!editor || anchor === null || editor.view.dom.contains(document.activeElement)) return
    return goToPlaceSoon(editor, kind, anchor, () => undefined)
    // Only when the page opens: a press in the text is there already
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaced])
  return null
}
