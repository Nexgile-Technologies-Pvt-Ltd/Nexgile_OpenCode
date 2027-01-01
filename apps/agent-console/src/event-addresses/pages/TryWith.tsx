/** The message with which the form is tried: one that has arrived, or one that somebody has pasted. Out of it come the places to choose from, and what the run would get. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { saidWords } from '../../choices/later.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Look } from '../form.ts'
import { placesIn } from '../places.ts'
import { type Arrival, arrivedAt, shortEvent, shortPlace, whyWords } from '../words.ts'
import type { With } from './use-look.ts'

const PASTED = 'pasted'
/** So many of the last ones can be chosen. */
const MOST = 20
/** What an address knows of each event by itself, whatever stands in the message. */
const OF_EVENT = ['event', 'id', 'at']

export interface Tried {
  /** For the Runtime. Null: there is nothing to try with. */
  message: With
  /** Of the message that has arrived. Of one that somebody has pasted, the Runtime says how the address reads it (`usePlaces`). */
  places: readonly string[]
  /** The names of the events that came to this address. */
  names: readonly string[]
  isShape: boolean
  view: { arrivals: readonly Arrival[]; chosen: string; text: string; choose(id: string): void; write(text: string): void }
}

/** For a new address: nothing has arrived there. */
export function usePasted(): Tried {
  const [text, write] = useState('')
  return { message: pasted(text), places: OF_EVENT, names: [], isShape: false, view: { arrivals: [], chosen: PASTED, text, choose: () => undefined, write } }
}
const pasted = (text: string): With => (text.trim() === '' ? null : { text })

/** `open`: the line that is looked at beside the form. */
export function useArrived(area: string, address: string, open: string): Tried {
  const { data } = useAnswer('event_addresses.arrivals', { params: { area, address }, query: { limit: 50 } })
  const [chosen, choose] = useState<string | null>(null)
  const [text, write] = useState('')
  const arrivals = (data?.arrivals ?? []).filter(({ hasMessage, outcome }) => hasMessage && outcome !== 'hello' && outcome !== 'not_proven').slice(0, MOST)
  /** The first one stays the example when another one arrives: nobody wants to see the form change by itself. */
  const first = useRef<string | null>(null)
  first.current ??= arrivals[0]?.id ?? null
  const wanted = chosen ?? (arrivals.some(({ id }) => id === open) ? open : first.current)
  const id = wanted !== PASTED && arrivals.some((one) => one.id === wanted) ? wanted! : (wanted !== PASTED && arrivals[0]?.id) || PASTED
  const kept = useMessage(area, address, id)
  const body = kept?.body
  const headers = kept ? Object.keys(kept.headers) : []
  const places = useMemo(() => (body === undefined ? OF_EVENT : [...OF_EVENT, ...placesIn(body), ...headers.map((name) => `headers.${name}`)]), [body, headers.join()])
  const names = [...new Set((data?.arrivals ?? []).flatMap(({ event, outcome }) => (event !== null && outcome !== 'hello' && outcome !== 'not_proven' ? [event] : [])))]
  return { message: id === PASTED ? pasted(text) : { arrival: id }, places, names, isShape: id !== PASTED && kept?.isShape === true, view: { arrivals, chosen: id, text, choose, write } }
}

type Message = NonNullable<Answer<'event_addresses.arrival'>['message']>
/** The message of a line. It stays the same, so it is asked for once. */
function useMessage(area: string, address: string, id: string): Message | null {
  const { client } = useConsole()
  const [known, setKnown] = useState<{ id: string; message: Message | null } | null>(null)
  useEffect(() => {
    if (id === PASTED) return
    const over = new AbortController()
    // without it, the places are written by hand
    client('event_addresses.arrival', { params: { area, address, arrival: id } }, { signal: over.signal }).then(({ message }) => setKnown({ id, message }), () => undefined)
    return () => over.abort()
  }, [client, area, address, id])
  return known?.id === id ? known.message : null
}

