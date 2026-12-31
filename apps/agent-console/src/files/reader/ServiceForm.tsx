/** Connects a service of another company that reads pages, changes how it is connected, and takes it away: the setting `pageServices.<service>`. */
import { useRef, useState } from 'react'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type KeyIn, KEY_SERVICES, missingIn, placesOf, type ServiceDraft, serviceDraft, type ServiceField, serviceValue, type SignIn } from './draft.ts'
import type { PageReading, Service } from './known.ts'
import { TryReader } from './TryReader.tsx'

const WRONG = '[aria-invalid="true"]:is(input, select)'
const PLAIN = { spellCheck: false, autoComplete: 'off', autoCapitalize: 'none', dir: 'ltr' } as const

interface ServiceProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<PageReading>
  now: PageReading
  service: Service
}
interface ButtonProps extends Omit<ServiceProps, 'me'> {
  forSending: SettingButtonProps
}

export function ServiceButtons({ me, ...props }: ServiceProps) {
  const { t } = useTexts()
  const { area, known, now, service } = props
  const { known: list, settings, shared } = useSettings(area, me, () => void known.refresh())
  if (!list.data) return null
  const name = `pageServices.${service.id}`
  const setting = settings.find((one) => one.name === name) ?? { name, value: null, from: 'nothing', file: null, may: 'free', second: 'never', forRuns: 'at_once', change: null, problem: null }
  if (setting.may === 'locked') return <p className="text-secondary">{t('reads.service.locked')}</p>
  const forSending: SettingButtonProps = { ...shared, setting }
  return (
    <div className="space-y-2">
      {shared.proposals.some((one) => one.name === name) && <p id={waitsId(name)}>{t('changes.waits')}</p>}
      <div className="flex flex-wrap gap-2">
        <Connect {...props} forSending={forSending} />
        {service.now && now.setting.by !== service.id && <TakeAway {...props} forSending={forSending} />}
      </div>
    </div>
  )
}

function Connect({ area, known, service, forSending }: ButtonProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const sending = useSending(forSending)
  const box = useRef<HTMLDivElement>(null)
  /** When the dialog opened: when no answer came, the page knows of the connection before the dialog does. */
  const wasThere = useRef(false)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<ServiceDraft>(() => serviceDraft(service, language))
  const [wrong, setWrong] = useState<ReturnType<typeof missingIn>>(new Map())
  const { id, title, now } = service
  const set = (next: Partial<ServiceDraft>, ...healed: ServiceField[]): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => !healed.includes(field))))
  }
  const say = (field: ServiceField): string | null => {
    const key = wrong.get(field)
    return key ? t(key) : null
  }
  /** A made-up page goes there without the yes, which is about the pages of the area. */
  const isReady = (isTrial = false): boolean => {
    const missing = missingIn(service, draft)
    if (isTrial) missing.delete('agreed')
    setWrong(missing)
    if (missing.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
    return missing.size === 0
  }
  return (
    <ReasonDialog
      label={t(now ? 'reads.connect.change' : 'reads.connect')}
      named={`${t(now ? 'reads.connect.change' : 'reads.connect')}: ${title}`}
      confirmLook="main"
      offBecause={sending.offBecause}
      title={t(now ? 'reads.connect.change.title' : 'reads.connect.title', { service: title })}
      confirm={t(now ? 'changes.change.now' : 'reads.connect.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody has filled in before stays, except the yes, as long as it is about the same connection
        setDraft({ ...(sending.isNew ? serviceDraft(service, language) : draft), isAgreed: false })
        setWrong(new Map())
        wasThere.current = now !== null
        sending.open()
      }}
      isReady={() => isReady()}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: area.id, name: forSending.setting.name }, body: { value: serviceValue(service, draft), replaces, reason, ...sending.knows } }))}
      failed={sending.failed}
      refresh={forSending.refresh}
      at={forSending.at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() || wasThere.current ? sending.said() : t('reads.connect.said'))}
      onDone={forSending.refresh}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('reads.connect.what', { service: title })}</p>
        <Fields area={area} service={service} draft={draft} set={set} say={say} />
        <div className="rounded-lg border border-subtle px-3 py-2">
          <TryReader area={area} known={known} by={id} name={title} settings={() => (isReady(true) ? serviceValue(service, draft) : null)} />
        </div>
        <Tick field="agreed" label={t('reads.yes', { service: title })} error={say('agreed')} isOn={draft.isAgreed} set={(isAgreed) => set({ isAgreed }, 'agreed')} />
      </div>
    </ReasonDialog>
  )
}

interface FieldsProps {
  area: AreaOfMe
  service: Service
  draft: ServiceDraft
  set(next: Partial<ServiceDraft>, ...healed: ServiceField[]): void
  say(field: ServiceField): string | null
}

