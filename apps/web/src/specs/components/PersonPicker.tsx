/**
 * Pick one person of the organisation: a type-ahead of names (a combobox with a list box) and a button. The people come
 * from PLT-04's members list (`org-people.ts`); `exclude` leaves out those already on the list. It is no form of its own,
 * so it also works inside one: Enter picks the highlighted person, and pressed again adds them. `PersonToList` puts the
 * person on the list of a form as soon as they are picked, and `PersonInput` is the type-ahead alone, for a form that
 * keeps the chosen person itself (SGN-9).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { Member } from '@nexgile/platform-client'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { SecondaryButton } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { matchPeople, nobodyToChoose, personLabel, type OrgPeople, type Pickable } from '../org-people'
import { orgMembersInvitePath } from '../paths'
import { canInviteToOrg } from '../permissions'
import { specsProblem } from '../specs-errors'
import { ShellLink, SpecsProblemNotice } from './parts'

export type PeopleLoad<P extends Pickable = Member> = { status: 'loading' } | { status: 'ready'; value: OrgPeople<P> } | { status: 'error'; error: unknown; /** Reads them again; without it the page has to be loaded again, and what was filled in is gone. */ again?(): void }

export function PersonPicker({ people, exclude, busy, label, addLabel, onAdd }: { people: PeopleLoad; exclude: ReadonlySet<string>; busy: boolean; label: string; addLabel: string; onAdd(person: Member): Promise<boolean> }) {
  const [chosen, setChosen] = useState<Member | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function submit() {
    if (!chosen || busy) return
    if (!(await onAdd(chosen))) return
    setChosen(null)
    input.current?.focus()
  }

  return (
    <PersonInput<Member> people={people} exclude={exclude} busy={busy} label={label} value={chosen} onChange={setChosen} onEnter={() => void submit()} inputRef={input}>
      <SecondaryButton onClick={() => void submit()} disabled={!chosen || busy} aria-disabled={!chosen || busy} className="h-9" data-person-add="">{addLabel}</SecondaryButton>
    </PersonInput>
  )
}

/**
 * For a list inside a form that has a Save of its own: who is picked is on the list at once. With a button of its own
 * beside the field, somebody who stood in the field and was not added yet got lost with Save, and nothing said so.
 */
export function PersonToList({ people, exclude, busy, label, onAdd }: { people: PeopleLoad; exclude: ReadonlySet<string>; busy: boolean; label: string; onAdd(person: Member): void }) {
  const [picked, setPicked] = useState<Member | null>(null)
  // empties the field for the next one
  useEffect(() => {
    if (picked) setPicked(null)
  }, [picked])
  // on the list with the press itself, not with a drawing after it: Save pressed at once would go without them
  const pick = (person: Member | null) => {
    setPicked(person)
    if (person) onAdd(person)
  }
  return <PersonInput<Member> people={people} exclude={exclude} busy={busy} label={label} value={picked} onChange={pick} />
}

export interface PersonInputProps<P extends Pickable = Member> {
  people: PeopleLoad<P>
  exclude: ReadonlySet<string>
  busy: boolean
  label: string
  value: P | null
  onChange(person: P | null): void
  /** Every word that is typed, for a form in which an empty field has a meaning of its own. */
  onTyped?(words: string): void
  /** Enter while no list is open. */
  onEnter?(): void
  /** Whom can be found, under the field; left out: somebody in the organisation. */
  hint?: string
  /** What is said when nobody of them matches; left out: nobody in the organisation does. */
  noMatch?: string
  /** What is wrong with it, under the field. */
  problem?: string
  inputRef?: RefObject<HTMLInputElement>
  /** A button beside the field. */
  children?: ReactNode
}

