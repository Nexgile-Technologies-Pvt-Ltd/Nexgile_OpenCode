/** Connect a database, or change where one is and how its account signs in (WIS-4). The secret goes to the platform and never comes back. */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_APPS, DATA_FORMS, DATA_LIMITS, DATA_SYSTEM_TITLES, DATA_SYSTEMS, isDataApp, memberAllows, type DataApp, type DataConnection, type DataConnectionBody, type DataConnectionPatch, type DataFormField, type DataSystem, type DataWay } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { PRIVATE_NETWORK_FLAG } from '../../settings/pages/private-network-model'
import { timeZones, zoneName } from '../../format'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { SwitchLine } from '../SwitchLine'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { changedBody, EMPTY_FORM, fieldsOf, formOf, keepsSecret, nameWrongIn, newBody, NO_FIELDS, NONE_CHOSEN, wayOf, wrongIn, type PlaceForm } from './place-form'
import { RelayPlace } from './RelayPlace'
import { DATABASE_PART, dataProblem, TRIED_WITH_MADE_UP } from './words'

/** Fields with a line of help. The same name can want another one at another system. */
const HINTS: ReadonlySet<string> = new Set([
  'snowflake.host', 'bigquery.host', 'databricks.host', 'redshift.host', 'postgresql.host', 'sqlserver.host', 'snowflake.role', 'redshift.role',
  'port', 'warehouse', 'warehouse_id', 'project', 'location', 'account', 'ca', 'user', 'token_url', 'scope', 'tenant', 'sign_in_url', 'region', 'cluster', 'workgroup', 'external_id',
  'key', 'private_key', 'private_key_password', 'certificate', 'certificate_password', 'session_token', 'person_setting',
  ...DATA_APPS.map((system) => `${system}.host`), 'salesforce.client_id', 'sap.client_id', 'servicenow.client_id', 'dynamics.client_id', 'services', 'client', 'language', 'time_zone', 'database.time_zone',
])
export function hintKey(system: DataSystem, field: string): string | null {
  const own = [`${system}.${field}`, ...(isDataApp(system) ? [] : [`database.${field}`]), field].find((name) => HINTS.has(name))
  return own === undefined ? null : `web.data.hints.${own}`
}
export const fieldKey = (field: string): string => `web.data.fields.${field}`

const DATABASES = DATA_SYSTEMS.filter((system) => !isDataApp(system))
const USUAL_PORTS: Partial<Record<DataSystem, number>> = { postgresql: 5432, redshift: 5439, sqlserver: 1433, sap: 443 }
/** What a file of a key or a certificate is called. */
const FILES = '.pem,.p8,.key,.crt,.cer,.json,application/json,application/x-pem-file'

interface FieldProps {
  id: string
  field: DataFormField
  system: DataSystem
  value: string
  isSecret?: boolean
  /** One is there already and stays when this is left empty. */
  isKept?: boolean
  problem: string | null
  busy: boolean
  onChange(value: string): void
}
function OneField({ id, field: { name, type, isRequired }, system, value, isSecret = false, isKept = false, problem, busy, onChange }: FieldProps) {
  const { t } = useTranslation()
  const file = useRef<HTMLInputElement>(null)
  const given = hintKey(system, name)
  const hint = [isKept && t('web.data.form.secretKept'), given && t(given)].filter(Boolean).join(' ')
  const at = `${id}-${name}`
  const label = isRequired ? t(fieldKey(name)) : t('web.data.form.optional', { field: t(fieldKey(name)) })
  const shared = { ...saidOf(at, hint !== '', problem), value, disabled: busy, spellCheck: false, autoCapitalize: 'none', 'data-field': name, 'data-is-secret': isSecret ? '' : undefined }
  const take = async (chosen: File | undefined) => {
    if (!chosen) return
    // one that is much too large is no key: its name in the field gets the words about a wrong key
    onChange(chosen.size > DATA_LIMITS.secretChars ? chosen.name : await chosen.text().catch(() => chosen.name))
  }
  return (
    <Labelled id={at} label={label} {...(hint !== '' && { hint })} problem={problem}>
      {type === 'long'
        ? (
            <>
              <textarea {...shared} rows={3} autoComplete="off" onChange={({ target }) => onChange(target.value)} className={`${FIELD} w-full py-1.5 font-mono`} />
              <span className="flex">
                <SecondaryButton disabled={busy} onClick={() => file.current?.click()} className="min-h-8 px-3 pointer-coarse:min-h-11" aria-label={t('web.data.form.chooseFileFor', { field: t(fieldKey(name)) })} data-choose-file={name}>{t('web.data.form.chooseFile')}</SecondaryButton>
                <input
                  ref={file} type="file" accept={FILES} className="sr-only" tabIndex={-1} aria-hidden="true" data-file={name}
                  onChange={({ target }) => {
                    void take(target.files?.[0])
                    // the same file can be chosen again after it was changed
                    target.value = ''
                  }}
                />
              </span>
            </>
          )
        : name === 'time_zone'
          ? (
              <select {...shared} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full`}>
                <option value="">{t('web.data.form.clockUnsaid')}</option>
                {timeZones(value === '' ? 'UTC' : value).map((one) => <option key={one} value={one}>{zoneName(one)}</option>)}
              </select>
            )
        : (
            <input
              {...shared} type={isSecret ? 'password' : 'text'} autoComplete="off" {...(isSecret && KEY_FIELD)} inputMode={type === 'number' ? 'numeric' : undefined} maxLength={type === 'number' ? 5 : 2_000}
              placeholder={name === 'port' && USUAL_PORTS[system] !== undefined ? String(USUAL_PORTS[system]) : undefined} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 ${type === 'number' ? 'w-28' : 'w-full'}`}
            />
          )}
    </Labelled>
  )
}