function Fields({ area, service, draft, set, say }: FieldsProps) {
  const { t, language } = useTexts()
  const { id, needsAddress, addressExample, signIn, extras, mostExtras, pricesAt, keyAt, keyForm } = service
  const address = (
    <Field field="address" label={t(needsAddress ? 'memoryService.address' : 'memoryService.address.other')} hint={t(needsAddress ? 'memoryService.address.own' : 'memoryService.address.region', { example: addressExample })} error={say('address')}>
      {(shared) => <input {...shared} {...PLAIN} value={draft.address} maxLength={2000} inputMode="url" aria-required={needsAddress} onChange={(event) => set({ address: event.target.value }, 'address')} />}
    </Field>
  )
  return (
    <>
      {needsAddress && address}
      {signIn.length > 1 && (
        <Field field="signIn" label={t('memoryService.signIn')} hint={draft.signIn === 'key' ? undefined : t('memoryService.signIn.hint')} error={null}>
          {(shared) => (
            <select {...shared} value={draft.signIn} onChange={(event) => set({ signIn: event.target.value as SignIn }, 'key', 'client')}>
              {signIn.map((way) => (
                <option key={way} value={way}>
                  {t(`memoryService.signIn.${way}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {placesOf(service, draft.signIn).map(({ name, example, choices, isOptional }) => (
        <div key={name}>
          <Field field={name} label={t(`reads.place.${name}`)} hint={t(isOptional ? 'memoryService.field.optional' : 'memoryService.field.hint', { example })} error={say(name)}>
            {(shared) => (
              <input {...shared} {...PLAIN} value={draft.place[name] ?? ''} maxLength={500} aria-required={!isOptional} {...(choices.length > 0 && { list: `${id}-${name}` })} onChange={(event) => set({ place: { ...draft.place, [name]: event.target.value } }, name)} />
            )}
          </Field>
          {choices.length > 0 && (
            <datalist id={`${id}-${name}`}>
              {choices.map((one) => (
                <option key={one} value={one} />
              ))}
            </datalist>
          )}
        </div>
      ))}
      {draft.signIn === 'key' && <WhereKey area={area} draft={draft} set={set} error={say('key')} keyAt={keyAt} keyForm={keyForm} />}
      {!needsAddress && address}
      {extras.length > 0 && (
        <Field field="extras" label={t('reads.extras')} hint={t(mostExtras === 1 && extras.length > 1 ? 'reads.extras.one' : 'reads.extras.hint')} error={null}>
          {(shared) => (
            <select {...shared} value={draft.extras[0] ?? ''} onChange={(event) => set({ extras: extras.filter((extra) => extra === event.target.value) })}>
              {extras.map((extra) => (
                <option key={extra} value={extra}>
                  {t(`reads.extras.${extra}`)}
                </option>
              ))}
              <option value="">{t('reads.extras.none')}</option>
            </select>
          )}
        </Field>
      )}
      <div>
        <Field field="price" label={t('reads.price')} hint={t('reads.price.hint', { example: dollarsIn(language, '10.00') })} error={say('price')}>
          {(shared) => <input {...shared} inputMode="decimal" autoComplete="off" maxLength={20} aria-required value={draft.price} onChange={(event) => set({ price: event.target.value }, 'price')} />}
        </Field>
        <Outside href={pricesAt}>{t('reads.price.where')}</Outside>
      </div>
    </>
  )
}

/** A secret of the area by its name, or a place in a key service. The key itself is typed on the page of the secrets. */
function WhereKey({ area, draft: { keyIn, keyAt }, set, error, keyAt: where, keyForm }: Pick<FieldsProps, 'area' | 'draft' | 'set'> & { error: string | null } & Pick<Service, 'keyAt' | 'keyForm'>) {
  const { t } = useTexts()
  const isPossible = isHere({ feature: 'connections' }, area) && maySee({ needs: 'secrets.choices' }, area.roles)
  const { data } = useAnswer('secrets.choices', { params: { area: area.id } }, { waits: !isPossible })
  const secrets = data?.secrets.filter(({ name, hasValue }) => hasValue || (keyIn === 'named' && name === keyAt)) ?? []
  const chosen = keyIn === null ? '' : keyIn === 'named' ? `named ${keyAt}` : keyIn
  const isElsewhere = keyIn !== null && keyIn !== 'named'
  return (
    <div className="space-y-4">
      <div>
        <Field field="key" label={t('reads.key')} hint={[t(secrets.length === 0 ? 'reads.key.hint.none' : 'reads.key.hint'), keyForm && t(`memoryService.key.${keyForm}`)].filter(Boolean).join(' ')} error={isElsewhere ? null : error}>
          {(shared) => (
            <select
              {...shared}
              aria-required
              value={chosen}
              onChange={({ target: { value } }) => set(value.startsWith('named ') ? { keyIn: 'named', keyAt: value.slice(6) } : { keyIn: value === '' ? null : (value as KeyIn), keyAt: '' }, 'key')}
            >
              <option value="">{t('reads.key.choose')}</option>
              {secrets.map(({ name, title }) => (
                <option key={name} value={`named ${name}`}>
                  {t('secrets.choice.shared', { name: visible(title ?? name) })}
                </option>
              ))}
              {KEY_SERVICES.map((one) => (
                <option key={one} value={one}>
                  {t(`memoryService.keyWay.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Outside href={where}>{t('memoryService.key.where')}</Outside>
      </div>
      {isElsewhere && (
        <Field key={keyIn} field="keyAt" label={t('memoryService.place')} hint={t(keyIn === 'vault' ? 'memoryService.place.vault' : keyIn === 'google' ? 'memoryService.place.google' : 'memoryService.place.name')} error={error}>
          {(shared) => <input {...shared} {...PLAIN} value={keyAt} maxLength={1000} aria-required onChange={(event) => set({ keyAt: event.target.value }, 'key')} />}
        </Field>
      )}
    </div>
  )
}

const Outside = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-6 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
    {children}
  </a>
)

function TakeAway({ area, service: { id, title }, forSending }: ButtonProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const sending = useSending(forSending)
  return (
    <ReasonDialog
      label={t('reads.takeAway')}
      named={`${t('reads.takeAway')}: ${title}`}
      confirmLook="danger"
      offBecause={sending.offBecause}
      title={t('reads.takeAway.title', { service: title })}
      confirm={t('reads.takeAway')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: forSending.setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={forSending.refresh}
      at={forSending.at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? sending.said() : t('reads.takeAway.said'))}
      onDone={forSending.refresh}
      goesAway={() => document.querySelector<HTMLElement>(`[data-reader="${id}"] button`)}
    >
      <p className="text-label">{t('reads.takeAway.what')}</p>
    </ReasonDialog>
  )
}
