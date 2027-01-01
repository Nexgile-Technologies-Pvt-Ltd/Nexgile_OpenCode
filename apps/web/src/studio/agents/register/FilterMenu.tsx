/**
 * One filter of the list: a button that says what is chosen, and a list to choose one from (LIB-1). A long list has a field that finds in it.
 * The focus stays on the field or on the list while the arrow keys go through the choices, and goes back to the button when it closes.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown } from 'lucide-react'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { formatNumber } from '../../../format'
import { holdsWords } from '../../../shell/find-words'

export interface Option {
  key: string
  label: string
  /** Left out: nobody counted. */
  count?: number
}

/** A longer list has a field to find in it. */
const FEW = 8
/** Between the list and the edge of the window, in pixels. */
const EDGE = 12

export interface FilterMenuProps {
  name: string
  label: string
  options: readonly Option[]
  /** The key of what is chosen. Undefined: everything. */
  now: string | undefined
  onChoose(key: string | undefined): void
  /** So many choices are given out at most. With so many here, the list says that some can be missing: whoever finds nothing in it else believes that it is not there. */
  most?: number
}

export const MostChoices = ({ options, most }: { options: readonly Option[]; most: number | undefined }) => {
  const { t } = useTranslation()
  return most !== undefined && options.length >= most ? <p className="border-t border-border px-3 py-2 text-label-sm text-secondary" data-most-choices={most}>{t('studio.registry.filter.most', { count: most, number: formatNumber(most) })}</p> : null
}

export function FilterMenu({ name, label, options, now, onChoose, most }: FilterMenuProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const chosen = now === undefined ? undefined : options.find(({ key }) => key === now)?.label ?? t('studio.registry.filter.gone')
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  return (
    <div
      className="relative min-w-0 max-w-full" data-registry-filter={name}
      onBlur={({ currentTarget, relatedTarget }) => { if (isOpen && relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) setOpen(false) }}
    >
      <button
        ref={button} type="button" aria-haspopup="listbox" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-list` : undefined}
        onClick={() => setOpen(!isOpen)}
        onKeyDown={(event) => { if (event.key === 'ArrowDown' && !isOpen) { event.preventDefault(); setOpen(true) } }}
        className={`inline-flex min-h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10 ${chosen === undefined ? 'border-border bg-raised' : 'border-accent bg-accent-tint text-accent'}`}
      >
        <span dir="auto" className="min-w-0 truncate">{chosen === undefined ? label : t('studio.registry.filter.chosen', { label, chosen })}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {isOpen && <Choices id={id} label={label} options={options} now={now} most={most} onClose={close} onOutside={() => setOpen(false)} onChoose={(key) => { close(); if (key !== now) onChoose(key) }} />}
    </div>
  )
}

function Choices({ id, label, options, now, most, onChoose, onClose, onOutside }: Omit<FilterMenuProps, 'name'> & { id: string; onClose(): void; onOutside(): void }) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [words, setWords] = useState('')
  const isLong = options.length > FEW
  const shown: ReadonlyArray<Option | null> = [...(words.trim() === '' ? [null] : []), ...options.filter((option) => holdsWords(words, option.label))]
  const first = Math.max(0, shown.findIndex((option) => option?.key === now))
  const [moved, setAt] = useChosenIndex(words)
  const [hasMoved, setMoved] = useState(false)
  const at = Math.min(hasMoved || words !== '' ? moved : first, Math.max(0, shown.length - 1))
  const optionId = (index: number) => `${id}-option-${index}`
  const go = (to: number) => {
    setMoved(true)
    setAt(Math.max(0, Math.min(shown.length - 1, to)))
  }

  useListRoom(panel, true)
  useLayoutEffect(() => {
    const box = panel.current
    if (!box) return
    // The list begins at its button, and moves to the side when there is no room for it
    const put = () => {
      box.style.translate = '0px'
      const { left, right } = box.getBoundingClientRect()
      const width = document.documentElement.clientWidth
      const by = right > width - EDGE ? Math.max(width - EDGE - right, EDGE - left) : Math.max(0, EDGE - left)
      box.style.translate = `${by}px`
    }
    put()
    ;(box.querySelector<HTMLElement>('input') ?? list.current)?.focus({ preventScroll: true })
    window.addEventListener('resize', put)
    return () => window.removeEventListener('resize', put)
  }, [])
  useEffect(() => {
    list.current?.querySelector(`[id="${CSS.escape(optionId(at))}"]`)?.scrollIntoView({ block: 'nearest' })
  })
  const outside = useRef(onOutside)
  outside.current = onOutside
  useEffect(() => {
    const onDown = ({ target }: PointerEvent) => {
      if (target instanceof Node && !panel.current?.parentElement?.contains(target)) outside.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])

  const onKey = (event: KeyboardEvent) => {
    const act = ({
      ArrowDown: () => go(at + 1), ArrowUp: () => go(at - 1), PageDown: () => go(at + FEW), PageUp: () => go(at - FEW),
      // in the field they are the keys for the words
      ...(!isLong && { Home: () => go(0), End: () => go(shown.length - 1), ' ': () => take(at) }),
      Enter: () => take(at), Escape: onClose,
    } as Record<string, (() => void) | undefined>)[event.key]
    if (!act) return
    event.preventDefault()
    event.stopPropagation()
    act()
  }
  const take = (index: number) => {
    if (index < shown.length) onChoose(shown[index]?.key)
  }
  const active = shown.length > 0 ? optionId(at) : undefined
  return (
    <div ref={panel} className="absolute start-0 top-full z-30 mt-1 flex max-h-[min(24rem,60vh)] w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-lg border border-border bg-background shadow-modal-small" data-registry-choices="">
      {isLong && (
        <div className="border-b border-border p-2">
          <input
            type="text" role="combobox" aria-label={t('studio.registry.filter.find', { label })} aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`} aria-activedescendant={active}
            autoComplete="off" spellCheck={false} dir="auto" value={words} placeholder={t('studio.registry.filter.placeholder')} onChange={(event) => setWords(event.target.value)} enterKeyHint="search" onKeyDown={onKey}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
      )}
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} tabIndex={isLong ? -1 : 0} aria-activedescendant={isLong ? undefined : active} onKeyDown={isLong ? undefined : onKey} className="min-h-0 flex-1 overflow-y-auto py-1 outline-none">
        {shown.map((option, index) => (
          <li
            key={option?.key ?? ''} id={optionId(index)} role="option" aria-selected={option?.key === now} data-choice={option?.key ?? 'all'}
            onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => take(index)} onPointerMove={() => { if (index !== at) go(index) }}
            className={`flex cursor-pointer items-start gap-2 px-3 py-1.5 text-label-sm max-sm:py-2.5 ${index === at ? 'bg-accent-tint text-accent' : ''}`}
          >
            <Check aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${option?.key === now ? '' : 'invisible'}`} />
            <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{option?.label ?? t('studio.registry.filter.all')}</span>
            {option?.count !== undefined && <span className="shrink-0 text-secondary tabular-nums">{formatNumber(option.count)}</span>}
          </li>
        ))}
      </ul>
      <p role="status" className="px-3 text-label-sm text-secondary not-empty:py-2">{shown.length === 0 ? t('studio.registry.filter.none') : ''}</p>
      <MostChoices options={options} most={most} />
    </div>
  )
}
