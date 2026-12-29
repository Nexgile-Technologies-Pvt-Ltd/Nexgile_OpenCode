/** How the other system shows who it is, and what each way needs to know (docs/agents/event-addresses.md). */
import type { ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Field } from '../../ui/PageField.tsx'
import { type AddressDraft, type Choices, showsPlaces } from '../form.ts'
import { FORMS_BY_HAND, FORMS_KNOWN, formKey } from '../words.ts'

export interface PartProps {
  draft: AddressDraft
  /** What is wrong with a field, by its place. */
  wrongOf(field: string): ReactNode
  set(field: string, part: Partial<AddressDraft>): void
}
interface SignFieldsProps extends PartProps {
  choices: Choices
  /** The package of this address asks for an access key of the area. */
  takesKey: boolean
  /** Places of a message that is known, for the names of events. */
  places: readonly string[]
}

/** With a line of its own where the text has to be the same as in the other system. */
export const PLACES = 'address-places'

// names that are the same in every language
const HASHES = { sha256: 'SHA-256', sha512: 'SHA-512', sha1: 'SHA-1' }
const BASE64 = 'Base64'
const BEGINS = '-----BEGIN CERTIFICATE-----'

export function SignFields({ draft, choices, takesKey, places, wrongOf, set }: SignFieldsProps) {
  const { t } = useTexts()
  const { form } = draft
  const text = (field: 'organization' | 'header' | 'before' | 'signs' | 'time' | 'user' | 'event' | 'id', place: string, isPlace = false): ReactNode => (
    <Field field={place} label={t(`addresses.form.${field}`)} hint={t(`addresses.form.${field}.hint`)} error={wrongOf(place)}>
      {(shared) => <input {...shared} type="text" maxLength={500} autoComplete="off" spellCheck={false} list={isPlace ? PLACES : undefined} value={draft[field]} onChange={(event) => set(place, { [field]: event.target.value })} />}
    </Field>
  )
  const certificates = (at: string): ReactNode => (
    <>
      <Field field={`${at}certificates`} label={t('addresses.form.certificates')} hint={t('addresses.form.certificates.hint')} error={wrongOf(`${at}certificates`)}>
        {(shared) => <textarea {...shared} rows={4} spellCheck={false} placeholder={BEGINS} value={draft.certificates} onChange={(event) => set(`${at}certificates`, { certificates: event.target.value })} className={`${shared.className} py-1 font-mono text-mono-ui`} />}
      </Field>
      <Field field={`${at}names`} label={t('addresses.form.names')} hint={t('addresses.form.names.hint')} error={wrongOf(`${at}names`)}>
        {(shared) => <input {...shared} type="text" autoComplete="off" spellCheck={false} value={draft.names} onChange={(event) => set(`${at}names`, { names: event.target.value })} />}
      </Field>
    </>
  )
  return (
    <div className="space-y-4">
      <Field field="sign.form" label={t('addresses.form.sign')} hint={form === '' ? undefined : t(`${formKey(form)}.hint` as TextKey)} error={wrongOf('sign.form')}>
        {(shared) => (
          <select
            {...shared}
            value={form}
            onChange={(event) => {
              const next = event.target.value as AddressDraft['form']
              // a system that is known says itself where the event and its id stand
              set('sign.form', { form: next, ...((FORMS_KNOWN as readonly string[]).includes(next) && { event: '', id: '' }) })
            }}
          >
            {form === '' && <option value="">{t('addresses.form.sign.choose')}</option>}
            {takesKey && <option value="access_key">{t('addresses.sign.access_key')}</option>}
            <optgroup label={t('addresses.form.sign.known')}>
              {FORMS_KNOWN.map((one) => (
                <option key={one} value={one}>
                  {t(formKey(one))}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('addresses.form.sign.byHand')}>
              {FORMS_BY_HAND.map((one) => (
                <option key={one} value={one} disabled={one === 'certificate' && !choices.certificates && form !== one}>
                  {t(formKey(one))}
                  {one === 'certificate' && !choices.certificates && ` · ${t('addresses.sign.certificate.off')}`}
                </option>
              ))}
            </optgroup>
          </select>
        )}
      </Field>
      {form === 'salesforce' && (
        <>
          {text('organization', 'sign.organization')}
          <label className={`flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 ${choices.certificates || draft.byCertificate ? '' : 'text-secondary'}`}>
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={draft.byCertificate} disabled={!choices.certificates && !draft.byCertificate} onChange={(event) => set('sign.certificate', { byCertificate: event.target.checked })} />
            <span className="min-w-0">{t('addresses.form.byCertificate')}</span>
          </label>
          {draft.byCertificate && certificates('sign.certificate.')}
        </>
      )}
      {form === 'certificate' && certificates('sign.')}
      {form === 'basic' && text('user', 'sign.user')}
      {(form === 'header' || form === 'hmac') && (
        <div className="grid items-end gap-4 sm:grid-cols-2">
          {text('header', 'sign.header')}
          {text('before', 'sign.before')}
        </div>
      )}
      {form === 'hmac' && (
        <>
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <Field field="sign.hash" label={t('addresses.form.hash')} error={wrongOf('sign.hash')}>
              {(shared) => (
                <select {...shared} value={draft.hash} onChange={(event) => set('sign.hash', { hash: event.target.value as AddressDraft['hash'] })}>
                  {Object.entries(HASHES).map(([hash, name]) => (
                    <option key={hash} value={hash}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field field="sign.encoding" label={t('addresses.form.encoding')} error={wrongOf('sign.encoding')}>
              {(shared) => (
                <select {...shared} value={draft.encoding} onChange={(event) => set('sign.encoding', { encoding: event.target.value as AddressDraft['encoding'] })}>
                  <option value="hex">{t('addresses.form.encoding.hex')}</option>
                  <option value="base64">{BASE64}</option>
                </select>
              )}
            </Field>
          </div>
          {text('signs', 'sign.signs')}
          {text('time', 'sign.time', true)}
        </>
      )}
      {showsPlaces(draft) && (
        <div className="grid items-end gap-4 sm:grid-cols-2">
          {text('event', 'event', true)}
          {text('id', 'id', true)}
        </div>
      )}
      <datalist id={PLACES}>
        {places.map((place) => (
          <option key={place} value={place} />
        ))}
      </datalist>
    </div>
  )
}
