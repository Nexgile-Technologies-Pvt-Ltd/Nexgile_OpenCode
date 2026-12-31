/**
 * EVR-6: the quiet line under a message box, when a first message leaves out something important ("fix login"): one
 * question with an example, a button that puts a small form into the text, and one that ends the hints for good.
 *
 * It comes when a person stops typing, goes with the next key, and is never there twice for the same text. What was put
 * into the box by something else (a draft that came back, a suggestion) gets none. Its place stays until the box is
 * empty, so that the box does not jump at every pause. The rules are `@nexgile/shared/prompt-hints`: nothing that is
 * typed leaves the page.
 */
import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { promptHintFor, type PromptHint, type PromptPart, type PromptTask } from '@nexgile/shared/prompt-hints'
import { cn } from '@/lib/utils'

/** A person has stopped typing after this long. */
export const PROMPT_HINT_PAUSE_MS = 800

/** The texts that had their hint, for as long as the page is open. They are kept nowhere else. */
const shownFor = new Set<string>()
const MAX_REMEMBERED = 200
/** The lines that a form put into a box since the page was opened: only these are taken out when they stay empty. */
const formLines = new Set<string>()

const sameText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

function questionFor(t: TFunction, task: PromptTask, asks: PromptPart, code: 'repository' | 'folder'): [question: string, example: string] {
  if (asks === 'repository') {
    return code === 'folder'
      ? [t('chatInput.hint.folder.question'), t('chatInput.hint.folder.example')]
      : [t('chatInput.hint.repository.question'), t('chatInput.hint.repository.example')]
  }
  if (asks === 'check') return [t('chatInput.hint.check.question'), t('chatInput.hint.check.example')]
  if (task === 'fix') {
    return asks === 'place'
      ? [t('chatInput.hint.fix.place'), t('chatInput.hint.fix.placeExample')]
      : [t('chatInput.hint.fix.problem'), t('chatInput.hint.fix.problemExample')]
  }
  if (task === 'tests') {
    return asks === 'place'
      ? [t('chatInput.hint.tests.place'), t('chatInput.hint.tests.placeExample')]
      : [t('chatInput.hint.tests.result'), t('chatInput.hint.tests.resultExample')]
  }
  if (asks === 'place') {
    return task === 'add'
      ? [t('chatInput.hint.add.place'), t('chatInput.hint.add.placeExample')]
      : [t('chatInput.hint.change.place'), t('chatInput.hint.change.placeExample')]
  }
  if (task === 'improve') return [t('chatInput.hint.improve.result'), t('chatInput.hint.improve.resultExample')]
  if (task === 'add') return [t('chatInput.hint.add.result'), t('chatInput.hint.add.resultExample')]
  return [t('chatInput.hint.change.result'), t('chatInput.hint.change.resultExample')]
}

function lineFor(t: TFunction, task: PromptTask, part: PromptPart): string {
  if (part === 'problem') return t('chatInput.hint.form.problem')
  if (part === 'check') return t('chatInput.hint.form.check')
  if (task === 'tests') return part === 'place' ? t('chatInput.hint.form.tests') : t('chatInput.hint.form.cases')
  if (part === 'place') return t('chatInput.hint.form.place')
  if (task === 'fix') return t('chatInput.hint.form.fixed')
  if (task === 'improve') return t('chatInput.hint.form.improved')
  return task === 'add' ? t('chatInput.hint.form.added') : t('chatInput.hint.form.changed')
}

/** The message with the form below it, and where the first answer goes. */
export function withPromptForm(t: TFunction, message: string, { task, form }: PromptHint): { text: string; caret: number } {
  const lines = form.map(part => lineFor(t, task, part))
  for (const line of lines) formLines.add(line)
  const start = `${message.trimEnd()}\n\n${lines[0]} `
  return { text: [start, ...lines.slice(1).map(line => `${line} `)].join('\n'), caret: start.length }
}

/** The message without the lines of a form that nobody filled in. A box calls it when it sends; without a form it is the same text. */
export function withoutEmptyFormLines(message: string): string {
  if (formLines.size === 0) return message
  const lines = message.split('\n')
  const kept = lines.filter(line => !formLines.has(line.trim()))
  return kept.length === lines.length ? message : kept.join('\n').trimEnd()
}

/** Only for tests: what the page remembers. */
export function forgetPromptHints(): void {
  shownFor.clear()
  formLines.clear()
}

