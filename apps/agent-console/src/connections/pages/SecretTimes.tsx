/** Of a secret that is kept: when it ends, and until when the one of before still goes on beside it. An administrator changes the one, and ends the other. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef, useState } from 'react'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { ApiError } from '../../api/client.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice, ErrorWords } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { dateIn, dayOf, endOfDay, momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { daysUntil, SOON_DAYS } from '../state.ts'

/** The name of the secret with which a system signs its events. */
export const EVENTS = 'events'

interface SecretTimesProps {
  area: AreaOfMe
  name: string
  /** Of the secret itself, or of the one with which a system signs its events. */
  times: Pick<Held, 'endsAt' | 'oldUntil'>
  /** `events`, or of a program the name of one of its secrets. Null: the one that the connection has. */
  part: string | null
  timeZone: string
  mayChange: boolean
  /** When the page heard last what holds. */
  at: number | null
  /** The id of the line that names the secret, where several stand below each other. */
  of?: string
  refresh(): Promise<void>
}
/** What the person has asked for, to see after a lost answer whether it was done. */
interface Wish {
  what: 'set'
  isDone(times: SecretTimesProps['times']): boolean
}

export function SecretTimes({ area, name, times: { endsAt, oldUntil }, part, timeZone, mayChange, at, of, refresh }: SecretTimesProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const now = useNow(60_000)
  const focusOn = useFocusAfterDrawing()
  const box = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  /** The end that stood there when the person began to change it. */
  const [was, setWas] = useState(endsAt)
  const [wrong, setWrong] = useState(false)
  const [state, setState] = useState<'idle' | 'sends' | 'set' | 'ended' | Lost | ApiError>('idle')
  const wish = useRef<Wish | null>(null)
  const done = (what: 'set' | 'ended'): void => {
    setDraft(null)
    setState(what)
    // the button that the person has pressed is gone
    focusOn(() => box.current?.querySelector<HTMLElement>('button'))
  }
  const isKnownToBeDone = state instanceof Lost && isHeard(at, state.since) && (wish.current?.isDone({ endsAt, oldUntil }) ?? false)
  useEffect(() => {
    if (isKnownToBeDone) done(wish.current!.what)
  }, [isKnownToBeDone])
  /** No answer came to the end of the old one. Its dialog is gone as soon as the page hears that it was done. */
  const lostEnd = useRef<number | null>(null)
  useEffect(() => {
    if (lostEnd.current === null || oldUntil !== null || !isHeard(at, lostEnd.current)) return
    lostEnd.current = null
    done('ended')
  }, [at, oldUntil])
  if (!(area.features?.includes('connections') ?? false)) return null
  const params = { area: area.id, connection: name }
  const send = async (asked: Wish, ask: () => Promise<unknown>): Promise<void> => {
    wish.current = asked
    setState('sends')
    try {
      await ask()
      await refresh()
      done(asked.what)
    } catch (error) {
      const failure = failureOf(error)
      setState(failure)
      await refresh()
      // somebody else was faster: the day that they have set stands there then, and whoever wants another one says so again
      if (!(failure instanceof Lost) && failure.reason === 'changed') setDraft(null)
    }
  }
  const setEnd = (day: string): void => {
    const end = day === '' ? null : endOfDay(day, timeZone)
    if (day !== '' && (end === null || end <= serverNow())) return setWrong(true)
    const next = end === null ? null : new Date(end).toISOString()
    void send({ what: 'set', isDone: (times) => times.endsAt === next }, () => client('connections.set_secret_end', { params, body: { endsAt: next, was, ...(part !== null && { part }) } }))
  }
  const end = endsAt === null ? null : Date.parse(endsAt)
  const days = end === null ? null : daysUntil(end, now)
  const old = oldUntil !== null && Date.parse(oldUntil) > now ? Date.parse(oldUntil) : null
  if (end === null && old === null && !mayChange) return null
  return (
    <div ref={box} className="space-y-2 text-label">
      {draft === null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0">
            {end === null ? t('connect.secret.noEnd') : t(end <= now ? 'connect.secret.ended' : 'connect.secret.ends', { day: dateIn(language, end, timeZone) })}{' '}
            {days !== null && days >= 0 && days < SOON_DAYS && <Pill tone="info">{days === 0 ? t('connect.state.endsToday') : t('connect.state.ends', { count: days })}</Pill>}
          </p>
          {mayChange && (
            <Button
              disabled={state === 'sends'}
              aria-describedby={of}
              onClick={() => {
                setDraft(end === null ? '' : dayOf(end, timeZone))
                setWas(endsAt)
                setWrong(false)
                setState('idle')
                focusOn(() => box.current?.querySelector<HTMLElement>('input'))
              }}
            >
              {t(end === null ? 'connect.secret.setEnd' : 'connect.secret.changeEnd')}
            </Button>
          )}
        </div>
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (state !== 'sends') setEnd(draft)
          }}
        >
          <Field field="end-of-secret" label={t('connect.secret.endsOn')} hint={t('connect.secret.endsOn.hint')} error={wrong ? t('connect.problem.isOver') : null}>
            {(shared) => (
              <input
                {...shared}
                type="date"
                min={dayOf(now, timeZone)}
                value={draft}
                onChange={(event) => {
                  setWrong(false)
                  setDraft(event.target.value)
                }}
              />
            )}
          </Field>
          <Button type="submit" look="main" disabled={state === 'sends'}>
            {t('connect.secret.setEnd.now')}
          </Button>
          <Button
            onClick={() => {
              setDraft(null)
              focusOn(() => box.current?.querySelector<HTMLElement>('button'))
            }}
          >
            {t('connect.undo')}
          </Button>
        </form>
      )}
      {old !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0">{t('connect.secret.old', { at: momentIn(language, old, timeZone) })}</p>
          {mayChange && (
            <EndOld
              area={area} name={name} part={part} of={of} at={at} refresh={refresh}
              onLost={() => { lostEnd.current = serverNow() }}
              onDone={() => done('ended')}
              next={() => box.current?.querySelector<HTMLElement>('button') ?? null}
            />
          )}
        </div>
      )}
      <Said isResult when={state} className="font-medium empty:hidden">
        {state === 'set' ? t('connect.said.end') : state === 'ended' ? t('connect.said.oldEnded') : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && !isKnownToBeDone && <NoAnswer text="connect.secret.end.unsure" at={at} lost={state} />}
      </div>
      {typeof state === 'object' && !(state instanceof Lost) && <ErrorNotice error={state} />}
    </div>
  )
}

