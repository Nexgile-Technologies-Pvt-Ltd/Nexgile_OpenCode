/** Who has which role in the area, and for administrators the way to say that somebody has left. */
import { useId, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'

type Known = Answer<'people.list'>
type Person = Known['people'][number]

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }

export interface PeopleProps {
  area: AreaOfMe
  /** Who looks at the page: nobody says of themselves that they have left. */
  me: string
  known: Known | undefined
  refresh(): Promise<void>
}

export function People({ area, me, known, refresh }: PeopleProps) {
  const { t, language } = useTexts()
  const heading = useRef<HTMLHeadingElement>(null)
  const [gone, setGone] = useState<string | null>(null)
  const roleName = (role: string): string => (ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role)
  const isAdministrator = area.roles.includes('administrator')
  const onGone = (name: string): void => {
    setGone(name)
    // its button is not there any more
    heading.current?.focus()
  }
  return (
    <section aria-labelledby="people" className="mb-8 max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="people" className="mb-2 text-label-lg font-semibold">
        {t('access.people')}
      </h2>
      <div role="status" className="mb-3 empty:hidden">
        {gone !== null && <Notice kind="good">{t('access.hasLeft.done', { name: visible(gone) })}</Notice>}
      </div>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {known?.people.map((person) => (
          <li key={person.id} className="px-4 py-3">
            <p className="font-medium break-words">{visible(person.name)}</p>
            {person.email && <p className="text-label break-all text-secondary">{person.email}</p>}
            <p className="text-label break-words">{person.roles.map(({ role, source }) => (source === 'group' ? t('access.roleFromGroup', { role: roleName(role) }) : roleName(role))).join(', ')}</p>
            {person.lastSeenAt && <p className="text-label text-secondary">{t('access.lastSeen', { at: momentIn(language, Date.parse(person.lastSeenAt)) })}</p>}
            {isAdministrator && person.id !== me && <HasLeft area={area.id} person={person} refresh={refresh} onGone={onGone} />}
          </li>
        ))}
      </ul>
      {known?.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
    </section>
  )
}

function HasLeft({ area, person, refresh, onGone }: { area: string; person: Person; refresh(): Promise<void>; onGone(name: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | 'unsure' | ApiError>('idle')
  const wasAsked = useRef(false)
  const name = visible(person.name)
  const takeAway = async (): Promise<void> => {
    setState('sends')
    try {
      await client('people.has_left', { params: { area, person: person.id } })
    } catch (error) {
      // somebody else was faster: the roles are gone, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        setState(error instanceof ApiError ? error : 'unsure')
        return void refresh()
      }
    }
    onGone(person.name)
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
        {state === 'unsure' && <Notice kind="bad">{t('access.hasLeft.unsure')}</Notice>}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
