/** Where the description of the service comes from (CNX-12): a file, an address, or a text that is pasted. Afterwards, what was read. */
import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FileText, LockKeyhole } from 'lucide-react'
import { formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { SaidHere } from '../../changes/parts'
import { FOCUS } from '../../changes/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../../layout'
import { LoadingStatus } from '../../../shell/LoadingState'
import { FIELD, LABEL, Problem } from '../parts'
import type { ServiceRead } from './answers'
import type { NotRead, ServiceSnapshot, ServiceStore } from './service-store'

export const FORMS = ['openapi', 'wsdl', 'curl', 'postman'] as const
export type Form = (typeof FORMS)[number]

/** Which files the browser offers first. The others can be chosen too. */
const FILES: Readonly<Record<Exclude<Form, 'curl'>, string>> = {
  openapi: '.json,.yaml,.yml,.txt,application/json,application/yaml',
  wsdl: '.wsdl,.xml,.txt,application/wsdl+xml,application/xml,text/xml',
  postman: '.json,application/json',
}

/** So many parts that are not there are named. */
const SHOWN_PARTS = 5

export interface FromWhereProps {
  store: ServiceStore
  snapshot: ServiceSnapshot
  form: Form
  onForm(form: Form): void
  /** For the way from the card about commands to the field. */
  field: RefObject<HTMLTextAreaElement>
  /** Who presses the button that starts a reading. */
  onRead(): void
  onAgain(): void
}

export function FromWhere({ store, snapshot, form, onForm, field, onRead, onAgain }: FromWhereProps) {
  const { t } = useTranslation()
  const id = useId()
  const { taken, reading, notRead } = snapshot
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-service-from="">
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.map.service.title')}</h2>
      {taken ? <Taken snapshot={snapshot} onAgain={onAgain} /> : (
        <>
          <p className="text-label">{t('studio.map.service.about')}</p>
          <fieldset className="flex min-w-0 flex-wrap gap-0 self-start rounded-lg border border-[color:var(--border-control)] bg-sunken p-0.5">
            <legend className="sr-only">{t('studio.map.service.form.label')}</legend>
            {FORMS.map((one) => (
              <label key={one} className="relative flex min-h-8 cursor-pointer items-center rounded-md px-3 text-label-sm font-medium text-secondary has-checked:bg-raised has-checked:text-foreground has-checked:shadow-lift-1 has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-default">
                <input type="radio" name={`${id}-form`} value={one} checked={form === one} disabled={reading !== null} onChange={() => onForm(one)} className="absolute inset-0 cursor-pointer opacity-0" data-service-form={one} />
                {t(`studio.map.service.form.${one}`)}
              </label>
            ))}
          </fieldset>
          {form !== 'curl' && <ByFile key={form} form={form} busy={reading !== null} onFile={(file) => { onRead(); void store.readFile(file) }} />}
          {(form === 'openapi' || form === 'wsdl') && <ByAddress key={`${form}-address`} form={form} busy={reading !== null} onAddress={(address) => { onRead(); void store.readAddress(address) }} />}
          {form === 'curl' ? <ByText key="curl" form={form} field={field} busy={reading !== null} onText={(text) => { onRead(); void store.readText(text) }} /> : (
            <details className="min-w-0" data-service-paste="">
              <summary className={SUMMARY}>{t('studio.map.service.paste.open')}</summary>
              <div className="pt-3"><ByText key={form} form={form} busy={reading !== null} onText={(text) => { onRead(); void store.readText(text) }} /></div>
            </details>
          )}
          <p className="text-label-sm text-secondary">{t('studio.map.service.notKept')}</p>
          {reading && <LoadingStatus>{t(`studio.map.service.reading.${reading}`)}</LoadingStatus>}
          {notRead && <WhyNot notRead={notRead} />}
        </>
      )}
    </section>
  )
}

function ByFile({ form, busy, onFile }: { form: Exclude<Form, 'curl'>; busy: boolean; onFile(file: File): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{t(`studio.map.service.file.${form}`)}</label>
      <input
        id={id} type="file" accept={FILES[form]} disabled={busy} data-service-file=""
        onChange={({ target }) => {
          const [file] = target.files ?? []
          // so that the same file can be chosen again after it was repaired
          if (file) { onFile(file); target.value = '' }
        }}
        className={`max-w-full min-w-0 rounded-md text-label-sm file:me-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-[color:var(--border-control)] file:bg-raised file:px-3 file:py-1.5 file:font-medium ${FOCUS}`}
      />
    </div>
  )
}

