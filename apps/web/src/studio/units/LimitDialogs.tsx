/** The dialogs about a limit over all Runtimes of a unit (BLD-10, docs/agents/units.md#limits-over-several-runtimes): a new one or another amount, more for once, and none any more. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_UNIT_LIMIT_END, STUDIO_UNIT_LIMIT_LIMITS as L, STUDIO_UNIT_LIMIT_PER, STUDIO_UNIT_LIMIT_WHAT, studioUnitLimitRolls, type StudioUnitLimit } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber, timeZones, zoneName } from '../../format'
import { TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { FIELD, LABEL } from '../release/parts'
import { Frame, placeName, type RuleDialogProps, useTyped } from './Frame'
import { amountIn, closes, type Draft, draftOf, endFault, endFor, limitIn, limitOf, sameLimit, typedAmount, wholeName, type OneLimit } from './limits-words'
import { setOf } from './rules-words'
import { placeOf } from './store'

const SELECT = `${FIELD} h-9 w-full text-label-sm max-md:h-11`

/** The limits of the set that the person writes, without this one. */
const others = (now: RuleDialogProps['now'], limit: StudioUnitLimit | null): StudioUnitLimit[] => setOf(now).rules.limits.filter((one) => !limit || !sameLimit(limit)(one))

/** `one`: this limit is changed. Null: a new one. */
export function LimitDialog({ one, ...props }: RuleDialogProps & { one: OneLimit | null }) {
  const { t } = useTranslation()
  const id = useId()
  const { now, orgId, orgName } = props
  const before = one?.limit ?? null
  const rest = others(now, before)
  // hours and days are the same ones for all limits of a place, unless somebody says otherwise
  const typed = useTyped<Draft & { why: string }>(`limit.${placeOf(now.unit?.id ?? null)}.${orgId}.${one?.id ?? 'new'}`, () => ({ ...draftOf(before, now.here.limits.find(({ limit }) => limit.timeZone)?.limit.timeZone ?? browserTimeZone() ?? 'UTC'), why: '' }))
  const { now: draft, change } = typed
  const [isAsked, setIsAsked] = useState(false)
  const zones = useMemo(() => timeZones(draft.timeZone), [draft.timeZone])
  const read = limitOf(draft, rest, before)
  const wrong = isAsked && 'wrong' in read ? read.wrong : {}
  const amount = typedAmount(draft.what, draft.amount)
  const isShut = closes(draft)
  const rolls = studioUnitLimitRolls(draft.per)
  return (
    <Frame
      {...props} typed={typed} name="limit" title={one ? t('studio.unit.limits.change.title', { limit: wholeName(t, one) }) : t('studio.unit.limits.new.title', { name: placeName(now, orgName) })} action={t('studio.unit.limits.keep')}
      part={() => {
        setIsAsked(true)
        return 'wrong' in read ? null : { limits: [...rest, read.limit] }
      }}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <TextField
          id={`${id}-amount`} label={t('studio.unit.limits.form.amount')} value={draft.amount} inputMode={draft.what === 'money' ? 'decimal' : 'numeric'} autoComplete="off" autoFocus maxLength={20} className="w-full max-md:h-11" error={wrong.amount ? t(wrong.amount, { max: formatNumber(L[draft.what]) }) : null}
          onChange={(event) => change({ amount: event.target.value })} data-limit-amount=""
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-what`} className={LABEL}>{t('studio.unit.limits.form.what')}</label>
          <select id={`${id}-what`} value={draft.what} onChange={(event) => change({ what: event.target.value as typeof draft.what })} className={SELECT} data-limit-what="">
            {STUDIO_UNIT_LIMIT_WHAT.map((what) => <option key={what} value={what}>{t(`studio.unit.limits.what.${what}`)}</option>)}
          </select>
        </div>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-read${wrong.per ? ` ${id}-taken` : ''}`} aria-invalid={wrong.per ? true : undefined}>
        <legend className={`${LABEL} mb-1.5`}>{t('studio.unit.limits.form.per')}</legend>
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {STUDIO_UNIT_LIMIT_PER.map((per) => (
            <label key={per} className="relative flex min-h-9 cursor-pointer items-center rounded-lg border border-border px-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11 forced-colors:has-checked:outline-2" data-limit-per={per}>
              <input type="radio" name={`${id}-per`} value={per} checked={draft.per === per} onChange={() => change({ per })} className="absolute inset-0 size-full cursor-pointer appearance-none rounded-lg opacity-0 outline-none" />{t(`studio.unit.limits.form.per.${per}`)}
            </label>
          ))}
        </div>
        {/* how the page has read the number, and what this time is */}
        <p id={`${id}-read`} className="text-label-sm text-secondary" data-limit-read="">
          {isShut ? t('studio.unit.limits.form.closes') : `${amount === null ? '' : `${t('studio.unit.limits.form.read', { limit: limitIn(t, draft, amount) })} `}${t(rolls ? 'studio.unit.limits.form.rolls' : 'studio.unit.limits.form.begins')}`}
        </p>
        {wrong.per && <p id={`${id}-taken`} className="text-label-sm text-destructive" data-limit-taken="">{t(wrong.per)}</p>}
      </fieldset>
      {!rolls && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-zone`} className={LABEL}>{t('studio.unit.limits.form.zone')}</label>
          <select id={`${id}-zone`} value={draft.timeZone} onChange={(event) => change({ timeZone: event.target.value })} aria-describedby={`${id}-zone-hint`} className={SELECT} data-limit-zone="">
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
          <p id={`${id}-zone-hint`} className="text-label-sm text-secondary">{t('studio.unit.limits.form.zoneHint')}</p>
        </div>
      )}
      {!isShut && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-end`} className={LABEL}>{t('studio.unit.limits.column.end')}</label>
          <select id={`${id}-end`} value={draft.atEnd} onChange={(event) => change({ atEnd: event.target.value as typeof draft.atEnd })} aria-describedby={`${id}-end-hint`} className={SELECT} data-limit-end="">
            {STUDIO_UNIT_LIMIT_END.map((end) => <option key={end} value={end}>{t(`studio.unit.limits.end.${end}`)}</option>)}
          </select>
          <p id={`${id}-end-hint`} className="text-label-sm text-secondary">{t(`studio.unit.limits.endMeans.${draft.atEnd}`)}</p>
        </div>
      )}
      {(isShut || draft.atEnd !== 'warn') && (
        <TextField
          id={`${id}-says`} label={t('studio.unit.limits.form.says')} hint={t(isShut ? 'studio.unit.limits.form.saysClosed' : 'studio.unit.limits.form.saysHint')} dir="auto" value={draft.says} autoComplete="off" maxLength={L.says} aria-required={isShut || undefined} className="w-full max-md:h-11" error={wrong.says ? t(wrong.says) : null}
          onChange={(event) => change({ says: event.target.value })} data-limit-says=""
        />
      )}
    </Frame>
  )
}