/** The type-ahead: `value` is the person chosen, null while something else is typed. */
export function PersonInput<P extends Pickable = Member>({ people, exclude, busy, label, value, onChange, onTyped, onEnter, hint, noMatch, problem, inputRef, children }: PersonInputProps<P>) {
  const { t } = useTranslation()
  const id = useId()
  const unnamed = t('specs.members.unnamed')
  const [query, setQuery] = useState(() => (value ? personLabel(value, unnamed) : ''))
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const matches = useMemo(() => matchPeople<P>(people.status === 'ready' ? people.value.people : [], exclude, query), [people, exclude, query])
  const nobody = people.status === 'ready' && value === null ? nobodyToChoose(people.value, exclude) : null
  const searching = query.trim() !== '' && value === null
  const expanded = open && searching
  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, expanded, active)
  const activeId = expanded && matches.shown[active] ? `${id}-option-${matches.shown[active]!.userId}` : undefined

  // Enter pressed before the people were read picks the first match as soon as they are there
  const isWanted = useRef(false)
  const first = expanded ? matches.shown[0] : undefined
  useEffect(() => {
    if (people.status === 'loading' || !isWanted.current) return
    isWanted.current = false
    if (first) choose(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when they have been read
  }, [people.status])

  // a value taken away from outside (it was added) empties the field
  const [was, setWas] = useState(value)
  if (was !== value) {
    setWas(value)
    if (value) setQuery(personLabel(value, unnamed))
    else if (!open) setQuery('')
  }

  function choose(person: P) {
    onChange(person)
    setOpen(false)
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const count = matches.shown.length
      if (count > 0) setActive(index => (event.key === 'ArrowDown' ? Math.min(count - 1, index + 1) : Math.max(0, index - 1)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const person = matches.shown[active]
      if (!expanded) onEnter?.()
      else if (person) choose(person)
      else isWanted.current = people.status === 'loading'
    } else if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div className="flex flex-col gap-1.5" data-person-picker="">
      <label htmlFor={`${id}-person`} className="text-label-sm font-medium">{label}</label>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <div className="relative min-w-0 flex-1 basis-40">
          <input
            ref={inputRef}
            id={`${id}-person`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={`${id}-listbox`}
            aria-activedescendant={activeId}
            aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
            aria-invalid={problem ? true : undefined}
            autoComplete="off"
            spellCheck={false}
            value={query}
            readOnly={busy}
            // can be typed in while the people are read: a dialog that opens then puts the focus here, not in the next field
            disabled={people.status === 'error'}
            onChange={(event) => {
              isWanted.current = false
              setQuery(event.target.value)
              onTyped?.(event.target.value)
              setOpen(true)
              setActive(0)
              if (value) onChange(null)
            }}
            enterKeyHint="done"
            onKeyDown={onKey}
            // another name takes the place of the one that is chosen
            onFocus={(event) => { if (value) event.currentTarget.select() }}
            onBlur={() => setOpen(false)}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-person-input=""
          />
          <ul
            ref={list}
            id={`${id}-listbox`}
            role="listbox"
            aria-label={t('specs.members.matches')}
            hidden={!expanded || matches.shown.length === 0}
            className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small"
          >
            {matches.shown.map((person, index) => (
              <li
                key={person.userId}
                id={`${id}-option-${person.userId}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
                className={`cursor-pointer px-3 py-1.5 text-label-sm wrap-anywhere ${index === active ? 'bg-foreground/[0.08]' : ''}`}
                data-person-option={person.userId}
              >
                <span className="font-medium">{personLabel(person, unnamed)}</span>
                {person.email && person.displayName && <span className="text-foreground/70"> · {person.email}</span>}
              </li>
            ))}
          </ul>
        </div>
        {children}
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70" data-answer-waits={people.status === 'loading' ? '' : undefined}>
        {people.status === 'loading' ? t('specs.members.peopleLoading') : people.status === 'error' ? t(people.again ? 'specs.members.peopleNotRead' : 'specs.members.peopleFailed') : nobody ? <NobodyToChoose why={nobody} hint={hint} /> : (hint ?? t('specs.members.personHint'))}
      </p>
      <p aria-live="polite" className="text-label-sm text-foreground/70 empty:sr-only" data-person-matches="">
        {/* It stays when the field is left: a line that went away then moved the button under the pointer, and the press was lost */}
        {people.status !== 'ready' ? '' : searching && matches.leftOut ? t('specs.members.notHere', { name: personLabel(matches.leftOut, unnamed) }) : searching && matches.shown.length === 0 ? (noMatch ?? t('specs.members.noMatch')) : searching && matches.more ? t('specs.members.typeMore') : ''}
      </p>
      {people.status === 'ready' && people.value.truncated && <p className="text-label-sm text-foreground/70">{t('specs.members.truncated')}</p>}
      {people.status === 'error' && <SpecsProblemNotice problem={specsProblem(people.error)} />}
      {people.status === 'error' && people.again && <SecondaryButton className="self-start" onClick={people.again} data-people-again="">{t('web.shell.retry')}</SecondaryButton>}
    </div>
  )
}

/** In place of "Type a name": nobody is left whose name could be typed. `hint`: the list is not that of the whole organisation. */
export function NobodyToChoose({ why, hint, noLink = false }: { why: 'alone' | 'all'; hint?: string | undefined; /** The way to invite somebody stands beside it already. */ noLink?: boolean }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  return (
    <span data-person-nobody={why}>
      {hint ? `${t('specs.members.nobodyToChoose')} ${hint}` : t(why === 'alone' ? 'specs.members.nobodyElse' : 'specs.members.nobodyLeft')}
      {why === 'alone' && !hint && !noLink && org && !org.personal && canInviteToOrg(org) && (
        <> <ShellLink href={orgMembersInvitePath(org.slug)} className="font-medium text-accent underline underline-offset-4">{t('specs.members.inviteFirst')}</ShellLink></>
      )}
    </span>
  )
}
