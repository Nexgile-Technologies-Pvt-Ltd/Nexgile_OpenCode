/**
 * The box for a text that may hold diagrams, such as the description of an item (WRK-5). `/` on an empty line opens a list with
 * three small examples, a flow, a sequence and states; the letters after it choose among them. Arrow keys move, Enter or Tab puts the
 * example there as a ```mermaid block, Escape closes the list and the `/` stays. Without the new screens it is a plain box.
 */
import { useId, useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { useNewScreens } from '../hooks/useNewScreens'

export const DIAGRAM_EXAMPLES = [
  {
    id: 'flow',
    nameKey: 'specs.designDocs.mermaid.flow',
    hintKey: 'specs.designDocs.mermaid.flowHint',
    text: 'flowchart LR\n  A[Basket] --> B{Signed in?}\n  B -->|yes| C[Pay]\n  B -->|no| D[Sign in]\n  D --> C',
  },
  {
    id: 'sequence',
    nameKey: 'specs.designDocs.mermaid.sequence',
    hintKey: 'specs.designDocs.mermaid.sequenceHint',
    text: 'sequenceDiagram\n  participant S as Shop\n  participant P as Payment\n  S->>P: Take 20 EUR\n  P-->>S: Paid',
  },
  {
    id: 'states',
    nameKey: 'specs.designDocs.mermaid.states',
    hintKey: 'specs.designDocs.mermaid.statesHint',
    text: 'stateDiagram-v2\n  [*] --> Open\n  Open --> Paid: pay\n  Paid --> [*]',
  },
] as const

/** A `/` alone on its line, with the letters typed after it, where the caret is behind them. */
export function slashOnEmptyLine(text: string, caret: number): { start: number; query: string } | null {
  const typed = /(?:^|\n)([ \t]*)\/(\S{0,20})$/.exec(text.slice(0, caret))
  if (!typed || !/^[ \t]*(?:\n|$)/.test(text.slice(caret))) return null
  return { start: caret - typed[2]!.length - 1 - typed[1]!.length, query: typed[2]!.toLowerCase() }
}

export interface DiagramAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string
  onText(text: string): void
}

export function DiagramArea({ value, onText, 'aria-describedby': described, ...box }: DiagramAreaProps) {
  const { t } = useTranslation()
  const isOn = useNewScreens()
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  /** The `/` whose list was closed with Escape. */
  const [closed, setClosed] = useState<number | null>(null)
  const slash = isOn ? slashOnEmptyLine(value, caret) : null
  const found = slash && slash.start !== closed ? DIAGRAM_EXAMPLES.filter((example) => [example.id, t(example.nameKey).toLowerCase()].some((name) => name.startsWith(slash.query))) : []
  const [chosen, choose] = useChosenIndex(slash?.query)
  const active = Math.min(chosen, found.length - 1)

  const pick = ({ text }: (typeof DIAGRAM_EXAMPLES)[number]) => {
    const it = area.current!
    const block = `\`\`\`mermaid\n${text}\n\`\`\`\n`
    it.focus()
    it.setSelectionRange(slash!.start, caret)
    // As if it was typed, so that Undo takes it back; a browser that refuses gets the text without that
    if (!document.execCommand('insertText', false, block)) {
      it.setRangeText(block, slash!.start, caret, 'end')
      onText(it.value)
    }
    setCaret(it.selectionStart)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (found.length === 0 || event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') choose((active + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length)
    else if (event.key === 'Enter' || event.key === 'Tab') pick(found[active]!)
    else if (event.key === 'Escape') setClosed(slash!.start)
    else return
    event.preventDefault()
    // Escape closes this list, and not what stands around the box
    event.stopPropagation()
  }

  return (
    <>
      <textarea
        {...box}
        ref={area}
        value={value}
        onChange={(event) => {
          onText(event.target.value)
          setCaret(event.target.selectionStart)
          if (!slashOnEmptyLine(event.target.value, event.target.selectionStart)) setClosed(null)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        {...(isOn && {
          'aria-autocomplete': 'list',
          'aria-controls': found.length > 0 ? id : undefined,
          'aria-activedescendant': found.length > 0 ? `${id}-${found[active]!.id}` : undefined,
        })}
        aria-describedby={[described, isOn && `${id}-hint`].filter(Boolean).join(' ') || undefined}
      />
      {found.length > 0 && (
        <ul id={id} role="listbox" aria-label={t('specs.designDocs.mermaid.examples')} className="max-w-sm rounded-md border border-border bg-background py-1 text-label-sm shadow-minimal" data-diagram-examples="">
          {found.map((example, n) => (
            <li
              key={example.id}
              id={`${id}-${example.id}`}
              role="option"
              aria-selected={n === active}
              className={`flex cursor-pointer flex-wrap items-baseline gap-x-2 px-2 py-1 pointer-coarse:py-2.5 ${n === active ? 'bg-accent/15' : 'hover:bg-fill-hover'}`}
              onMouseDown={(event) => {
                // The box keeps the focus, and with it the caret
                event.preventDefault()
                pick(example)
              }}
              data-diagram-example={example.id}
            >
              <span className="font-medium">{t(example.nameKey)}</span>
              <span className="text-foreground/70">{t(example.hintKey)}</span>
            </li>
          ))}
        </ul>
      )}
      {isOn && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.designDocs.mermaid.slash')}</p>}
    </>
  )
}