interface EndOldProps extends Pick<SecretTimesProps, 'area' | 'name' | 'part' | 'of' | 'at' | 'refresh'> {
  onLost(): void
  onDone(): void
  next(): HTMLElement | null
}

/** It asks first: nobody can bring the old one back here, and a system that does not know the new one yet refuses every call. */
function EndOld({ area, name, part, of, at, refresh, onLost, onDone, next }: EndOldProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const end = async (): Promise<void> => {
    try {
      await client('connections.end_old_secret', { params: { area: area.id, connection: name }, query: part === null ? {} : { part } })
    } catch (error) {
      if (!(error instanceof ApiError)) onLost()
      throw error
    }
    await refresh()
  }
  return (
    <ReasonDialog
      label={t('connect.secret.old.end')} of={of} confirmLook="danger"
      title={t('connect.secret.old.end.title')}
      confirm={t('connect.secret.old.end')}
      reasonLabel={null}
      send={end}
      failed={({ error, isHeard: isKnown }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isKnown ? 'shell.notDone' : 'connect.secret.old.end.unsure')}</Notice>)}
      refresh={() => void refresh()}
      at={at}
      said={() => ''}
      onDone={onDone}
      goesAway={next}
    >
      <p className="text-label">{t(part === EVENTS ? 'connect.secret.old.end.events' : 'connect.secret.old.end.more')}</p>
      <p className="text-label">{t('connect.secret.old.end.gone')}</p>
    </ReasonDialog>
  )
}
