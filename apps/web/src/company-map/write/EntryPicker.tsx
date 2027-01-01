/** Chooses an entry of the map by its name while somebody types (CMP-4). The service searches, so that it works in a map of any size. */
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { entryName, kindWord } from '../../studio/ontology/entry-words'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapItem, MapKey, MapKind } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { keyText } from '../../studio/ontology/place'
import { INPUT } from '../../studio/ontology/questions/form-parts'
import { ALL, type CompanyFilters } from '../place'

const SHOWN = 20
/** The service finds words anywhere in an entry, the riskiest first. Of so many the ones with the word in their name come first here. */
const LOOKED_AT = 50
const SETTLES_MS = 200

type Found = { of: string; items: MapItem[] } | 'failed' | null

/** 0: it is called that, or begins with it. Then the word is somewhere in its name, then in its id, and then somewhere else in the entry. */
function rankOf(item: MapItem, words: string): number {
  const [name, id, wanted] = [entryName(item).toLowerCase(), item.id.toLowerCase(), words.toLowerCase()]
  return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : id.includes(wanted) ? 2 : 3
}

/** What the map has for these words. Null while it is on its way. */
function useFound(calls: Pick<MapCalls<CompanyFilters>, 'list'>, kinds: readonly MapKind[], words: string, isOpen: boolean): Found {
  const [found, setFound] = useState<Found>(null)
  const wanted = `${kinds.join(' ')}\n${words}`
  useEffect(() => {
    if (!isOpen) return
    let isHere = true
    const timer = setTimeout(() => {
      const [names, search] = wanted.split('\n') as [string, string]
      Promise.all(names.split(' ').map((kind) => calls.list({ ...ALL, kind: kind as MapKind, search }, { limit: LOOKED_AT }))).then(
        (lists) => { if (isHere) setFound({ of: wanted, items: lists.flatMap(({ entries }) => entries).filter(({ state }) => state !== 'removed').map((item) => ({ item, rank: rankOf(item, search) })).sort((one, other) => one.rank - other.rank).slice(0, SHOWN).map(({ item }) => item) }) },
        () => { if (isHere) setFound('failed') },
      )
    }, SETTLES_MS)
    return () => { isHere = false; clearTimeout(timer) }
  }, [calls, wanted, isOpen])
  return found === 'failed' || found === null || found.of === wanted ? found : null
}

export interface EntryComboProps {
  id: string
  /** Of the list, and of the field where no label stands beside it. */
  label: string
  /** The ids of what is said about the field. */
  describedBy?: string | undefined
  kinds: readonly MapKind[]
  value: MapKey | null
  /** What the chosen entry is called, where the page knows it. */
  title: string | null
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  disabled: boolean
  isWrong?: boolean | undefined
  /** `item`: the chosen entry as the list has it. */
  onChange(key: MapKey | null, title: string, item?: MapItem): void
}

/** The field alone, for a place that has a label already. */
export function EntryCombo({ id, label, describedBy, kinds, value, title, calls, disabled, isWrong, onChange }: EntryComboProps) {
  const t = useMapText()
  const chosen = value === null ? '' : (title ?? value.id)
  /** What somebody is typing. Null: the field shows what is chosen. */
  const [typed, setTyped] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [active, setActive] = useState(0)
  const found = useFound(calls, kinds, (typed ?? '').trim(), isOpen)
  const items = found === null || found === 'failed' ? [] : found.items
  const close = () => { setIsOpen(false); setTyped(null); setActive(0) }
  const choose = (item: MapItem) => { onChange({ kind: item.kind, id: item.id }, entryName(item), item); close() }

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
          aria-describedby={describedBy} aria-invalid={isWrong || undefined} disabled={disabled} placeholder={t('companyMap.write.pick')} value={typed ?? chosen} className={INPUT} data-entry-picked={value?.id ?? ''}
          onChange={({ target }) => { setTyped(target.value); setIsOpen(true); setActive(0); if (target.value === '') onChange(null, '') }}
          onClick={() => setIsOpen(true)} onKeyDown={onKey} onBlur={close}
        />
        <ul id={`${id}-list`} role="listbox" aria-label={label} hidden={!isOpen || items.length === 0} className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small">
          {items.map((item, index) => (
            <li
              key={keyText(item)} id={`${id}-${index}`} role="option" aria-selected={index === active} dir="auto" className={`cursor-pointer px-3 py-1.5 text-label-sm wrap-anywhere ${index === active ? 'bg-fill-selected' : 'hover:bg-fill-hover'}`} data-entry-option={item.id}
              // before the field loses the focus, which closes the list
              onMouseDown={(event) => { event.preventDefault(); choose(item) }}
            ><span className="font-medium">{entryName(item)}</span> <span className="text-secondary">{kinds.length > 1 ? kindWord(t, item.kind) : item.id}</span></li>
          ))}
        </ul>
      </div>
      <p role="status" className="text-label-sm text-secondary empty:sr-only">{!isOpen ? '' : found === 'failed' ? t('companyMap.write.pickFailed') : found === null ? '' : items.length === 0 ? t('companyMap.write.pickNone') : ''}</p>
    </>
  )
}

export interface EntryPickerProps extends Omit<EntryComboProps, 'id' | 'describedBy'> {
  name: string
  hint?: string
}

export function EntryPicker({ name, hint, ...combo }: EntryPickerProps) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-entry-picker={name}>
      <label htmlFor={id} className={LABEL}>{combo.label}</label>
      <EntryCombo {...combo} id={id} describedBy={hint && `${id}-hint`} />
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
    </div>
  )
}
