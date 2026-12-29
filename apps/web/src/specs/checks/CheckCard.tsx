/**
 * What a check says about the words that somebody presses, right below them (QAL-1). A line under a text asks to be pressed, and the press
 * only put the caret there: the reason stood at the lower end of the page (`CheckAtCaret`), where nobody looked for it.
 *
 * It is for the eyes and the finger alone. It takes no press, so what lies under it can still be pressed, and it goes with the next key,
 * the next press and the first word that is chosen. Whoever walks with the keyboard, or listens, has the same words in `CheckAtCaret`.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { checkRange, findingsAt, type CheckAt } from './CheckDecorations'
import { SEVERITY_KEYS } from './ChecksPanel'

/** Between the words and the card. */
const GAP_PX = 6
const MARK = '.spec-check'

interface Card {
  checks: readonly CheckAt[]
  /** What the pressed words are found by, when others move them. */
  id: string
}

/** The findings of the pressed words, the innermost first: a placeholder in a line that is no rule has its own, and those of the line. */
export function pressedFindings(editor: Editor, target: Element): CheckAt[] {
  const ids: string[] = []
  for (let mark = target.closest(MARK); mark; mark = mark.parentElement?.closest(MARK) ?? null) ids.push(...(mark.getAttribute('data-check-id') ?? '').split(' '))
  return ids.flatMap((id) => {
    const range = checkRange(editor.state, id)
    return (range ? findingsAt(editor.state, range.from) : []).filter((check) => check.id === id)
  })
}

/** Below the last line of the words, or above the first one where the page ends; not on the card of a change that waits. */
function put(card: HTMLElement, area: HTMLElement, id: string): boolean {
  const marks = [...area.querySelectorAll(`${MARK}[data-check-id~="${CSS.escape(id)}"]`)].flatMap((mark) => [...mark.getClientRects()]).filter((rect) => rect.width > 0)
  const [first, last] = [marks[0], marks.at(-1)]
  if (!first || !last) return false
  const box = area.getBoundingClientRect()
  const seen = area.closest('[data-frame-scroll]')?.getBoundingClientRect()
  const height = card.offsetHeight
  const below = last.bottom + GAP_PX
  const top = below + height > Math.min(seen?.bottom ?? Infinity, window.innerHeight) && first.top - GAP_PX - height > Math.max(seen?.top ?? 0, 0) ? first.top - GAP_PX - height : below
  card.style.top = `${top - box.top}px`
  card.style.left = `${Math.max(0, Math.min(last.left - box.left, box.width - card.offsetWidth))}px`
  const change = area.querySelector('.spec-change-card')?.getBoundingClientRect()
  return !change || change.height === 0 || top + height <= change.top || top >= change.bottom
}

export function CheckCard({ editor, area }: { editor: Editor | null; area: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  const [card, setCard] = useState<Card | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = area.current
    if (!editor || editor.isDestroyed || !host) return
    const close = () => setCard(null)
    const onClick = (event: MouseEvent) => {
      // The second press of two chooses a word, and so does a pull over the text: then the bar of the chosen words is there
      if (event.button !== 0 || event.detail > 1 || !(event.target instanceof Element) || !editor.view.dom.contains(event.target)) return
      const checks = event.target.closest(MARK) && (editor.state.selection.empty || !editor.isEditable) ? pressedFindings(editor, event.target) : []
      setCard(checks.length > 0 ? { checks, id: checks[0]!.id } : null)
    }
    const onSelection = () => {
      if (!editor.state.selection.empty) close()
    }
    host.addEventListener('click', onClick)
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', close, true)
    editor.on('selectionUpdate', onSelection)
    return () => {
      host.removeEventListener('click', onClick)
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', close, true)
      editor.off('selectionUpdate', onSelection)
    }
  }, [editor, area])

  // A colleague's words above move the text, and the next check may find nothing here
  useLayoutEffect(() => {
    const host = area.current
    if (!card || !editor || editor.isDestroyed || !host) return
    const again = () => {
      if (!box.current) return
      if (!put(box.current, host, card.id)) setCard(null)
    }
    again()
    let frame = 0
    const soon = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(again)
    }
    editor.on('transaction', soon)
    window.addEventListener('resize', soon)
    return () => {
      cancelAnimationFrame(frame)
      editor.off('transaction', soon)
      window.removeEventListener('resize', soon)
    }
  }, [card, editor, area])

  if (!card) return null
  return (
    <div ref={box} aria-hidden="true" className="spec-check-card" data-check-card="">
      {card.checks.map((check) => (
        <p key={check.id}><span className={`spec-check-badge spec-check-badge-${check.severity}`}>{t(SEVERITY_KEYS[check.severity])}</span> {check.text}</p>
      ))}
    </div>
  )
}
