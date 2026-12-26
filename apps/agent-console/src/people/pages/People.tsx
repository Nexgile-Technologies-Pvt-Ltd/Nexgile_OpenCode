/** Who has which role in the area, and for administrators the way to say that somebody has left. In a large area people are looked for by name. */
import { useId, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost, useLostRemoval } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { EVERYBODY, peopleQuery, type AskedPeople } from '../asked.ts'

type Person = Answer<'people.list'>['people'][number]

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }

export interface PeopleProps {
  area: AreaOfMe
  /** Who looks at the page: nobody says of themselves that they have left. */
  me: string
  asked: AskedPeople
  go(to: AskedPeople): void
}

export function People({ area, me, asked, go }: PeopleProps) {
  const { t, language } = useTexts()
  const known = useAnswer('people.list', { params: { area: area.id }, query: peopleQuery(asked) })
  const { data, refresh } = known
  const isAsked = asked.person + asked.role + asked.after !== ''
  const isLong = useIsLong(isAsked || data?.more === true)
  const heading = useRef<HTMLHeadingElement>(null)
  const [gone, setGone] = useState<{ name: string } | null>(null)
  const roleName = (role: string): string => (ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role)
  const isAdministrator = area.roles.includes('administrator')
  const isThere = ({ id }: Person): boolean => data?.people.some((one) => one.id === id) !== false
  const [onGone, onLost] = useLostRemoval(JSON.stringify(asked), known.at, isThere, ({ name }) => {
    setGone({ name })
    // its button is not there any more
    heading.current?.focus()
  })
  return (
    <section aria-labelledby="people" className="mb-8 max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="people" className="mb-2 text-label-lg font-semibold">
        {t('access.people')}
      </h2>
      <Said when={gone} className="mb-3 empty:hidden">
        {gone && <Notice kind="good">{t('access.hasLeft.done', { name: visible(gone.name) })}</Notice>}
      </Said>
      {isLong && (
        <ListForm values={{ person: asked.person, role: asked.role }} send={t('runs.list.find')} onSend={({ person = '', role = '' }) => go({ ...EVERYBODY, person, role })}>
          <ListField label={t('access.people.search')} className="min-w-0 flex-1 basis-64">
            <input name="person" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <ListField label={t('access.people.role')} className="basis-48">
            <select name="role" className={FIELD}>
              <option value="">{t('access.people.role.any')}</option>
              {[...new Set([...Object.keys(ROLE_NAMES), ...area.roles, ...(asked.role ? [asked.role] : [])])].map((role) => (
                <option key={role} value={role}>
                  {roleName(role)}
                </option>
              ))}
            </select>
          </ListField>
        </ListForm>
      )}
      <KnownPart known={known}>
        {data?.people.length === 0 && <Notice>{t('access.people.nobody')}</Notice>}
        <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
          {data?.people.map((person) => (
            <li key={person.id} className="px-4 py-3">
              <p className="font-medium break-words">{visible(person.name)}</p>
              {person.email && <p className="text-label break-all text-secondary">{person.email}</p>}
              <p className="text-label break-words">{person.roles.map(({ role, source }) => (source === 'group' ? t('access.roleFromGroup', { role: roleName(role) }) : roleName(role))).join(', ')}</p>
              {person.lastSeenAt && <p className="text-label text-secondary">{t('access.lastSeen', { at: momentIn(language, Date.parse(person.lastSeenAt)) })}</p>}
              {isAdministrator && person.id !== me && <HasLeft area={area.id} person={person} at={known.at} refresh={refresh} onGone={onGone} onLost={onLost} />}
            </li>
          ))}
        </ul>
        <ListPages
          label={t('access.people.pages')}
          back={asked.after ? { text: t('inbox.list.first'), go: () => go({ ...asked, after: '' }) } : null}
          on={data?.next ? { text: t('agents.list.more'), go: () => go({ ...asked, after: data.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}

interface HasLeftProps {
  area: string
  person: Person
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  onGone(person: Person): void
  /** No answer came: the list says whether the person is gone. */
  onLost(person: Person): void
}

function HasLeft({ area, person, at, refresh, onGone, onLost }: HasLeftProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const name = visible(person.name)
  const takeAway = async (): Promise<void> => {
    setState('sends')
    try {
      await client('people.has_left', { params: { area, person: person.id } })
    } catch (error) {
      // somebody else was faster: the roles are gone, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        const failure = failureOf(error)
        setState(failure)
        if (failure instanceof Lost) onLost(person)
        return void refresh()
      }
    }
    onGone(person)
    await refresh()
  }
  return (
    <div className="mt-2">
      {state === 'idle' ? (
        <Button
          autoFocus={wasAsked.current}
          aria-label={t('access.hasLeft.of', { name })}
          onClick={() => {
            wasAsked.current = true
            setState('asks')
          }}
        >
          {t('access.hasLeft')}
        </Button>
      ) : (
        <div role="group" aria-labelledby={`${id}-more`} className="space-y-3">
          <p id={`${id}-more`} className="text-label break-words">
            {t('access.hasLeft.more', { name })}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button autoFocus look="danger" disabled={state === 'sends'} onClick={() => void takeAway()}>
              {t('access.hasLeft.sure')}
            </Button>
            <Button disabled={state === 'sends'} onClick={() => setState('idle')}>
              {t('reason.back')}
            </Button>
          </div>
        </div>
      )}
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text="access.hasLeft.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
