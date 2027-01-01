/** Looks for somebody who has signed in and has no role in the area yet, by their address, so that they can get one. */
import { type FormEvent, useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Said } from '../../ui/Voice.tsx'
import { GiveRole, type Person } from './RoleDialogs.tsx'

type Found = Answer<'people.find'>['people'][number]
type State = { kind: 'idle' | 'asks' | 'lost' } | { kind: 'found'; people: readonly Found[] } | { kind: 'error'; error: ApiError }

export function FindPerson({ area, people, at, refresh, onDone }: { area: string; /** Those on the page, with their roles. */ people: readonly Person[]; at: number | null; refresh(): Promise<void>; onDone(said: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const field = useRef<HTMLFormElement>(null)
  const [email, setEmail] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const find = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (state.kind === 'asks') return
    const wanted = email.trim()
    // the shortest address has a sign on each side of its "@"
    setMissing(wanted.length < 3)
    if (wanted.length < 3) return field.current?.querySelector('input')?.focus()
    setState({ kind: 'asks' })
    try {
      setState({ kind: 'found', people: (await client('people.find', { params: { area }, query: { email: wanted } })).people })
    } catch (error) {
      setState(error instanceof ApiError ? { kind: 'error', error } : { kind: 'lost' })
    }
  }
  return (
    <section aria-labelledby="find-person" className="mt-6 rounded-lg border bg-paper p-4">
      <h3 id="find-person" className="mb-2 text-label font-semibold">
        {t('access.find.title')}
      </h3>
      <form ref={field} noValidate onSubmit={(event) => void find(event)}>
        <Field field="email" label={t('access.find.email')} hint={t('access.find.more')} error={isMissing ? t('access.find.missing') : null}>
          {({ className, ...shared }) => (
            <span className="flex gap-3">
              <input {...shared} type="email" className={className} autoComplete="off" maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
              <Button type="submit" aria-describedby="find-person" className="shrink-0" disabled={state.kind === 'asks'}>
                {t('access.find')}
              </Button>
            </span>
          )}
        </Field>
      </form>
      <Said isResult when={state} className="mt-3 empty:hidden">
        {state.kind === 'found' && state.people.length === 0 && <Notice>{t('access.find.nobody')}</Notice>}
        {state.kind === 'lost' && <Notice kind="bad">{t('identities.find.failed')}</Notice>}
      </Said>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
      {state.kind === 'found' && state.people.length > 0 && (
        <ul className="mt-3 divide-y divide-subtle">
          {state.people.map((one) => (
            <li key={one.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-label wrap-anywhere">
                <span className="font-medium">{visible(one.name)}</span> <span className="text-secondary">{visible(one.email ?? '')}</span>
              </span>
              <GiveRole area={area} person={people.find(({ id }) => id === one.id) ?? { ...one, roles: [] }} at={at} refresh={refresh} onDone={onDone} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