function ByAddress({ form, busy, onAddress }: { form: 'openapi' | 'wsdl'; busy: boolean; onAddress(address: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [address, setAddress] = useState('')
  const [isMissing, setIsMissing] = useState(false)
  const read = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (address.trim() === '') {
      setIsMissing(true)
      input.current?.focus()
    } else onAddress(address)
  }
  return (
    <form onSubmit={read} noValidate className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{t('studio.map.service.address.label')}</label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input ref={input} id={id} type="url" inputMode="url" dir="ltr" autoComplete="off" spellCheck={false} maxLength={2_000} value={address} aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`} onChange={({ target }) => { setAddress(target.value); setIsMissing(false) }} className={`${FIELD} h-9 min-w-0 flex-1 basis-56`} data-service-address="" data-is-secret="" />
        <SecondaryButton type="submit" disabled={busy} data-read-address="">{t('studio.map.service.address.read')}</SecondaryButton>
      </div>
      {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.map.service.address.missing')}</p>}
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(form === 'wsdl' ? 'studio.map.service.address.hintWsdl' : 'studio.map.service.address.hint')}</p>
    </form>
  )
}

function ByText({ form, field, busy, onText }: { form: Form; field?: RefObject<HTMLTextAreaElement>; busy: boolean; onText(text: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const own = useRef<HTMLTextAreaElement>(null)
  const area = field ?? own
  const [text, setText] = useState('')
  const [isMissing, setIsMissing] = useState(false)
  const read = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (text.trim() === '') {
      setIsMissing(true)
      area.current?.focus()
    } else onText(text)
  }
  return (
    <form onSubmit={read} noValidate className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className={LABEL}>{t(`studio.map.service.paste.${form}`)}</label>
      <textarea
        ref={area} id={id} dir="ltr" rows={form === 'curl' ? 6 : 8} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" value={text} aria-invalid={isMissing || undefined} aria-describedby={[form === 'curl' ? `${id}-hint` : '', isMissing ? `${id}-missing` : ''].filter(Boolean).join(' ') || undefined}
        onChange={({ target }) => { setText(target.value); setIsMissing(false) }} className={`${FIELD} w-full resize-y py-2 font-mono text-label-sm`} data-service-text="" data-is-secret=""
      />
      {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.map.service.paste.missing')}</p>}
      {form === 'curl' && <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.map.service.paste.hint')}</p>}
      <div><SecondaryButton type="submit" disabled={busy} data-read-text="">{t(form === 'curl' ? 'studio.map.service.paste.readCommand' : 'studio.map.service.paste.read')}</SecondaryButton></div>
    </form>
  )
}

function whyNot(t: TFunction, notRead: Exclude<NotRead, { by: 'call' }>): { says: string; detail?: string } {
  if (notRead.by === 'worker') return { says: t('studio.map.service.refused.worker') }
  if (notRead.by === 'address') return { says: t(`studio.map.service.address.refused.${notRead.reason}`, { status: String(notRead.status ?? '') }) }
  // where in the file the mistake is, only the program that read it can say
  return { says: t(`studio.map.service.refused.${notRead.code}`), ...(notRead.code === 'not_readable' && { detail: notRead.message }) }
}

function WhyNot({ notRead }: { notRead: NotRead }) {
  const { t } = useTranslation()
  if (notRead.by === 'call') return <Problem error={notRead.error} />
  const { says, detail } = whyNot(t, notRead)
  return (
    <div data-service-refused={notRead.by === 'address' ? notRead.reason : notRead.by === 'text' ? notRead.code : 'worker'}>
      <Notice>{says}{detail && <span dir="auto" className="mt-1 block font-mono wrap-anywhere">{detail}</span>}</Notice>
    </div>
  )
}

/** "3.1" of `3.1.0`. */
const shortVersion = (version: string): string => version.split('.').slice(0, 2).join('.')

function signInWords(t: TFunction, { in: where, name }: ServiceRead['service']['signIn'][number]): string {
  if (where === 'oauth2') return 'OAuth 2'
  if (where === 'tls') return t('studio.map.service.taken.certificate')
  if (where === 'soap') return t('studio.map.service.taken.inMessage')
  return where === 'http' ? t('studio.map.service.taken.scheme', { name }) : name
}

function Taken({ snapshot: { taken }, onAgain }: { snapshot: ServiceSnapshot; onAgain(): void }) {
  const { t } = useTranslation()
  if (!taken) return null
  const { name, read: { service, operations, missing } } = taken
  const count = operations.length
  const parts: ReactNode[] = [
    ...(name === '' ? [] : [<bdi key="name" className="font-medium text-foreground wrap-anywhere">{name}</bdi>]),
    service.form === 'openapi' ? t('studio.map.service.taken.openapi', { version: shortVersion(service.version ?? '') }) : t(`studio.map.service.taken.${service.form}`),
    t('studio.map.service.taken.operations', { count, number: formatNumber(count) }),
  ]
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="flex min-h-9 min-w-0 flex-1 basis-64 items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-label text-secondary" data-service-taken={service.form}>
          <FileText aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0">{parts.map((part, index) => <span key={index}>{index > 0 && ' · '}{part}</span>)}</span>
        </p>
        <SecondaryButton onClick={onAgain} data-service-again="">{t(service.form === 'curl' ? 'studio.map.service.taken.againCommand' : 'studio.map.service.taken.again')}</SecondaryButton>
      </div>
      <ul className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" data-service-about="">
        {service.addresses[0] && <li className="wrap-anywhere">{t('studio.map.service.taken.address')} <bdi dir="ltr">{service.addresses[0]}</bdi></li>}
        {service.signIn.length > 0 && <li className="wrap-anywhere">{t('studio.map.service.taken.signIn', { names: service.signIn.map((one) => signInWords(t, one)).join(', ') })}</li>}
      </ul>
      {service.taken.length > 0 && service.form !== 'curl' && (
        <p className="flex min-w-0 items-start gap-2 text-label-sm" data-service-keys={service.taken.length}>
          <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{t('studio.map.service.keys.taken', { names: service.taken.map(({ name: own }) => own).join(', ') })}</span>
        </p>
      )}
      <SaidHere>
        {missing.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-service-missing={missing.length}>
            <p>{t('studio.map.service.taken.missing', { count: missing.length, number: formatNumber(missing.length) })}</p>
            <ul className="list-disc ps-5">{missing.slice(0, SHOWN_PARTS).map(({ path, text }) => <li key={path} dir="auto" className="wrap-anywhere">{text}</li>)}</ul>
          </div>
        )}
      </SaidHere>
    </>
  )
}
