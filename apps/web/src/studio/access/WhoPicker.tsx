/**
 * Finds a person or a group by a few letters (ORG-1): a combobox whose list the service gives. `chosen` is who was picked, null while something
 * else is typed. Enter in the open list picks, and in the closed one goes on to the form around it.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { User, Users } from 'lucide-react'
import { STUDIO_ACCESS_LIMITS as L, type StudioAccessWho } from '@nexgile/platform-client'
import { useRead } from '../changes/use-read'
import { FIELD } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { aboutWho, nameOfWho } from './access-words'

export interface Found {
  /** `there`: why they cannot be picked, because they stand on the list already. */
  found: ReadonlyArray<{ who: StudioAccessWho; there: string | null }>
  /** More fit than are here. */
  more: boolean
}

export interface WhoPickerProps {
  label: string
  chosen: StudioAccessWho | null
  onChoose(who: StudioAccessWho | null): void
  /** Who fits these letters. Keep it with `useCallback`. */
  find(words: string, signal: AbortSignal): Promise<Found>
  disabled?: boolean
  field?: RefObject<HTMLInputElement>
  /** What is wrong with it. */
  problem?: string | null
}

/** The typing stops before the service is asked. */
const SETTLE_MS = 200

function useFound(find: WhoPickerProps['find'], words: string, isOpen: boolean) {
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setAsked(words.trim()), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [words])
  const [read, setRead] = useState<{ asked: string; run(signal: AbortSignal): Promise<Found> } | null>(null)
  useEffect(() => setRead(isOpen && asked !== '' ? { asked, run: (signal) => find(asked, signal) } : null), [find, asked, isOpen])
  const answer = useRead(read?.run ?? null)
  // what was found for other letters is not shown for these
  return { ...answer, value: read?.asked === words.trim() ? answer.value : null }
}

export function WhoPicker({ label, chosen, onChoose, find, disabled = false, field, problem = null }: WhoPickerProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const [active, setActive] = useState(0)
  const { value, error, reading, again } = useFound(find, words, isOpen)
  const found = value?.found ?? []
  const isShown = isOpen && chosen === null && words.trim() !== ''
  const options = isShown ? found : []
  const list = useRef<HTMLUListElement>(null)

  // Whoever was added leaves the field empty for the next one
  const [was, setWas] = useState(chosen)
  if (was !== chosen) {
    setWas(chosen)
    if (chosen === null && !isOpen) setWords('')
  }
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])

  const choose = ({ who, there }: Found['found'][number]) => {
    if (there !== null) return
    setWords(nameOfWho(who))
    setIsOpen(false)
    onChoose(who)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setIsOpen(true)
      setActive((now) => Math.min(Math.max(0, now + (event.key === 'ArrowDown' ? 1 : -1)), Math.max(0, options.length - 1)))
    } else if (event.key === 'Enter' && isShown) {
      // also while it still searches: the form must not go out without anybody
      event.preventDefault()
      const one = options[active]
      if (one) choose(one)
    } else if (event.key === 'Escape' && isShown) {
      event.preventDefault()
      event.stopPropagation()
      setIsOpen(false)
    }
  }
  const failed = isShown && error !== null ? studioProblem(error) : null
  const said = !isShown ? '' : failed ? '' : value === null ? (reading || error === null ? t('studio.access.find.searching') : '') : found.length === 0 ? t('studio.access.find.none') : value.more ? t('studio.access.find.more', { number: L.found }) : t('studio.access.find.found', { count: found.length })
  return (
    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1" data-who-picker="">
      <div className="relative min-w-0">
        <User aria-hidden="true" className="pointer-events-none absolute start-3 top-3 size-4 text-secondary" />
        <input
          ref={field} id={id} role="combobox" type="text" dir="auto" autoComplete="off" spellCheck={false} aria-label={label} placeholder={label} aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={`${id}-list`}
          aria-activedescendant={options[active] ? `${id}-${active}` : undefined} aria-invalid={problem !== null || undefined} aria-describedby={`${id}-said${problem === null ? '' : ` ${id}-problem`}`}
          value={words} maxLength={L.query} readOnly={disabled}
          onChange={(event) => { setWords(event.target.value); setIsOpen(true); setActive(0); if (chosen) onChoose(null) }}
          enterKeyHint="done"
          onKeyDown={onKey} onBlur={() => setIsOpen(false)} className={`${FIELD} h-10 w-full ps-9`} data-who=""
        />
        <ul
          ref={list} id={`${id}-list`} role="listbox" aria-label={t('studio.access.find.list')} hidden={options.length === 0}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-border bg-raised py-1 shadow-modal-small"
        >
          {options.map((one, index) => {
            const { who, there } = one
            const Icon = who.kind === 'person' ? User : Users
            return (
              <li
                key={`${who.kind} ${who.id}`} id={`${id}-${index}`} role="option" aria-selected={index === active} aria-disabled={there !== null || undefined} data-who-option={who.id}
                // the field keeps the focus
                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(one)} onMouseMove={() => setActive(index)}
                className={`flex min-w-0 cursor-pointer items-start gap-2 px-3 py-2 text-label-sm aria-disabled:cursor-default aria-disabled:text-secondary ${index === active ? 'bg-fill-hover' : ''}`}
              >
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                <span className="min-w-0 wrap-anywhere">
                  <bdi className="font-medium">{nameOfWho(who)}</bdi> <bdi className="text-secondary">{aboutWho(t, who)}</bdi>
                  {there !== null && <span className="block text-secondary">{there}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
      {problem !== null && <p id={`${id}-problem`} className="text-label-sm text-destructive" data-who-missing="">{problem}</p>}
      {/* On the page before its first words, so that a screen reader knows the place. While somebody was picked it says nothing */}
      <p id={`${id}-said`} role="status" className="text-label-sm text-secondary empty:sr-only" data-who-said="">{said}</p>
      {failed && !failed.silent && (
        <p className="text-label-sm text-destructive" data-who-failed="">
          {t(failed.key, failed.values)} <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={again} className="font-medium text-accent underline underline-offset-2">{t('common.retry')}</button>
        </p>
      )}
    </div>
  )
}
