/**
 * Who is responsible for the drafts of a file, from when they hold, and by which clock a day begins in the tables that agents may ask: said once
 * for all of them (#1480), because no program can know it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { lacksClock, type EntryContent } from '@nexgile/agent-ontology/entry'
import type { StudioMapDrafts } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { browserTimeZone, formatNumber, timeZones, zoneName } from '../../format'
import type { StudioClient } from '../home-store'
import { NOBODY, OwnerChoice, ownerOf } from './OwnerChoice'
import { FIELD, LABEL } from './parts'

/** How many of them do not say who is responsible, when they hold, and by which clock a day begins in a table that has times. No program can know it. */
export function missingIn({ entries }: StudioMapDrafts): { owner: number; days: number; clock: number } {
  const without = (field: string) => entries.filter(({ content }) => content[field] === undefined).length
  return { owner: without('owner'), days: without('valid'), clock: entries.filter(({ content }) => lacksClock(content as unknown as EntryContent)).length }
}

type Days = { from: string; until: string }
/** What is wrong with the days that the person typed, as the key of a text. Nothing typed is right. */
export function daysProblem({ from, until }: Days): 'studio.map.drafts.standing.firstMissing' | 'studio.map.drafts.standing.lastBeforeFirst' | null {
  if (until !== '' && from === '') return 'studio.map.drafts.standing.firstMissing'
  return until !== '' && until < from ? 'studio.map.drafts.standing.lastBeforeFirst' : null
}

/** What the person says. It stays when they choose another file. `onChange`: other words are another request, also when the one before did not come through. `first`: what is suggested. */
export function useStanding(onChange: () => void, first: { to: typeof NOBODY; days: Days } = { to: NOBODY, days: { from: '', until: '' } }) {
  const { t } = useTranslation()
  const [to, setTo] = useState(first.to)
  const [days, setDays] = useState<Days>(first.days)
  const [wrong, setWrong] = useState<{ owner: string | null; days: string | null }>({ owner: null, days: null })
  // the clock of the organisation is suggested, and until it is known the one of the person
  const [clock, setClock] = useState(() => browserTimeZone() ?? 'UTC')
  const isSaid = useRef(false)
  const dayFields = useRef<HTMLDivElement>(null)
  const say = (change: () => void) => {
    change()
    setWrong({ owner: null, days: null })
    onChange()
  }
  return {
    to, days, wrong, clock,
    /** Of what stands around the two days. */
    dayFields,
    setTo: (value: typeof to) => say(() => setTo(value)),
    setDay: (name: keyof Days, value: string) => say(() => setDays({ ...days, [name]: value })),
    setClock: (value: string) => say(() => { isSaid.current = true; setClock(value) }),
    suggestClock: (value: string) => { if (!isSaid.current && value !== clock) say(() => setClock(value)) },
    /** For the request, or null when something is wrong, which then stands beside its field. `drafts`: where tables can be among them. */
    read(drafts?: StudioMapDrafts): Pick<StudioMapDrafts, 'owner' | 'valid' | 'timeZone'> | null {
      const chosen = ownerOf(to)
      const problem = daysProblem(days)
      const problems = {
        owner: chosen === 'wrong' ? t('studio.map.give.roleWrong') : chosen === 'missing' && to.to === 'person' ? t('studio.map.give.personMissing') : null,
        days: problem && t(problem),
      }
      setWrong(problems)
      if (saysHalfDate(dayFields.current) || problems.owner !== null || problems.days !== null) return null
      return { ...(typeof chosen === 'object' && chosen), ...(days.from !== '' && { valid: { from: days.from, until: days.until || null } }), ...(drafts !== undefined && missingIn(drafts).clock > 0 && { timeZone: clock }) }
    },
  }
}

export interface DraftsStandingProps {
  drafts: StudioMapDrafts
  standing: ReturnType<typeof useStanding>
  client: StudioClient
  orgId: string
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  busy: boolean
}

export function DraftsStanding({ drafts, standing: { to, days, dayFields, wrong, clock, setTo, setDay, setClock, suggestClock }, client, orgId, roles, busy }: DraftsStandingProps) {
  const { t } = useTranslation()
  const id = useId()
  const missing = missingIn(drafts)
  const needsClock = missing.clock > 0
  const suggest = useRef(suggestClock)
  useEffect(() => { suggest.current = suggestClock })
  useEffect(() => {
    if (!needsClock) return
    let isGone = false
    client.call('orgs.timeZone.get', { params: { orgId } }).then(({ timeZone }) => { if (!isGone && timeZone !== null) suggest.current(timeZone) }, () => {})
    return () => { isGone = true }
  }, [needsClock, client, orgId])
  const zones = useMemo(() => (needsClock ? timeZones(clock) : []), [needsClock, clock])
  const asksWho = missing.owner > 0 || missing.days > 0
  if (!asksWho && !needsClock) return null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-drafts-standing="">
      <h3 id={`${id}-title`} className="text-label font-semibold">{t(asksWho ? 'studio.map.drafts.standing.title' : 'studio.map.drafts.standing.clockTitle')}</h3>
      {asksWho && (
        <>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {missing.owner > 0 && <li data-drafts-without="owner">{t('studio.map.drafts.standing.noOwner', { count: missing.owner, number: formatNumber(missing.owner) })}</li>}
            {missing.days > 0 && <li data-drafts-without="days">{t('studio.map.drafts.standing.noDays', { count: missing.days, number: formatNumber(missing.days) })}</li>}
          </ul>
          <p>{t('studio.map.drafts.standing.about')}</p>
          <OwnerChoice legend={t('studio.map.drafts.standing.who')} value={to} onChange={setTo} problem={wrong.owner} client={client} orgId={orgId} roles={roles} busy={busy} />
          <div ref={dayFields} className="grid min-w-0 gap-4 sm:grid-cols-2">
            {(['from', 'until'] as const).map((name) => (
              <div key={name} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.map.change.${name}`)}</label>
                <input id={`${id}-${name}`} type="date" value={days[name]} disabled={busy} aria-invalid={wrong.days !== null || undefined} aria-describedby={[name === 'until' ? `${id}-until-hint` : '', wrong.days ? `${id}-days-problem` : ''].filter(Boolean).join(' ') || undefined} onChange={({ target }) => setDay(name, target.value)} className={`${FIELD} h-9 w-full`} data-drafts-day={name} />
                {name === 'until' && <p id={`${id}-until-hint`} className="text-label-sm text-secondary">{t('studio.map.change.untilHint')}</p>}
              </div>
            ))}
          </div>
          {wrong.days && <p id={`${id}-days-problem`} role="alert" className="text-label-sm text-destructive">{wrong.days}</p>}
        </>
      )}
      {needsClock && (
        <div className="flex min-w-0 flex-col gap-1" data-drafts-without="clock">
          <label htmlFor={`${id}-clock`} className={LABEL}>{t('studio.map.drafts.standing.clock')}</label>
          <select id={`${id}-clock`} value={clock} disabled={busy} aria-describedby={`${id}-clock-hint`} onChange={({ target }) => setClock(target.value)} className={`${FIELD} h-9 w-full sm:max-w-sm`} data-drafts-clock="">
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
          <p id={`${id}-clock-hint`} className="text-label-sm text-secondary">{t('studio.map.drafts.standing.clockHint', { count: missing.clock, number: formatNumber(missing.clock) })}</p>
        </div>
      )}
    </section>
  )
}
