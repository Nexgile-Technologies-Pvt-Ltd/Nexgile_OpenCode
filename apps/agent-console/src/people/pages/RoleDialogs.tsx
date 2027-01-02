/** Gives a person a role by hand, and takes one back. Both ask for a reason, which stands in the record of the area. */
import { useId, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { roleName } from '../words.ts'

export type Person = Pick<Answer<'people.list'>['people'][number], 'id' | 'name' | 'shownName' | 'roles'>
type Asked = Answer<'people.roles'>['roles'][number]

/** `reason` of the answer: what a person can do about it stands in the words. */
const REFUSED: Readonly<Record<string, TextKey>> = { last_administrator: 'access.take.last', from_settings: 'access.take.settings' }

function WhyNot({ failure: { error, since }, at, unsure }: { failure: Failure; at: number | null; unsure: TextKey }) {
  const { t } = useTexts()
  if (error === null) return <NoAnswer text={unsure} at={at} lost={{ since }} />
  const word = error instanceof ApiError && error.reason !== null && Object.hasOwn(REFUSED, error.reason) ? REFUSED[error.reason]! : null
  return word === null ? <ErrorNotice error={error} /> : <Notice kind="bad">{t(word)}</Notice>
}

interface DialogProps {
  area: string
  person: Person
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  /** What the page says then. */
  onDone(said: string): void
}

/** What the packages of the area ask people with this role for: whoever gives it sees what it decides. */
export function useAsks(): (role: Pick<Asked, 'asks'> | undefined) => string {
  const { t, language } = useTexts()
  const list = new Intl.ListFormat(language)
  return (role) => list.format((role?.asks ?? []).map(({ title, steps }) => t('access.roles.of', { title: visible(title), steps: list.format(steps.map(visible)) })))
}

export function GiveRole({ area, person, at, refresh, onDone }: DialogProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { data } = useAnswer('people.roles', { params: { area } })
  const asks = useAsks()
  const id = useId()
  const [role, setRole] = useState('')
  const [isMissing, setMissing] = useState(false)
  const name = visible(person.shownName)
  const byHand = (one: string): boolean => person.roles.some(({ role: has, source }) => has === one && source === 'hand')
  const free = (data?.roles ?? []).filter((one) => !byHand(one.role) && !one.isOfVisitors)
  const chosen = free.find((one) => one.role === role)
  const does = asks(chosen)
  return (
    <ReasonDialog
      label={t('access.give')}
      named={t('access.give.of', { name })}
      title={t('access.give.of', { name })}
      confirm={t('access.give.now')}
      confirmLook="main"
      reasonLabel={t('access.give.why')}
      isForm
      onOpen={() => {
        setRole('')
        setMissing(false)
      }}
      isReady={() => {
        setMissing(role === '')
        if (role === '') document.getElementById(id)?.querySelector('select')?.focus()
        return role !== ''
      }}
      send={(reason) => client('people.change_role', { params: { area, person: person.id }, body: { role, do: 'give', reason } })}
      failed={(failure) => <WhyNot failure={failure} at={at} unsure="access.give.unsure" />}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => byHand(role)}
      said={() => null}
      onDone={() => {
        onDone(t('access.give.done', { name, role: roleName(texts, role) }))
        void refresh()
      }}
    >
      <div id={id}>
        <Field field="role" label={t('access.role')} hint={does || undefined} error={isMissing ? t('access.role.missing') : null}>
          {(shared) => (
            <select {...shared} value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="">{t('inbox.field.choose')}</option>
              {free.map((one) => (
                <option key={one.role} value={one.role}>
                  {roleName(texts, one.role)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
    </ReasonDialog>
  )
}

/** A role of a person that was taken back, or whose answer got lost. */
export interface TakenRole {
  id: string
  person: Person
  role: string
}

interface TakeProps extends Omit<DialogProps, 'onDone'> {
  role: string
  /** Gets the focus: the button goes away with the role. */
  heading(): HTMLElement | null
  onTaken(one: TakenRole): void
  /** No answer came: the list says whether the person still has it. */
  onLost(one: TakenRole): void
}

export function TakeRole({ area, person, role, at, refresh, onTaken, onLost, heading }: TakeProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const values = { name: visible(person.shownName), role: roleName(texts, role) }
  const one: TakenRole = { id: `${person.id} ${role}`, person, role }
  return (
    <ReasonDialog
      label={t('access.take')}
      named={t('access.take.of', values)}
      title={t('access.take.title', values)}
      confirm={t('access.take.now')}
      confirmLook="danger"
      reasonLabel={t('access.give.why')}
      send={async (reason) => {
        try {
          await client('people.change_role', { params: { area, person: person.id }, body: { role, do: 'take', reason } })
        } catch (error) {
          if (failureOf(error) instanceof Lost) onLost(one)
          throw error
        }
      }}
      failed={(failure) => <WhyNot failure={failure} at={at} unsure="access.take.unsure" />}
      refresh={() => void refresh()}
      at={at}
      said={() => null}
      goesAway={heading}
      onDone={() => {
        onTaken(one)
        void refresh()
      }}
    >
      <p>{t('access.take.more')}</p>
    </ReasonDialog>
  )
}
