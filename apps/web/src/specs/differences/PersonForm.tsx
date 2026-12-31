/**
 * DFT-3, DFT-5: choosing one person who may answer in a project, with a few words for them where that helps: "Somebody else must say", giving
 * a difference to somebody else, and who looks after a page. Escape is Cancel.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, invalidPaths } from '../../shell/errors'
import { PersonInput } from '../components/PersonPicker'
import { SPECS_AREA, SPECS_LABEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { personLabel, type Pickable } from '../org-people'
import { useProjectPeople, type ProjectPerson } from '../project-people'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const PRESS = 'min-h-9 min-w-0 max-w-full text-center wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'

export function Spinner() {
  const { t } = useTranslation()
  return (
    <>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      <span role="status" className="sr-only">{t('specs.pieces.waiting')}</span>
    </>
  )
}

export const WORDS_MAX = 1000
/** Those who may answer, without those who only have a part of the project: they may not see every side. */
const choicesOf = (people: readonly ProjectPerson[]): Pickable[] => people.filter((p) => !p.onPart).map(({ userId, displayName }) => ({ userId, displayName, email: null }))

/** Why a choice of a person was refused: who was chosen may not answer any more, as the page that shows them is not the newest. */
export function personProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'validation_failed' && invalidPaths(error).includes('userId')) return { key: 'specs.differences.person.mayNot' }
  return specsProblem(error)
}

export interface PersonFormProps {
  client: SpecsClient
  orgId: string
  project: { id: string; guest?: boolean | undefined }
  label: string
  /** Who cannot be chosen: they have it already. */
  without: ReadonlyArray<string | null>
  /** The label of the few words; left out: there are none. */
  words?: string
  /** What the words say before anybody wrote. */
  draft?: string
  /** Whom the server proposes. */
  first?: string | null
  /** What the button says, with the name of the person who is chosen. */
  press(name: string | null): string
  isBusy: boolean
  isLocked: boolean
  /** Another way, beside Cancel. */
  children?: ReactNode
  onCancel(): void
  onPress(userId: string, words: string): Promise<void>
}

export function PersonForm({ client, orgId, project, label, without, words, draft = '', first = null, press, isBusy, isLocked, children, onCancel, onPress }: PersonFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { assignees, isRead } = useProjectPeople(client, orgId, { id: project.id, guest: project.guest as never })
  /** Undefined until somebody was chosen, or taken out: until then it is the one that is proposed. */
  const [chosen, setPerson] = useState<Pickable | null | undefined>(undefined)
  const [text, setText] = useState(draft)
  const [isTried, setTried] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    // with its buttons, which can stand below the edge of the page
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const left = new Set(without.filter((one): one is string => one !== null))
  const choices = choicesOf(assignees)
  const person = chosen === undefined ? (choices.find((p) => p.userId === first && !left.has(p.userId)) ?? null) : chosen
  const isNobody = isRead === true && choices.every((p) => left.has(p.userId))
  const send = () => {
    setTried(true)
    if (!person) return field.current?.focus()
    void onPress(person.userId, text.trim())
  }
  return (
    <form
      ref={form}
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isLocked) send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }}
      data-difference-person-form=""
    >
      <PersonInput<Pickable>
        people={isRead ? { status: 'ready', value: { people: choices, truncated: false } } : { status: 'loading' }}
        exclude={left}
        hint={t(isNobody ? 'specs.differences.person.nobody' : 'specs.differences.person.hint')}
        noMatch={t('specs.differences.person.noMatch')}
        busy={isBusy}
        label={label}
        value={person}
        onChange={setPerson}
        onEnter={send}
        inputRef={field}
        {...(isTried && !person ? { problem: t('specs.differences.person.choose') } : {})}
      />
      {words && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-words`} className={SPECS_LABEL}>{words}</label>
          <textarea id={`${id}-words`} rows={4} maxLength={WORDS_MAX} value={text} readOnly={isBusy} onChange={(event) => setText(event.target.value)} className={SPECS_AREA} data-difference-words="" />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className={PRESS} disabled={isLocked} aria-busy={isBusy || undefined} data-difference-person-send="">
          {isBusy && <Spinner />}
          {press(person ? personLabel(person, t('specs.members.unnamed')) : null)}
        </PrimaryButton>
        <SecondaryButton className={PRESS} disabled={isBusy} onClick={onCancel} data-difference-cancel="">{t('specs.differences.cancel')}</SecondaryButton>
        {children}
      </div>
    </form>
  )
}