const Kinds = ({ systems }: { systems: readonly DataSystem[] }) => systems.map((one) => <option key={one} value={one}>{DATA_SYSTEM_TITLES[one]}</option>)

interface ConnectDialogProps {
  /** The one that is changed. Null: a new one. */
  before: DataConnection | null
  /** Of a new one: the system that is meant. It can be changed. */
  system?: DataSystem | null
  /** Systems that are no database can be chosen too (ACR-8). */
  hasApps: boolean
  mayBePlain: boolean
  onClose(): void
  onConnect(body: DataConnectionBody): Promise<void>
  onChange(body: DataConnectionPatch): Promise<void>
}

export function ConnectDialog({ before, system: meant = null, hasApps, mayBePlain, onClose, onConnect, onChange }: ConnectDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const mayChoose = useFlag(PRIVATE_NETWORK_FLAG, org.orgId) && memberAllows(org, 'org.update')
  const [form, setForm] = useState<PlaceForm>(() => (before ? formOf(before) : meant ? { ...EMPTY_FORM, system: meant } : EMPTY_FORM))
  // what is wrong is said when somebody wants to go on, and goes with the next letter in that field
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({})
  const isWrongNew = useRef(false)
  const [isMoreOpen, setMoreOpen] = useState(false)
  const [isTyped, setTyped] = useState(false)
  const { busy, error, run, clear } = useStep()
  useUnsaved(isTyped, 'web.data.form.leaving', DATABASE_PART)
  const { system } = form
  // behind a relay, and not for this person to change: only what it is called
  const isFixed = form.behind !== null && !mayChoose
  const way = wayOf(form)
  const { place, signIn, secret, more } = isFixed ? NO_FIELDS : fieldsOf(form)
  const isPlainOffered = mayBePlain && form.behind === null
  const isKept = before !== null && keepsSecret(form, before)
  const said = (name: string): string | null => (wrong[name] ? t(wrong[name]) : null)

  const change = (next: Partial<PlaceForm>, field?: string) => {
    setTyped(true)
    clear()
    setForm((last) => ({ ...last, ...next }))
    setWrong((last) => (field === undefined ? {} : Object.fromEntries(Object.entries(last).filter(([name]) => name !== field))))
  }
  const show = (found: Readonly<Record<string, string>>) => {
    setWrong(found)
    if (more.some(({ name }) => found[name])) setMoreOpen(true)
    isWrongNew.current = true
  }
  // the first one that is wrong, in the order of the page; while the platform is asked no field can have the focus
  useEffect(() => {
    if (busy || !isWrongNew.current) return
    isWrongNew.current = false
    document.querySelector<HTMLElement>('[data-settings-dialog="data-connect"] [aria-invalid="true"]')?.focus()
  }, [busy, wrong])
  const submit = () => {
    const found = isFixed ? nameWrongIn(form) : wrongIn(form, before)
    if (Object.keys(found).length > 0) return show(found)
    const body = before ? changedBody(form, before, isFixed) : null
    if (before && !body) return onClose()
    run(async () => {
      try {
        await (body ? onChange(body) : onConnect(newBody(form)))
      } catch (refused) {
        const { wrong: named } = dataProblem(refused)
        if (named) show(named)
        throw refused
      }
    })
  }
  const line = (field: DataFormField, isSecret = false) => (
    <OneField
      key={field.name} id={id} field={field} system={system} isSecret={isSecret} isKept={isSecret && isKept && field.isRequired} busy={busy} problem={said(field.name)} value={(isSecret ? form.secrets : form.values)[field.name] ?? ''}
      onChange={(value) => (isSecret ? change({ secrets: { ...form.secrets, [field.name]: value } }, field.name) : change({ values: { ...form.values, [field.name]: value } }, field.name))}
    />
  )
  const notTried = before === null && TRIED_WITH_MADE_UP.has(system) ? t('web.data.form.notTried', { system: DATA_SYSTEM_TITLES[system] }) : ''
  return (
    <SettingsDialog
      name="data-connect" wide scrollBody busy={busy} title={before ? t('web.data.form.changeTitle', { name: before.name }) : t(isDataApp(system) ? 'web.data.apps.title' : 'web.data.form.title')} description={<p>{t(isDataApp(system) ? 'web.data.form.aboutApp' : 'web.data.form.about')}</p>} onClose={onClose} onSubmit={submit}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.form.saving' : before ? 'web.data.form.save' : 'web.data.form.connect')}</PrimaryButton></>}
    >
      <Labelled id={`${id}-system`} label={t('web.data.form.system')} hint={notTried}>
        {/* where it is and what it is belong together: another system is another connection */}
        <select {...saidOf(`${id}-system`, notTried !== '', null)} value={system} disabled={busy || before !== null} onChange={({ target }) => change({ system: target.value as DataSystem, ...(form.behind && { behind: NONE_CHOSEN, certificateName: '' }) })} className={`${FIELD} h-9 w-full`} data-field="system">
          {hasApps
            ? (
                <>
                  <optgroup label={t('web.data.form.databases')}><Kinds systems={DATABASES} /></optgroup>
                  <optgroup label={t('web.data.form.apps')}><Kinds systems={DATA_APPS} /></optgroup>
                </>
              )
            : <Kinds systems={DATABASES} />}
        </select>
      </Labelled>
      <Labelled id={`${id}-name`} label={t('web.data.form.name')} hint={t('web.data.form.nameHint')} problem={said('name')}>
        <input {...saidOf(`${id}-name`, true, said('name'))} type="text" dir="auto" autoComplete="off" maxLength={DATA_LIMITS.nameChars} value={form.name} disabled={busy} onChange={({ target }) => change({ name: target.value }, 'name')} className={`${FIELD} h-9 w-full`} data-field="name" />
      </Labelled>
      <Labelled id={`${id}-about`} label={t('web.data.form.optional', { field: t('web.data.form.what') })} hint={t('web.data.form.whatHint')} problem={said('about')}>
        <input {...saidOf(`${id}-about`, true, said('about'))} type="text" dir="auto" autoComplete="off" maxLength={DATA_LIMITS.aboutChars} value={form.about} disabled={busy} onChange={({ target }) => change({ about: target.value }, 'about')} className={`${FIELD} h-9 w-full`} data-field="about" />
      </Labelled>
      {(mayChoose || form.behind !== null || before?.relay) && <RelayPlace id={id} orgId={org.orgId} form={form} before={before} mayChoose={mayChoose} busy={busy} problem={said('relaySystemId')} onChange={(next) => change(next, 'relaySystemId')} />}
      {place.map((field) => line(field))}
      {!isFixed && !form.behind?.signsIn && DATA_FORMS[system].ways.length > 1 && (
        <Labelled id={`${id}-way`} label={t('web.data.form.way')}>
          <select id={`${id}-way`} value={way} disabled={busy} onChange={({ target }) => change({ ways: { ...form.ways, [system]: target.value as DataWay } })} className={`${FIELD} h-9 w-full`} data-field="way">
            {DATA_FORMS[system].ways.map((one) => <option key={one.way} value={one.way}>{t(`web.data.ways.${one.way}`)}</option>)}
          </select>
        </Labelled>
      )}
      {signIn.map((field) => line(field))}
      {secret.map((field) => line(field, true))}
      {(more.length > 0 || isPlainOffered) && (
        <details open={isMoreOpen} onToggle={({ currentTarget }) => setMoreOpen(currentTarget.open)} className="min-w-0 rounded-md border border-border px-3 py-2" data-more="">
          <summary className="cursor-pointer text-label-sm font-medium pointer-coarse:py-2">{t('web.data.form.more')}</summary>
          <div className="flex min-w-0 flex-col gap-4 pt-3 pb-1">
            {more.map((field) => line(field))}
            {isPlainOffered && <SwitchLine label={t('web.data.form.plain')} hint={t('web.data.form.plainHint')} checked={form.isPlain} disabled={busy} onChange={(isPlain) => change({ isPlain })} name="plain" />}
          </div>
        </details>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}
