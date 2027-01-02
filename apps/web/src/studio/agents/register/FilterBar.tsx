/**
 * The filters above the list of all agents (BLD-3): each one says what it leaves, opens to change it and has a button that takes it away. "+ Filter"
 * offers those that are not there yet, the notes of the organisation among them. What is chosen holds at once and stands in the address.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Plus, X } from 'lucide-react'
import { endsOf, STUDIO_REGISTRY_LIMITS, type StudioRegistryList } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import { BetweenPanel } from './Between'
import { asksOf, chipsOf, flipped, withFilters, withoutChip, wordsOf, type ChipKey, type FilterName, type Filters } from './filters'
import { chipWords, filtersToAdd, labelOf, offerOf, optionsOf, wayOf } from './filter-words'
import { ManyMenu } from './ManyMenu'
import { NoteFilter } from './NoteFilter'

export interface FilterBarProps {
  client: StudioClient
  orgId: string
  said: StudioRegistryList
  filters: Filters
  onFilters(next: Filters): void
}

const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function FilterBar({ client, orgId, said, filters, onFilters }: FilterBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<ChipKey | 'add' | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  const buttons = useRef(new Map<ChipKey, HTMLButtonElement>())
  /** Where the focus goes after the next drawing: a filter that went away has no button any more. */
  const [next, setNext] = useState<ChipKey | 'add' | null>(null)
  useEffect(() => {
    if (next === null) return
    ;((next !== 'add' && buttons.current.get(next)) || add.current)?.focus()
    setNext(null)
  }, [next])
  const chips = chipsOf(filters, open === 'add' ? null : open)
  const close = (chip: ChipKey | 'add') => {
    setOpen(null)
    setNext(chip)
  }
  const outside = () => setOpen(null)
  const ask = (chip: ChipKey, asked: string[]) => onFilters(withFilters(filters, { note: [...wordsOf(withoutChip(filters, chip), 'note'), ...asked] }))

  const panel = (chip: ChipKey) => {
    const label = labelOf(t, chip, said)
    const shared = { label, onClose: () => close(chip), onOutside: outside }
    const way = wayOf(chip)
    if (way === 'days' || way === 'money') {
      const now = filters[chip as 'made']
      return <BetweenPanel {...shared} way={way} now={now === undefined ? [null, null] : endsOf(now)} onSet={([from, to]) => { onFilters(withFilters(filters, { [chip]: (from ?? to) === null ? undefined : `${from ?? ''}..${to ?? ''}` })); close(chip) }} />
    }
    if (way === 'note') {
      const offer = offerOf(said, chip)
      return offer && <NoteFilter {...shared} client={client} orgId={orgId} offer={offer} people={said.people} asked={asksOf(filters, chip)} onAsk={(asked) => ask(chip, asked)} />
    }
    const name = chip as FilterName
    return <ManyMenu {...shared} id={`${id}-${chip}`} options={optionsOf(t, chip, said, filters)} most={STUDIO_REGISTRY_LIMITS.choices} chosen={new Set(wordsOf(filters, name))} onTake={(key) => onFilters(flipped(filters, name, key))} />
  }

  return (
    <ul role="list" aria-label={t('studio.registry.filter.bar')} className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-sm:basis-full" data-registry-filters={chips.length}>
      {chips.map((chip) => {
        const words = chipWords(t, chip, filters, said)
        const isFlag = wayOf(chip) === 'flag'
        return (
          <li
            key={chip} className="relative min-w-0 max-w-full" data-registry-filter={chip}
            onBlur={({ currentTarget, relatedTarget }) => { if (open === chip && relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) setOpen(null) }}
          >
            <span className="inline-flex max-w-full min-w-0 items-stretch rounded-full bg-accent-tint text-label-sm font-medium text-accent">
              {isFlag ? <span className="min-w-0 truncate py-1.5 ps-3">{words}</span> : (
                <button
                  ref={(button) => { if (button) buttons.current.set(chip, button); else buttons.current.delete(chip) }} type="button" aria-haspopup={wayOf(chip) === 'list' || wayOf(chip) === 'note' ? 'listbox' : 'dialog'} aria-expanded={open === chip}
                  onClick={() => setOpen(open === chip ? null : chip)} onKeyDown={(event) => { if (event.key === 'ArrowDown' && open !== chip) { event.preventDefault(); setOpen(chip) } }}
                  className={`inline-flex min-h-8 min-w-0 items-center gap-1 rounded-s-full ps-3 pe-1 hover:bg-fill-hover max-sm:min-h-10 ${RING}`} data-filter-open=""
                >
                  <span dir="auto" className="min-w-0 truncate">{words}</span><ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
                </button>
              )}
              <button type="button" onClick={() => { setOpen(null); setNext('add'); onFilters(withoutChip(filters, chip)) }} aria-label={t('studio.registry.filter.take', { filter: words })} className={`inline-flex min-h-8 min-w-8 items-center justify-center rounded-e-full hover:bg-fill-hover max-sm:min-h-10 max-sm:min-w-10 ${RING}`} data-filter-take="">
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </span>
            {open === chip && panel(chip)}
          </li>
        )
      })}
      <li className="relative" onBlur={({ currentTarget, relatedTarget }) => { if (open === 'add' && relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) setOpen(null) }}>
        <button
          ref={add} type="button" aria-haspopup="listbox" aria-expanded={open === 'add'} onClick={() => setOpen(open === 'add' ? null : 'add')} onKeyDown={(event) => { if (event.key === 'ArrowDown' && open !== 'add') { event.preventDefault(); setOpen('add') } }}
          className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-background px-3 text-label-sm font-medium hover:bg-fill-hover max-sm:min-h-10 ${RING}`} data-filter-add=""
        >
          <Plus aria-hidden="true" className="size-3.5" />{t('studio.registry.filter.add')}
        </button>
        {open === 'add' && <ManyMenu id={`${id}-add`} label={t('studio.registry.filter.add')} options={filtersToAdd(t, said, filters, chips)} chosen={null} onTake={(key) => setOpen(key as ChipKey)} onClose={() => close('add')} onOutside={outside} />}
      </li>
    </ul>
  )
}
