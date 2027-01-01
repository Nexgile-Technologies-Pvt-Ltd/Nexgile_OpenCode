/** A field that proposes what fits while somebody types (CMP-4): entries of the map, or tables of a source. Whoever has the list searches it, so that it works for any size. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { INPUT } from '../../studio/ontology/questions/form-parts'

const SETTLES_MS = 200

type Found<T> = { of: string; items: readonly T[] } | 'failed' | null

/** What there is for these words. Null while it is on its way. */
function useFound<T>(find: (words: string, signal: AbortSignal) => Promise<readonly T[]>, words: string, isOpen: boolean): Found<T> {
  const [found, setFound] = useState<Found<T>>(null)
  useEffect(() => {
    if (!isOpen) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      find(words, stop.signal).then(
        (items) => { if (!stop.signal.aborted) setFound({ of: words, items }) },
        () => { if (!stop.signal.aborted) setFound('failed') },
      )
    }, SETTLES_MS)
    return () => { stop.abort(); clearTimeout(timer) }
  }, [find, words, isOpen])
  return found === 'failed' || found === null || found.of === words ? found : null
}

export interface ComboProps<T> {
  id: string
  /** Of the list, and of the field where no label stands beside it. */
  label: string
  placeholder: string
  /** That nothing fits. */
  none: string
  /** The ids of what is said about the field. */
  describedBy?: string | undefined
  /** What is chosen, as people read it. */
  value: string
  /** Its id, for who looks at the page with a program. */
  picked: string
  disabled: boolean
  isWrong?: boolean | undefined
  /** One function for as long as it searches in the same place. */
  find(words: string, signal: AbortSignal): Promise<readonly T[]>
  keyOf(item: T): string
  optionOf(item: T): ReactNode
  /** Null: the field was emptied. */
  onChoose(item: T | null): void
}

export function Combo<T>({ id, label, placeholder, none, describedBy, value, picked, disabled, isWrong, find, keyOf, optionOf, onChoose }: ComboProps<T>) {
  const { t } = useTranslation()
  /** What somebody is typing. Null: the field shows what is chosen. */
  const [typed, setTyped] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [active, setActive] = useState(0)
  const found = useFound(find, (typed ?? '').trim(), isOpen)
  const items = found === null || found === 'failed' ? [] : found.items
  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, isOpen, active)
  const close = () => { setIsOpen(false); setTyped(null); setActive(0) }
  const choose = (item: T) => { onChoose(item); close() }

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setIsOpen(true)
      if (isOpen && items.length > 0) setActive((now) => (now + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if (event.key === 'Enter' && isOpen) {
      // the press chooses, and does not send the form
      event.preventDefault()
      if (items[active]) choose(items[active])
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }
  return (
    <>
      <div className="relative min-w-0">
        <input
          id={id} type="text" role="combobox" dir="auto" enterKeyHint="done" autoComplete="off" spellCheck={false} aria-autocomplete="list" aria-expanded={isOpen} aria-controls={`${id}-list`} aria-activedescendant={isOpen && items[active] ? `${id}-${active}` : undefined}
          aria-describedby={describedBy} aria-invalid={isWrong || undefined} disabled={disabled} placeholder={placeholder} value={typed ?? value} className={INPUT} data-entry-picked={picked}
          onChange={({ target }) => { setTyped(target.value); setIsOpen(true); setActive(0); if (target.value === '') onChoose(null) }}
          onClick={() => setIsOpen(true)} onKeyDown={onKey} onBlur={close}
        />
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} hidden={!isOpen || items.length === 0} className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small">
          {items.map((item, index) => (
            <li
              key={index} id={`${id}-${index}`} role="option" aria-selected={index === active} dir="auto" className={`cursor-pointer px-3 py-1.5 text-label-sm wrap-anywhere ${index === active ? 'bg-fill-selected' : 'hover:bg-fill-hover'}`} data-entry-option={keyOf(item)}
              // the field keeps the focus: without it the list closes
              onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}
            >{optionOf(item)}</li>
          ))}
        </ul>
      </div>
      <p role="status" className="text-label-sm text-secondary empty:sr-only">{!isOpen ? '' : found === 'failed' ? t('companyMap.write.pickFailed') : found === null ? '' : items.length === 0 ? none : ''}</p>
    </>
  )
}