/** More of it until a moment. For good, the limit itself is changed. */
export function MoreDialog({ one, ...props }: RuleDialogProps & { one: OneLimit }) {
  const { t } = useTranslation()
  const id = useId()
  const limit = setOf(props.now).rules.limits.find(sameLimit(one.limit)) ?? one.limit
  const typed = useTyped(`more.${props.orgId}.${one.id}`, () => ({ amount: '', until: endFor(one, serverNow()), why: '' }))
  const { amount: written, until } = typed.now
  const [isAsked, setIsAsked] = useState(false)
  const amount = typedAmount(limit.what, written)
  const isAmount = amount !== null && Number(amount) > 0
  const fault = endFault(until, serverNow())
  return (
    <Frame
      {...props} typed={typed} name="more" title={t('studio.unit.limits.more.title', { limit: wholeName(t, one) })} wide={true} action={t('studio.unit.limits.more.give')} needsWhy
      part={() => {
        setIsAsked(true)
        return !isAmount || fault ? null : { limits: [...others(props.now, limit), { ...limit, more: { amount, until: new Date(until).toISOString() } }] }
      }}
    >
      {limit.more && <p className="text-label-sm" data-limit-more-now="">{t('studio.unit.limits.more.instead', { amount: amountIn(t, limit.what, limit.more.amount) })}</p>}
      <TextField
        id={`${id}-more`} label={t(`studio.unit.limits.more.amount.${limit.what}`)} value={written} inputMode={limit.what === 'money' ? 'decimal' : 'numeric'} autoComplete="off" autoFocus maxLength={20} className="w-full max-md:h-11" onChange={(event) => typed.change({ amount: event.target.value })} data-limit-more-amount=""
        error={isAsked && !isAmount ? t(limit.what === 'money' ? 'studio.unit.limits.wrong.moreMoney' : 'studio.unit.limits.wrong.moreWhole') : null}
      />
      <TextField
        id={`${id}-until`} type="datetime-local" label={t('studio.unit.limits.more.until')} hint={t('studio.unit.limits.more.untilHint', { days: formatNumber(L.moreDays) })} max="2099-12-31T23:59" value={until} className="max-w-full self-start max-md:h-11" onChange={(event) => typed.change({ until: event.target.value })} data-limit-more-until=""
        error={isAsked && fault ? t(`studio.unit.limits.wrong.${fault}`, { days: formatNumber(L.moreDays) }) : null}
      />
    </Frame>
  )
}

export function TakeAwayDialog({ one, ...props }: RuleDialogProps & { one: OneLimit }) {
  const { t } = useTranslation()
  return (
    <Frame {...props} name="no-limit" title={t('studio.unit.limits.away.title', { limit: wholeName(t, one) })} wide={true} action={t('studio.unit.limits.away.button')} part={() => ({ limits: others(props.now, one.limit) })}>
      <p className="text-label-sm">{t('studio.unit.limits.away.text')}</p>
    </Frame>
  )
}
