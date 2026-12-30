/** Ordering a hosted Runtime (RDY-6): the region, the size, whose key encrypts, the first area, and who administers it. An Owner alone orders. */
import { useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Email, STUDIO_HOSTED_LIMITS as L, STUDIO_HOSTED_PEOPLE, STUDIO_HOSTED_SIZES, type StudioHostedKey, type StudioHostedKeyProvider, type StudioHostedLook, type StudioHostedSize } from '@nexgile/platform-client'
import { browserTimeZone, formatList, timeZones, zoneName } from '../../../format'
import { Notice, PrimaryButton } from '../../../pages/page-parts'
import { Choice, type FormFieldsProps, TextArea, useLine } from '../../../settings/components/form-fields'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { useOnce } from '../../once'
import { FIELD, LABEL } from '../../release/parts'
import { Refused, useHostedForm } from './form'
import { CLOUDS, SIZES } from './words'

type Offer = StudioHostedLook['offer']

/** Each line of a text that says something, once. */
export const linesOf = (text: string): string[] => [...new Set(text.split(/[\n,;]/).map((one) => one.trim()).filter((one) => one !== ''))]

// ── whose key ────────────────────────────────────────────────────────────────

export type KeyField = 'key' | 'provider' | 'keyId'
type KeyFields = Readonly<Record<KeyField, string>>
export const keyFieldsOf = (offer: Offer, key?: { kind: string; provider: string | null; id: string | null }): Record<KeyField, string> => ({
  key: key?.kind ?? 'ours', provider: key?.provider ?? offer.keyProviders[0]?.provider ?? '', keyId: key?.id ?? '',
})
export const checkKey = ({ key, keyId }: KeyFields): FieldProblems<KeyField> => (key === 'own' && keyId.trim() === '' ? { keyId: { key: 'studio.hosted.key.missing' } } : {})
export const keyOf = ({ key, provider, keyId }: KeyFields): StudioHostedKey => (key === 'own' ? { kind: 'own', provider: provider as StudioHostedKeyProvider, id: keyId.trim() } : { kind: 'ours' })
export const KEY_PATHS = { 'key.provider': 'provider', 'key.id': 'keyId' } as const satisfies Record<string, KeyField>

export function KeyChoice<F extends Record<KeyField, string>>({ offer, parts }: { offer: Offer; parts: FormFieldsProps<F, KeyField> }) {
  const { t } = useTranslation()
  const line = useLine(parts)
  const { id, form, busy, onChange } = parts
  const type = (next: Partial<Record<KeyField, string>>) => onChange(next as Partial<F>)
  if (offer.keyProviders.length === 0) return <p className="text-label-sm text-secondary" data-hosted-only-ours="">{t('studio.hosted.key.onlyOurs')}</p>
  const login = offer.keyProviders.find(({ provider }) => provider === form.provider)?.login
  return (
    <>
      <div data-hosted-group="key">
        <Choice
          legend={t('studio.hosted.key.question')} name="hosted-key" value={form.key} busy={busy} onPick={(key) => type({ key })}
          options={[{ value: 'ours', label: t('studio.hosted.key.ours'), hint: t('studio.hosted.key.oursHint') }, { value: 'own', label: t('studio.hosted.key.own'), hint: t('studio.hosted.key.ownHint') }]}
        />
      </div>
      {form.key === 'own' && (
        <div className="flex min-w-0 flex-col gap-3 border-s-2 border-border ps-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-provider`} className={LABEL}>{t('studio.hosted.key.cloud')}</label>
            <select id={`${id}-provider`} value={form.provider} disabled={busy} onChange={(event) => type({ provider: event.target.value })} className={`${FIELD} h-9 w-full max-w-xs`}>
              {offer.keyProviders.map(({ provider }) => <option key={provider} value={provider}>{CLOUDS[provider].name}</option>)}
            </select>
          </div>
          {login && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-label-sm">{t('studio.hosted.key.allow')}</p>
              <ToldValues><ToldValue name="login" label={t('studio.hosted.key.login')} value={login} copy /></ToldValues>
            </div>
          )}
          {line('keyId', t('studio.hosted.key.name'), { mono: true, maxLength: 500, hint: t('studio.hosted.key.nameHint', { example: CLOUDS[form.provider as StudioHostedKeyProvider]?.example ?? '' }) })}
        </div>
      )}
    </>
  )
}

