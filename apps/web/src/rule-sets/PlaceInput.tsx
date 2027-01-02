/** One field for a workspace or a repository (CTL-6): what is typed is looked for in both, and what is chosen stays in the field until another one is. */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { RulePlaceCandidate } from '@nexgile/platform-client'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { useLoaded } from '../settings/components/use-loaded'
import { useSettled } from '../settings/components/use-settled'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { PLACE_ICONS } from './PlacesDialog'
import { PLACE_WORDS, type Words } from './words'

export type ChosenPlace = Pick<RulePlaceCandidate, 'id' | 'name'> & { kind: 'workspace' | 'repository' }
const SEARCH_MS = 250

export function PlaceInput({ orgId, words, value, onChange }: { orgId: string; words: Words; value: ChosenPlace | null; onChange(place: ChosenPlace | null): void }) {
  const { t } = words
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const asked = useSettled((typed ?? '').trim(), SEARCH_MS)
  const { state } = useLoaded(isOpen ? `rule-places-here:${orgId}:${asked}` : 'closed', async () => {
    if (!isOpen) return null
    const [workspaces, repositories] = await Promise.all((['workspace', 'repository'] as const).map((kind) => platform.call('ruleSets.candidates', { params: { orgId }, query: { kind, q: asked } })))
    return [...workspaces!.found, ...repositories!.found] as ChosenPlace[]
  })
  const before = useRef<ChosenPlace[]>([])
  if (state.status === 'ready' && state.data) before.current = state.data
  const found = before.current
  const chosen = found[active]
  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, isOpen, active)

  function choose(place: ChosenPlace) {
    onChange({ kind: place.kind, id: place.id, name: place.name })
    setTyped(null)
    setOpen(false)
  }
  function onKey(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (found.length > 0) setActive((at) => (event.key === 'ArrowDown' ? Math.min(found.length - 1, at + 1) : Math.max(0, at - 1)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (isOpen && chosen) choose(chosen)
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      event.stopPropagation()
      setTyped(null)
      setOpen(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-place`} className="text-label-sm font-medium">{t('web.settings.ruleSets.here.place')}</label>
      <div className="relative min-w-0">
        <input
          id={`${id}-place`}
          role="combobox"
          dir="auto"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          aria-activedescendant={isOpen && chosen ? `${id}-${chosen.id}` : undefined}
          autoComplete="off"
          enterKeyHint="done"
          spellCheck={false}
          placeholder={t('web.settings.ruleSets.here.placeHint')}
          value={typed ?? value?.name ?? ''}
          onChange={(event) => {
            setTyped(event.target.value)
            setOpen(true)
            setActive(0)
            // An empty field is the organisation as a whole
            if (event.target.value === '' && value) onChange(null)
          }}
          onClick={() => setOpen(true)}
          onBlur={() => { setOpen(false); setTyped(null) }}
          onKeyDown={onKey}
          className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none placeholder:text-tertiary focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11"
          data-rule-here-place={value?.id ?? ''}
        />
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={t('web.settings.ruleSets.here.place')} hidden={!isOpen || found.length === 0} className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small">
          {found.map((place, at) => {
            const Icon = PLACE_ICONS[place.kind]
            return (
              <li
                key={`${place.kind}:${place.id}`}
                id={`${id}-${place.id}`}
                role="option"
                aria-selected={at === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(place)}
                className={`flex min-h-9 cursor-pointer items-center gap-2 px-3 py-1.5 text-label-sm max-sm:min-h-11 ${at === active ? 'bg-foreground/[0.08]' : ''}`}
                data-rule-here-option={`${place.kind}:${place.id}`}
              >
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-tertiary" />
                <span className="min-w-0 wrap-anywhere" {...nameProps(place.name, 120)} />
                <span className="ms-auto shrink-0 text-caption text-secondary">{t(PLACE_WORDS[place.kind].one)}</span>
              </li>
            )
          })}
        </ul>
      </div>
      <p aria-live="polite" className="text-label-sm text-secondary empty:hidden">{isOpen && state.status === 'ready' && found.length === 0 ? t('web.settings.ruleSets.give.notFound') : ''}</p>
    </div>
  )
}
