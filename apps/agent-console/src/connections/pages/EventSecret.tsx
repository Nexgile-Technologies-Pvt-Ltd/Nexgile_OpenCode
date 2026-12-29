/**
 * The secret that shows that an event comes from a ready system. It is another one than that with which the Runtime signs in there. Somebody copies it from a
 * page of the system, or this page makes it, where the Runtime gives it to the system by itself.
 */
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { Kept, NewSecretTimes, SecretFields } from '../../http-services/pages/Secret.tsx'
import { type Held, ofRuntime } from '../../http-services/pages/use-edit.tsx'
import { NO_WORDS } from '../../http-services/words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { FormGrid } from '../../http-services/pages/Fields.tsx'
import { endOfDay } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { madeSecret } from '../made-secret.ts'
import { useTyped } from '../typed.ts'
import { SecretTimes } from './SecretTimes.tsx'

/** The part of the secret that it is, as the Runtime calls it. */
const EVENTS = 'events'
const PLACE = `secret.${EVENTS}`
/** Where the page says what the Runtime found wrong with a field of the request, such as a secret that is too short. */
const FIELD_AT = { value: PLACE, [`parts.${EVENTS}`]: PLACE, endsAt: 'endsAt' } as const
const PARTS = [{ name: EVENTS, isRequired: true, isLong: false }]

interface EventSecretProps {
  area: AreaOfMe
  name: string
  held: Pick<Held, 'timeZone'> & { eventSecret: NonNullable<Held['eventSecret']> }
  mayChange: boolean
  /** When the page heard last what holds. */
  at: number | null
  refresh(): Promise<void>
}

export function EventSecret({ area, name, held: { eventSecret, timeZone }, mayChange, at, refresh }: EventSecretProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const focusOn = useFocusAfterDrawing()
  const { given, isReplacing: isOpen, endsOn, goesOn, type, typePart, forget } = useTyped(`${EVENTS} ${area.id}/${name}`)
  const [wrong, setWrong] = useState<ReadonlyMap<string, ReactNode>>(new Map())
  const [state, setState] = useState<'idle' | 'sends' | 'kept' | Lost | ApiError>('idle')
  const words = { way: () => NO_WORDS, field: () => NO_WORDS, part: () => ({ label: 'connect.secret.events' as const, hint: eventSecret.isMadeHere ? ('connect.secret.events.made.hint' as const) : null }) }
  const heal = (at: string): void => setWrong((before) => new Map([...before].filter(([one]) => one !== at)))
  const open = (): void => {
    type({ isReplacing: true })
    if (eventSecret.isMadeHere) typePart(EVENTS, madeSecret())
    setState('idle')
    focusOn(() => box.current?.querySelector<HTMLElement>('input'))
  }
  /** Beside the field that it is about, and the keyboard goes there. */
  const show = (problems: ReadonlyMap<string, ReactNode>): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('input[aria-invalid="true"]'))
  }
  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (state === 'sends') return
    const value = (given[EVENTS] ?? '').trim()
    const end = endsOn === '' ? null : endOfDay(endsOn, timeZone)
    const problems = new Map<string, ReactNode>()
    if (value === '') problems.set(PLACE, t('connect.problem.missing'))
    if (endsOn !== '' && (end ?? 0) <= Date.now()) problems.set('endsAt', t('connect.problem.isOver'))
    show(problems)
    if (problems.size > 0) return
    setState('sends')
    try {
      const oldUntil = eventSecret.state === 'kept' && goesOn !== '0' ? new Date(Date.now() + Number(goesOn) * 86_400_000).toISOString() : null
      await client('connections.put_secret', { params: { area: area.id, connection: name }, body: { parts: { [EVENTS]: value }, endsAt: end === null ? null : new Date(end).toISOString(), oldUntil } })
      await refresh()
      forget()
      setState('kept')
    } catch (error) {
      const failure = failureOf(error)
      const said = failure instanceof Lost ? [] : failure.fields.flatMap(({ field, message }) => (field in FIELD_AT ? [[FIELD_AT[field as keyof typeof FIELD_AT], ofRuntime(message)] as const] : []))
      show(new Map(said))
      setState(said.length > 0 ? 'idle' : failure)
      void refresh()
    }
  }
  return (
    <section ref={box} aria-labelledby={id} className="space-y-3 rounded-lg border bg-paper p-4">
      <div className="space-y-1">
        <h2 id={id} className="text-title">
          {t('connect.secret.events')}
        </h2>
        <p className="max-w-prose text-label text-secondary">{t(eventSecret.isMadeHere ? 'connect.secret.events.made' : 'connect.secret.events.about')}</p>
      </div>
      {eventSecret.state === 'missing' && <Notice>{t('connect.secret.events.missing')}</Notice>}
      {eventSecret.state === 'elsewhere' && <p>{t('connect.secret.elsewhere')}</p>}
      {isOpen ? (
        <form onSubmit={(event) => void send(event)} noValidate className="space-y-3">
          <FormGrid>
            <SecretFields
              parts={PARTS}
              words={words}
              given={given}
              change={(part, next) => {
                typePart(part, next)
                heal(PLACE)
              }}
              wrong={wrong}
            />
            <NewSecretTimes
              endsOn={endsOn}
              setEndsOn={(day) => {
                type({ endsOn: day })
                heal('endsAt')
              }}
              error={wrong.get('endsAt') ?? null}
              goesOn={eventSecret.state === 'kept' ? goesOn : null}
              setGoesOn={(days) => type({ goesOn: days })}
              goesOnHint="connect.secret.goesOn.events"
              timeZone={timeZone}
            />
          </FormGrid>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" look="main" disabled={state === 'sends'}>
              {t('connect.secret.save')}
            </Button>
            <Button
              onClick={() => {
                forget()
                setWrong(new Map())
                focusOn(() => box.current?.querySelector<HTMLElement>('button'))
              }}
            >
              {t('connect.undo')}
            </Button>
          </div>
        </form>
      ) : eventSecret.state === 'kept' ? (
        <>
          <Kept parts={PARTS} words={words} replace={mayChange ? open : null} />
          <SecretTimes area={area} name={name} times={eventSecret} part={EVENTS} timeZone={timeZone} mayChange={mayChange} at={at} refresh={refresh} />
        </>
      ) : (
        eventSecret.state === 'missing' && mayChange && <Button onClick={open}>{t(eventSecret.isMadeHere ? 'connect.secret.events.make' : 'connect.secret.events.give')}</Button>
      )}
      <Said when={state} className="text-label font-medium empty:hidden">
        {state === 'kept' ? t('connect.said.secret') : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <Notice kind="bad">{t('connect.secret.unsure')}</Notice>}
      </div>
      {typeof state === 'object' && !(state instanceof Lost) && <ErrorNotice error={state} />}
    </section>
  )
}