// ── the size ─────────────────────────────────────────────────────────────────

export function SizeChoice({ value, busy, onPick }: { value: string; busy: boolean; onPick(size: StudioHostedSize): void }) {
  const { t } = useTranslation()
  return (
    <Choice
      legend={t('studio.hosted.size.question')} name="hosted-size" value={value as StudioHostedSize} busy={busy} onPick={onPick}
      options={STUDIO_HOSTED_SIZES.map((size) => ({ value: size, label: t('studio.hosted.size.line', { size: t(SIZES[size].name), count: STUDIO_HOSTED_PEOPLE[size] }), hint: t(SIZES[size].hint) }))}
    />
  )
}

// ── the order ────────────────────────────────────────────────────────────────

const FIELDS = ['region', 'size', 'key', 'provider', 'keyId', 'area', 'timeZone', 'groups', 'people'] as const
type OrderField = (typeof FIELDS)[number]
type OrderFields = Readonly<Record<OrderField, string>>
/** The places that the service names. One person or group of many is a place of its own: `administrators.people.0`. */
const PATHS: Readonly<Record<string, OrderField>> = {
  region: 'region', size: 'size', ...KEY_PATHS, 'area.name': 'area', 'area.timeZone': 'timeZone', administrators: 'groups',
  ...Object.fromEntries((['groups', 'people'] as const).flatMap((what) => ['', ...Array.from({ length: L.administrators }, (_, i) => `.${i}`)].map((at) => [`administrators.${what}${at}`, what]))),
}

export function checkOrder(fields: OrderFields): FieldProblems<OrderField> {
  const [groups, people] = [linesOf(fields.groups), linesOf(fields.people)]
  const nobody = people.find((one) => !Email.safeParse(one).success)
  return {
    ...(fields.region === '' && { region: { key: 'studio.hosted.order.regionMissing' } }),
    ...checkKey(fields),
    ...(fields.area.trim() === '' && { area: { key: 'studio.hosted.order.areaMissing' } }),
    ...(groups.length + people.length === 0 && { groups: { key: 'studio.hosted.order.nobody' } }),
    ...(groups.length > L.administrators && { groups: { key: 'studio.hosted.order.tooMany', values: { count: L.administrators } } }),
    ...(people.length > L.administrators && { people: { key: 'studio.hosted.order.tooMany', values: { count: L.administrators } } }),
    ...(nobody !== undefined && { people: { key: 'studio.hosted.order.noEmail', values: { what: nobody } } }),
  }
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border-t border-border pt-4"><h3 id={id} className="text-label font-semibold">{title}</h3>{children}</div>
}

