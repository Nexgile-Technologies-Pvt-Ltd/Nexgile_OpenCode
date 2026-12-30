/** Asking a connected Runtime about a system of the company: whom to ask, how it goes, and what is missing when nobody can answer (CNX-8, CNX-7). */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import type { StudioSystem, StudioSystemsPlaces, StudioSystemsWork } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { Problem } from '../ontology/parts'
import { isOver, type OrderSnapshot } from '../runtimes/order-store'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { FieldsStore, isUnread, placeKey, type Company, type Place } from './company-fields'

const REASONS: Readonly<Record<string, string>> = {
  no_system: 'studio.ready.own.refused.noSystem', area_unknown: 'studio.ready.own.refused.noSystem', area_not_for_tests: 'studio.ready.own.refused.noSystem', order_not_taken: 'studio.ready.own.refused.notTaken',
  choice_unknown: 'studio.ready.own.refused.noSystem', runtime_not_connected: 'studio.map.questions.refused.notConnected', runtime_silent: 'studio.map.questions.refused.silent', runtime_too_old: 'studio.map.questions.refused.tooOld',
  too_many_orders: 'studio.map.questions.refused.tooMuch',
}
function systemProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const key = REASONS[reasonOf(error) ?? '']
  return key ? { text: t(key) } : studioProblem(error)
}

export interface Asked extends OrderSnapshot<StudioSystemsWork> {
  company: Company
  store: FieldsStore
  isGoing: boolean
  /** Null while they are looked up. */
  places: StudioSystemsPlaces | null
  placesError: unknown
  readPlaces(): void
  /** The ones that can answer, and the one that is asked. */
  systems: readonly StudioSystem[]
  place: StudioSystem | null
  setPlace(key: string): void
}
/** `canAnswer` has to be the same function each time. */
export function useAsked(company: Company, canAnswer: (one: StudioSystem) => boolean): Asked {
  const [places, setPlaces] = useState<StudioSystemsPlaces | null>(null)
  const [placesError, setPlacesError] = useState<unknown>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    let isGone = false
    company.client.call('studio.systems.places', { params: company.params }).then((answer) => { if (!isGone) { setPlaces(answer); setPlacesError(null) } }, (error: unknown) => { if (!isGone) setPlacesError(error) })
    return () => { isGone = true }
  }, [company, reads])
  const systems = useMemo(() => places?.systems.filter(canAnswer) ?? [], [places, canAnswer])
  const [chosen, setPlace] = useState<string | null>(null)
  const place = systems.find((one) => placeKey(one) === chosen) ?? systems.find(({ isThere }) => isThere) ?? systems[0] ?? null

  const [store] = useState(() => new FieldsStore(company))
  useEffect(() => () => store.leave(), [store])
  const order = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const isGoing = order.asking || (order.work !== null && !isOver(order.work))
  return { ...order, company, store, isGoing, places, placesError, readPlaces: () => setReads(reads + 1), systems, place, setPlace }
}
export const placeOf = ({ runtimeId, area, connection }: Place): Place => ({ runtimeId, area, connection })

export interface WhoIsAskedProps {
  asked: Asked
  /** The id of the system. */
  app: string
  /** What people call the system. */
  system: string
  /** The sentence for: no Runtime can say it. */
  none: string
  runtimesHref: string
  onPlace(key: string): void
}
export function WhoIsAsked({ asked: { places, placesError, readPlaces, systems, place, isGoing }, app, system, none, runtimesHref, onPlace }: WhoIsAskedProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <SaidHere>{places === null && placesError === null && <LoadingStatus>{t('studio.ready.own.loading')}</LoadingStatus>}</SaidHere>
      <Problem error={placesError} problemOf={systemProblem} onRetry={readPlaces} />
      {placesError === null && places !== null && place === null && <NoSystem places={places} app={app} system={system} none={none} runtimesHref={runtimesHref} />}
      {placesError === null && place && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={id} className="text-label-sm font-medium text-foreground">{t('studio.ready.own.where')}</label>
          <select id={id} value={placeKey(place)} disabled={isGoing} onChange={({ target }) => onPlace(target.value)} className={`${CONTROL} select-long-label h-9`} data-own-place="">
            {systems.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{t(one.isThere ? 'studio.map.questions.database.place' : 'studio.map.questions.database.placeSilent', { connection: one.connection, area: one.area, runtime: one.runtime })}</option>)}
          </select>
        </div>
      )}
    </>
  )
}

/** Nobody to ask: what is missing at each Runtime. */
function NoSystem({ places: { systems, others }, app, system, none, runtimesHref }: { places: StudioSystemsPlaces } & Pick<WhoIsAskedProps, 'app' | 'system' | 'none' | 'runtimesHref'>) {
  const { t } = useTranslation()
  // one that knows other systems lacks this one, and one that has it is older than the question
  const has = new Set(systems.filter((one) => one.app === app).map(({ runtimeId }) => runtimeId))
  const known = [...new Map(systems.map(({ runtimeId, runtime }) => [runtimeId, { runtimeId, runtime, why: has.has(runtimeId) ? ('too_old' as const) : ('no_system' as const) }])).values()]
  const all = [...known, ...others]
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-own-no-system={all.length}>
      <p>{none}</p>
      {all.length > 0 && <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">{all.map(({ runtimeId, runtime, why }) => <li key={runtimeId} className="wrap-anywhere" data-why={why}>{t(`studio.ready.own.runtime.${why}`, { runtime, system })}</li>)}</ul>}
      <p><ShellLink href={runtimesHref} className={LINK}>{t('studio.map.questions.database.runtimes')}</ShellLink></p>
    </div>
  )
}

/** Where the question stands, with the way to stop it. `words`: what the Runtime is doing. */
export function HowItGoes({ asked: { company, store, work, asking, stopping, isGoing, error }, words }: { asked: Asked; words(work: StudioSystemsWork): string }) {
  const { t } = useTranslation()
  const isStopped = work?.state === 'stopped'
  const stopped = useRef<HTMLParagraphElement>(null)
  // The button to stop it is gone. On its way to the heading the focus would cut the sentence off, so it comes to the sentence
  useEffect(() => { if (isStopped && isFocusLost()) stopped.current?.focus() }, [isStopped])
  return (
    <div className="contents" data-own-work={work?.state ?? (asking ? 'asking' : 'none')}>
      <SaidHere>
        {asking && <LoadingStatus>{t('studio.map.questions.work.asking')}</LoadingStatus>}
        {work && isGoing && <LoadingStatus>{work.state === 'waiting' ? t('studio.map.questions.work.waiting', { runtime: work.runtime }) : words(work)}</LoadingStatus>}
        {isStopped && <p ref={stopped} tabIndex={-1} className="text-label-sm outline-none" data-own-stopped="">{t('studio.map.questions.work.stopped')}</p>}
      </SaidHere>
      {work && isGoing && <div><SecondaryButton type="button" disabled={stopping} onClick={() => void store.stop()} data-own-stop="">{t(stopping ? 'studio.map.questions.work.stopping' : 'studio.map.questions.work.stop')}</SecondaryButton></div>}
      {work?.state === 'failed' && <Notice><span className="wrap-anywhere" data-own-failed="">{t('studio.map.questions.work.failed')} {written(work.message ?? '')}</span></Notice>}
      {isUnread(company, work) && <Notice>{t('studio.ready.own.unread')}</Notice>}
      <Problem error={error} problemOf={systemProblem} />
    </div>
  )
}
