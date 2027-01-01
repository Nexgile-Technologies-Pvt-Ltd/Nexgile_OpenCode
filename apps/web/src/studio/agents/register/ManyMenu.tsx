/**
 * The list under a filter from which a person chooses one word or several (BLD-3). The focus stays on the field or on the list while the arrow keys
 * go through the words. Enter takes one or lets it go, and the list stays open; Escape closes it.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { formatNumber } from '../../../format'
import { holdsWords } from '../../../shell/find-words'
import { MostChoices, type Option } from './FilterMenu'
import { PANEL, usePanel } from './panel'

/** A longer list has a field to find in it. */
const FEW = 8

export interface ManyMenuProps {
  id: string
  label: string
  options: readonly Option[]
  /** The keys of what is chosen. Null: the first press takes one, and that is all. */
  chosen: ReadonlySet<string> | null
  onTake(key: string): void
  onClose(): void
  onOutside(): void
  /** Somebody else finds the words, such as the service. Without it the list looks for them itself. */
  find?: { words: string; onWords(words: string): void; isReading: boolean }
  /** What stands above the list, such as the two ends of a time. */
  children?: ReactNode
  foot?: ReactNode
  /** As in `FilterMenu`. */
  most?: number
}

export function ManyMenu({ id, label, options, chosen, onTake, onClose, onOutside, find, children, foot, most }: ManyMenuProps) {
  const { t } = useTranslation()
  const list = useRef<HTMLUListElement>(null)
  const panel = usePanel(onOutside, (box) => box.querySelector<HTMLElement>('input') ?? list.current)
  const [own, setOwn] = useState('')
  const isLong = find !== undefined || options.length > FEW
  // A list that gets shorter while somebody looks keeps its field
  const hasField = useRef(isLong)
  hasField.current ||= isLong
  const words = find?.words ?? own
  const shown = find ? options : options.filter((option) => holdsWords(own, option.label))
  const [moved, setAt] = useChosenIndex(words)
  const at = Math.min(moved, Math.max(0, shown.length - 1))
  const optionId = (index: number) => `${id}-option-${index}`
  const go = (to: number) => setAt(Math.max(0, Math.min(shown.length - 1, to)))
  useEffect(() => {
    list.current?.querySelector(`[id="${CSS.escape(optionId(at))}"]`)?.scrollIntoView({ block: 'nearest' })
  })
  const take = (index: number) => {
    const option = shown[index]
    if (option) onTake(option.key)
  }
  const onKey = (event: KeyboardEvent) => {
    const act = ({
      ArrowDown: () => go(at + 1), ArrowUp: () => go(at - 1), PageDown: () => go(at + FEW), PageUp: () => go(at - FEW),
      // in the field they are the keys for the words
      ...(!hasField.current && { Home: () => go(0), End: () => go(shown.length - 1), ' ': () => take(at) }),
      Enter: () => take(at),
    } as Record<string, (() => void) | undefined>)[event.key]
    if (!act) return
    event.preventDefault()
    event.stopPropagation()
    act()
  }
  const active = shown.length > 0 ? optionId(at) : undefined
  return (
    <div ref={panel} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }} className={PANEL} data-registry-choices="">
      {children}
      {hasField.current && (
        <div className="border-b border-border p-2">
          <input
            type="text" role="combobox" aria-label={t('studio.registry.filter.find', { label })} aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`} aria-activedescendant={active}
            autoComplete="off" spellCheck={false} dir="auto" value={words} placeholder={t('studio.registry.filter.placeholder')} maxLength={200} onChange={({ target }) => (find ? find.onWords(target.value) : setOwn(target.value))} enterKeyHint="search" onKeyDown={onKey}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-filter-find=""
          />
        </div>
      )}
      <ul
        ref={list} id={`${id}-list`} role="listbox" aria-label={label} aria-multiselectable={chosen ? true : undefined} aria-busy={find?.isReading || undefined} tabIndex={hasField.current ? -1 : 0} aria-activedescendant={hasField.current ? undefined : active}
        onKeyDown={hasField.current ? undefined : onKey} className="min-h-0 flex-1 overflow-y-auto py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        {shown.map((option, index) => {
          const isTaken = chosen?.has(option.key) ?? false
          return (
            <li
              key={option.key} id={optionId(index)} role="option" aria-selected={isTaken} data-choice={option.key}
              onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => take(index)} onPointerMove={() => { if (index !== at) go(index) }}
              className={`flex cursor-pointer items-start gap-2 px-3 py-1.5 text-label-sm max-sm:py-2.5 ${index === at ? 'bg-accent-tint text-accent' : ''}`}
            >
              {chosen && <span aria-hidden="true" className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-sm border ${isTaken ? 'border-accent bg-accent-solid text-on-accent' : 'border-[color:var(--border-control)]'}`}>{isTaken && <Check className="size-3" />}</span>}
              <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{option.label}</span>
              {option.count !== undefined && <span className="shrink-0 text-secondary tabular-nums">{formatNumber(option.count)}</span>}
            </li>
          )
        })}
      </ul>
      <p role="status" className="px-3 text-label-sm text-secondary not-empty:py-2">{shown.length > 0 ? '' : find?.isReading ? t('studio.registry.filter.reading') : t('studio.registry.filter.none')}</p>
      <MostChoices options={options} most={most} />
      {foot}
    </div>
  )
}