function Form({ client, orgId, offer, onOrdered }: { client: StudioClient; orgId: string; offer: Offer; onOrdered(look: StudioHostedLook): void }) {
  const { t } = useTranslation()
  const once = useOnce()
  const free = offer.regions.filter(({ isFull }) => !isFull)
  const zones = useMemo(() => timeZones(browserTimeZone() ?? 'UTC'), [])
  const { id, fields, parts, problems, busy, error, under, submit } = useHostedForm<OrderField>({
    place: `hosted.order.${orgId}`,
    was: { region: free.length === 1 && offer.regions.length === 1 ? free[0]!.code : '', size: 'small', ...keyFieldsOf(offer), area: '', timeZone: browserTimeZone() ?? 'UTC', groups: '', people: '' },
    check: checkOrder, of: PATHS,
    async send(now) {
      const body = {
        region: now.region, size: now.size as StudioHostedSize, key: keyOf(now), area: { name: now.area.trim(), timeZone: now.timeZone }, administrators: { groups: linesOf(now.groups), people: linesOf(now.people) },
      }
      onOrdered(await once(body, (idempotencyKey) => client.call('studio.hosted.order', { params: { orgId }, body }, { idempotencyKey })))
    },
  })
  const line = useLine(parts)
  if (free.length === 0) return <Notice tone="info"><span data-hosted-full="">{t('studio.hosted.order.full')}</span></Notice>
  return (
    <form noValidate className="flex min-w-0 flex-col gap-4" data-hosted-order="" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <div className="flex min-w-0 flex-col gap-1.5" data-hosted-group="region">
        <Choice
          legend={t('studio.hosted.region.question')} name="hosted-region" value={fields.region} busy={busy} onPick={(region) => parts.onChange({ region })}
          options={offer.regions.map(({ code, name, isFull, goesOutFrom }) => ({ value: code, label: name, disabled: isFull, hint: isFull ? t('studio.hosted.region.isFull') : goesOutFrom.length > 0 ? t('studio.hosted.region.goesOutFrom', { addresses: formatList(goesOutFrom) }) : undefined }))}
        />
        <p className="text-label-sm text-secondary">{t('studio.hosted.region.once')}</p>
        {problems.region && <p className="text-label-sm text-destructive" role="alert">{t(problems.region.key, problems.region.values)}</p>}
      </div>
      <SizeChoice value={fields.size} busy={busy} onPick={(size) => parts.onChange({ size })} />
      <KeyChoice offer={offer} parts={parts} />
      <Group title={t('studio.hosted.order.area')}>
        {line('area', t('studio.hosted.order.areaName'), { maxLength: 200, hint: t('studio.hosted.order.areaHint') })}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-timeZone`} className={LABEL}>{t('studio.hosted.order.timeZone')}</label>
          <select id={`${id}-timeZone`} value={fields.timeZone} disabled={busy} onChange={(event) => parts.onChange({ timeZone: event.target.value })} className={`${FIELD} h-9 w-full max-w-xs`}>
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
          {problems.timeZone && <p className="text-label-sm text-destructive">{t(problems.timeZone.key, problems.timeZone.values)}</p>}
        </div>
      </Group>
      <Group title={t('studio.hosted.order.administrators')}>
        <p className="text-label-sm text-secondary">{t('studio.hosted.order.administratorsHint')}</p>
        <TextArea {...parts} field="groups" rows={2} label={t('studio.hosted.order.groups')} hint={t('studio.hosted.order.groupsHint')} />
        <TextArea {...parts} field="people" rows={2} label={t('studio.hosted.order.people')} hint={t('studio.hosted.order.peopleHint')} />
      </Group>
      <Refused error={error} under={under} />
      <PrimaryButton type="submit" disabled={busy} className="min-h-10 self-start" data-hosted-action="order">{busy ? t('studio.runtimes.busy') : t('studio.hosted.order.do')}</PrimaryButton>
    </form>
  )
}

export function OrderCard({ client, orgId, look: { offer, may, hosted }, onOrdered }: { client: StudioClient; orgId: string; look: StudioHostedLook; onOrdered(look: StudioHostedLook): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-offer={offer.regions.length}>
      <h2 id={id} className={SECTION_TITLE}>{t(hosted ? 'studio.hosted.order.another' : 'studio.hosted.order.title')}</h2>
      <p>{t('studio.hosted.order.intro')}</p>
      <p className="text-label-sm text-secondary">{t('studio.hosted.order.usual')}</p>
      {offer.regions.length === 0 ? <p data-hosted-none="">{t('studio.hosted.order.none')}</p> : may.order ? <Form client={client} orgId={orgId} offer={offer} onOrdered={onOrdered} /> : (
        <p data-hosted-who="">{t('studio.hosted.order.who', { regions: formatList(offer.regions.map(({ name }) => name)) })}</p>
      )}
    </section>
  )
}
