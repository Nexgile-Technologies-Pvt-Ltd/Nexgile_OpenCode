/** The requirement where the person is (DPH-6): where the cursor stands, or for who only reads and who scrolled away from it, what stands where people read. */
import { useEffect, useState } from 'react'
import { placeHere } from '../editor/place-here'
import { scrollerOf } from '../editor/open-at-text'
import type { SpecDocumentContext } from '../editor/registries'
import { placesIn } from '../sources/useRequirementSources'
import { requirementAt, type RequirementCases } from './model'

const FOLLOW_MS = 120

/** Null in the introduction and wherever no requirement is. While `isHeld` answers true the last one stays: somebody writes about it. */
export function useRequirementHere({ editor, kind }: Pick<SpecDocumentContext, 'editor' | 'kind'>, requirements: readonly RequirementCases[], isHeld: () => boolean): string | null {
  const [at, setAt] = useState<string | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const look = () => {
      timer = null
      if (editor.isDestroyed || isHeld()) return
      const place = placeHere(editor, kind)
      setAt(place && requirementAt(placesIn(editor, kind), place.from, requirements))
    }
    const soon = () => {
      timer ??= setTimeout(look, FOLLOW_MS)
    }
    look()
    const scroller = scrollerOf(editor.view.dom)
    editor.on('selectionUpdate', soon)
    scroller?.addEventListener('scroll', soon, { passive: true })
    return () => {
      editor.off('selectionUpdate', soon)
      scroller?.removeEventListener('scroll', soon)
      if (timer) clearTimeout(timer)
    }
  }, [editor, kind, requirements, isHeld])
  // it was taken out of the text
  return at !== null && requirements.some((one) => one.anchor === at) ? at : null
}