export interface PromptHintLineProps {
  /** What is in the box now. */
  text: string
  /** The box takes a first message, and the person wants hints. */
  on: boolean
  /** The element around the box: what is typed inside counts as typed. */
  box: React.RefObject<HTMLElement | null>
  /** Files that go with the message. */
  files?: number
  /** Set while no code is chosen: what can be chosen, and what opens the choice. */
  code?: { kind: 'repository' | 'folder'; choose(): void }
  /** Puts the text into the box with the caret at `caret`, and the focus into the box. */
  onInsert(text: string, caret: number): void
  onFocusBox(): void
  /** "Do not show again" */
  onTurnOff(): void
  className?: string
}

export function PromptHintLine(props: PromptHintLineProps) {
  // Turned off, there is nothing: no timer, no listener, no element
  return props.on ? <HintLine {...props} /> : null
}

function HintLine({ text, box, files = 0, code, onInsert, onFocusBox, onTurnOff, className }: PromptHintLineProps) {
  const { t } = useTranslation()
  /** `isOver`: a key was typed since; it keeps its place, and does not come back with the same words. */
  const [hint, setHint] = React.useState<{ value: PromptHint; text: string; isOver?: boolean } | null>(null)
  const isTyped = React.useRef(false)
  /** This message has its form: no more questions until the box was empty. */
  const isAnswered = React.useRef(false)
  const now = React.useRef({ files, hasCode: !code })
  React.useEffect(() => { now.current = { files, hasCode: !code } })

  React.useEffect(() => {
    const element = box.current
    const typed = () => { isTyped.current = true }
    element?.addEventListener('input', typed)
    return () => element?.removeEventListener('input', typed)
  }, [box])

  const isEmpty = text.trim() === ''
  React.useEffect(() => {
    if (isEmpty) {
      isTyped.current = isAnswered.current = false
      setHint(null)
      return
    }
    setHint(shown => (shown && !shown.isOver && shown.text !== text ? { ...shown, isOver: true } : shown))
    if (!isTyped.current || isAnswered.current) return
    const timer = setTimeout(() => {
      const key = sameText(text)
      if (shownFor.has(key)) return
      let value: PromptHint | null = null
      try { value = promptHintFor(text, now.current) } catch { /* A hint is never worth an error. */ }
      if (!value) return
      if (shownFor.size >= MAX_REMEMBERED) shownFor.clear()
      shownFor.add(key)
      setHint({ value, text })
    }, PROMPT_HINT_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [text, isEmpty])

  // The text it was for; or what it asks for came another way (a repository was chosen, a picture was attached)
  const isShown = !!hint && !hint.isOver && hint.text === text && files === 0 && !(hint.value.asks === 'repository' && !code)
  const [question, example] = hint ? questionFor(t, hint.value.task, hint.value.asks, code?.kind ?? 'repository') : ['', '']
  const asksForCode = hint?.value.asks === 'repository'

  const insert = () => {
    if (!hint) return
    if (asksForCode) return code?.choose()
    isAnswered.current = true
    const form = withPromptForm(t, text, hint.value)
    onInsert(form.text, form.caret)
  }
  const button = 'motion-press min-h-control-sm shrink-0 rounded-md border border-default bg-raised px-2.5 text-label-sm font-medium text-foreground hover:bg-fill-hover pointer-coarse:min-h-11 pointer-coarse:px-3.5'
  return (
    // Its empty place takes no focus: the second click of a double click on "Insert" lands there
    <div className={cn('shrink-0', className)} data-prompt-hint={isShown ? hint.value.asks : ''}
      onMouseDown={event => { if (!isShown) event.preventDefault() }}>
      {/* The region is there before its words are, or a screen reader says nothing */}
      <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1.5 text-label-sm', hint && 'py-1.5')}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setHint(null)
          onFocusBox()
        }}>
        <p role="status" className="min-w-0 flex-[1_1_16rem] text-secondary">
          {/* While it is away it keeps its place, seen and read by nobody */}
          {hint && <span className={isShown ? undefined : 'invisible'}><strong className="font-medium text-foreground">{question}</strong> {example}</span>}
        </p>
        {hint && <div className={cn('flex flex-wrap gap-2', !isShown && 'invisible')}>
          <button type="button" className={button} onClick={insert} data-prompt-hint-insert="">
            {!asksForCode ? t('chatInput.hint.insert') : code?.kind === 'folder' ? t('chatInput.hint.folder.choose') : t('chatInput.hint.repository.choose')}
          </button>
          <button type="button" className={button} onClick={() => { onTurnOff(); onFocusBox() }} data-prompt-hint-off="">
            {t('chatInput.hint.turnOff')}
          </button>
        </div>}
      </div>
    </div>
  )
}
