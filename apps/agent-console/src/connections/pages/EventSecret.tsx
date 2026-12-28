/** The secret with which a ready system signs what it tells the Runtime. It is another one than that with which the Runtime signs in there, and somebody copies it from a page of the system. */
import { type FormEvent, useId, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { SecretFields, Kept } from '../../http-services/pages/Secret.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { NO_WORDS } from '../../http-services/words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { FormGrid } from '../../http-services/pages/Fields.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { SecretTimes } from './SecretTimes.tsx'

/** The part of the secret that it is, as the Runtime calls it. */
const EVENTS = 'events'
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
  const [isOpen, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [state, setState] = useState<'idle' | 'sends' | 'kept' | Lost | ApiError>('idle')
  const words = { way: () => NO_WORDS, field: () => NO_WORDS, part: () => ({ label: 'connect.secret.events' as const, hint: null }) }
  const open = (): void => {
    setOpen(true)
    setState('idle')
    focusOn(() => box.current?.querySelector<HTMLElement>('input'))
  }
  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (state === 'sends') return
    if (value.trim() === '') return setMissing(true)
    setState('sends')
    try {
      await client('connections.put_secret', { params: { area: area.id, connection: name }, body: { parts: { [EVENTS]: value.trim() } } })
      await refresh()
      setValue('')
      setOpen(false)
      setState('kept')
    } catch (error) {
      setState(failureOf(error))
      void refresh()
    }
  }
  return (
    <section ref={box} aria-labelledby={id} className="space-y-3 rounded-lg border bg-paper p-4">
      <div className="space-y-1">
        <h2 id={id} className="text-title">
          {t('connect.secret.events')}
        </h2>
        <p className="max-w-prose text-label text-secondary">{t('connect.secret.events.about')}</p>
      </div>
      {eventSecret.state === 'missing' && <Notice>{t('connect.secret.events.missing')}</Notice>}
      {eventSecret.state === 'elsewhere' && <p>{t('connect.secret.elsewhere')}</p>}
      {isOpen ? (
        <form onSubmit={(event) => void send(event)} noValidate className="space-y-3">
          <FormGrid>
            <SecretFields
              parts={PARTS}
              words={words}
              given={{ [EVENTS]: value }}
              change={(_, next) => {
                setValue(next)
                setMissing(false)
              }}
              wrong={new Map(isMissing ? [[`secret.${EVENTS}`, t('connect.problem.missing')]] : [])}
            />
          </FormGrid>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" look="main" disabled={state === 'sends'}>
              {t('connect.secret.save')}
            </Button>
            <Button
              onClick={() => {
                setOpen(false)
                setValue('')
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
        eventSecret.state === 'missing' && mayChange && <Button onClick={open}>{t('connect.secret.events.give')}</Button>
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