/** The places to choose from. `look`: of the message that is tried. A pasted one keeps its places while the form around it is not right for a moment. */
export function usePlaces({ message, places }: Tried, look: Look | null): readonly string[] {
  const text = message && 'text' in message ? message.text : null
  const read = look?.events?.[0]?.body
  const last = useRef<{ text: string | null; body: unknown }>({ text: null, body: null })
  if (text !== null && read !== undefined && read !== null) last.current = { text, body: read }
  const body = text === null ? null : last.current.body
  return useMemo(() => (body === null ? places : [...OF_EVENT, ...placesIn(body)]), [body, places])
}

/** `look`: of the message that is chosen, read with what stands in the form. Null: there is none yet. */
export function TryWith({ tried: { view, message }, look, isOnly, notReady }: { tried: Tried; look: Look | null; isOnly: boolean; notReady: { title: string; why: ReactNode } | null }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const { arrivals, chosen, text, choose, write } = view
  const isWrong = chosen === PASTED && message !== null && look?.noMessage === 'not_read'
  return (
    <div className="space-y-2">
      {arrivals.length > 0 && (
        <Field field="try" label={t('addresses.try')} error={null}>
          {(shared) => (
            <select {...shared} value={chosen} onChange={({ target }) => choose(target.value)}>
              {arrivals.map((one) => (
                <option key={one.id} value={one.id}>
                  {t('addresses.try.arrived', { event: shortEvent(texts, one), at: arrivedAt(texts, one.at, now) })}
                </option>
              ))}
              <option value={PASTED}>{t('addresses.try.own')}</option>
            </select>
          )}
        </Field>
      )}
      {chosen === PASTED && (
        <Field field="try.text" label={t(arrivals.length > 0 ? 'addresses.try.text' : 'addresses.try')} hint={t(arrivals.length > 0 ? 'addresses.try.text.hint' : 'addresses.try.none')} error={isWrong ? t('addresses.try.notRead') : null}>
          {(shared) => <textarea {...shared} rows={4} spellCheck={false} maxLength={200_000} value={text} onChange={({ target }) => write(target.value)} className={`${shared.className} py-1 font-mono text-mono-ui`} />}
        </Field>
      )}
      <Said isAside className="text-label empty:hidden">
        {message !== null && look && !isWrong && <Became look={look} isOnly={isOnly} />}
        {message !== null && !isWrong && notReady && (
          <p className="font-medium">
            {t('addresses.try.notReady', { title: notReady.title })} {notReady.why}
          </p>
        )}
      </Said>
    </div>
  )
}

/** What would become of this message, in one sentence. `isOnly`: the address takes only some events. */
function Became({ look: { events, noMessage }, isOnly }: { look: Look; isOnly: boolean }) {
  const texts = useTexts()
  const { t } = texts
  if (noMessage !== null) return <p className="text-secondary">{t('addresses.try.gone')}</p>
  if (events === null) return null
  const [event] = events
  if (!event) return <p>{t('addresses.answer.nothing')}</p>
  const { isHello, isTaken, problems: [problem], caseKey, connections } = event
  const chosen = problem ? null : saidWords(texts, connections)
  const name = event.event === null ? null : visible(event.event)
  const words = isHello
    ? t('addresses.try.hello')
    : !isTaken
      ? name === null ? t('addresses.try.notTaken.noName') : t('addresses.try.notTaken', { event: name })
      : problem
        ? t('addresses.try.wrong', { why: whyWords(texts, { outcome: 'refused', why: problem.code, place: problem.code === 'no_case_key' ? null : problem.place, field: problem.code === 'no_case_key' ? null : shortPlace(problem.field) }) ?? '' })
        : caseKey === null ? t('addresses.try.starts') : t('addresses.try.starts.case', { case: visible(caseKey) })
  return (
    <p className={problem ? 'font-medium' : 'text-secondary'}>
      {words}
      {chosen !== null && ` ${t('addresses.try.choice', { chosen })}`}
      {event.event === null && isTaken && isOnly && ` ${t('addresses.try.inHeader')}`}
      {events.length > 1 && ` ${t('addresses.try.several', { count: events.length })}`}
    </p>
  )
}
