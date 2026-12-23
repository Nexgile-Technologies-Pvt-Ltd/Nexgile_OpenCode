/**
 * The pieces of the Connections page (SRC-2, #896) that take everything they show as props: a connection's card, the
 * rights an administrator gives (one sentence each) with the guide to send, the form's fields, the warning before a
 * credential that could write is stored, and the question what happens to the copies. `ConnectionDialogs.tsx` and
 * `ConnectionsPage.tsx` hold the state and make the calls.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Cable, Check, CircleAlert, CircleHelp, Copy, ExternalLink, TriangleAlert } from 'lucide-react'
import { KNOWLEDGE_CONNECTION_KINDS, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_PLACE_RIGHTS, KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgeConnection, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsCard } from '../components/SettingsCard'
import { formatDate, formatShortDateTime } from '../format'
import { ADDRESS_WORDS, CREDENTIAL_KEYS, endsHint, endsSoon, FAMILY_KEYS, familyOf, hasPlaces, KIND_KEYS, PLACE_RIGHT_KEYS, placeName, problemKey, RIGHT_KEYS, shortPlaceName, STATE_KEYS, tokenHint, type ConnectionField, type ConnectionForm, type Excess, type FormProblems } from './connection-model'
import { firstExpiryDay } from './secret-rules'

const INPUT = 'rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'
const SMALL_BUTTON = 'min-h-9 whitespace-nowrap !px-3 !text-label-sm max-[28rem]:flex-1'

// ── a connection ─────────────────────────────────────────────────────────────

export type CardAction = 'check' | 'edit' | 'states' | 'credential' | 'pause' | 'resume' | 'remove'

export interface ConnectionCardProps {
  connection: KnowledgeConnection
  locale: string
  now: number
  /** The action that runs now: its button says so, and the card's others wait. */
  running: CardAction | null
  /** False while the kill switch is off: nothing that calls the document system works. */
  enabled: boolean
  /** REG-3: what the system's own words for a document's state mean can be said; false while that is switched off, and for a tracker. */
  states: boolean
  onAction(action: CardAction): void
}

const STATE_TONE: Readonly<Record<KnowledgeConnection['state'], string>> = {
  ok: 'bg-success-tint text-success',
  failing: 'bg-destructive-tint text-destructive',
  expired: 'bg-destructive-tint text-destructive',
  paused: 'bg-fill-selected text-secondary',
}

export function ConnectionCard({ connection: c, locale, now, running, enabled, states, onAction }: ConnectionCardProps) {
  const { t } = useTranslation()
  const id = `connection-${c.id}`
  const ends = c.credentialExpiresAt ? formatDate(c.credentialExpiresAt, locale) : null
  const checked = c.lastCheckedAt ? formatShortDateTime(c.lastCheckedAt, locale) : null
  const words = FAMILY_KEYS[familyOf(c.kind)]
  const button = (action: CardAction, label: string, busy: string, off = false, danger = false) => (
    <SecondaryButton
      className={`${SMALL_BUTTON} ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`}
      disabled={running !== null || off}
      aria-label={t('web.settings.connections.actionOf', { action: label, name: c.name })}
      data-connection-action={action}
      onClick={() => onAction(action)}
    >
      {running === action ? busy : label}
    </SecondaryButton>
  )
  return (
    <div data-connection={c.id} data-connection-state={c.state}>
      <SettingsCard
        id={id}
        icon={Cable}
        title={<span className="[overflow-wrap:anywhere]">{c.name}</span>}
        subtitle={<KindAndAddress connection={c} />}
        toolbar={<span className={`inline-flex rounded-full px-2.5 py-1 text-caption font-medium ${STATE_TONE[c.state]}`}>{t(STATE_KEYS[c.state])}</span>}
        footer={
          <div className="flex flex-wrap gap-2">
            {c.state === 'paused'
              ? button('resume', t('web.settings.connections.resume'), t('web.settings.connections.resuming'), !enabled)
              : button('check', t('web.settings.connections.check'), t('web.settings.connections.checking'), !enabled)}
            {button('edit', t('web.settings.connections.edit'), t('web.settings.connections.edit'), !enabled)}
            {states && button('states', t('web.settings.connections.states.open'), t('web.settings.connections.states.open'), !enabled)}
            {button('credential', t('web.settings.connections.replaceCredential'), t('web.settings.connections.replaceCredential'), !enabled)}
            {c.state !== 'paused' && button('pause', t('web.settings.connections.pause'), t('web.settings.connections.pausing'))}
            {button('remove', t('web.settings.connections.remove'), t('web.settings.connections.remove'), false, true)}
          </div>
        }
      >
        {c.state !== 'paused' && c.lastErrorCode && (
          <Finding tone="error" name="problem">{t(problemKey(c.lastErrorCode))}</Finding>
        )}
        {c.missingRights.length > 0 && (
          <Finding tone={c.state === 'ok' ? 'warning' : 'error'} name="missing">
            {t('web.settings.connections.missing', { rights: c.missingRights.join(', ') })}
          </Finding>
        )}
        <ExcessFinding connection={c} />
        {endsSoon(c, now) && c.state !== 'expired' && <Finding tone="warning" name="ends">{t('web.settings.connections.endsSoon', { date: ends })}</Finding>}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-3">
          <Fact label={t('web.settings.connections.credentialLabel')}>
            {ends ? t('web.settings.connections.credentialEnds', { kind: t(CREDENTIAL_KEYS[c.credential]), date: ends }) : t(CREDENTIAL_KEYS[c.credential])}
          </Fact>
          <Fact label={t('web.settings.connections.lastCheck')}>{checked ?? t('web.settings.connections.never')}</Fact>
          <Fact label={t('web.settings.connections.copies')}><span data-connection-files={c.fileCount}>{t(words.copied, { count: c.fileCount, number: formatNumber(c.fileCount, { locale }) })}</span></Fact>
        </dl>

        <div className="flex flex-col gap-2">
          <h3 id={`${id}-places`} className="text-label-sm font-semibold">{t(words.places)}</h3>
          {c.places.length > 0 && <ul aria-labelledby={`${id}-places`} className="flex flex-col divide-y divide-border rounded-md border border-border">
            {c.places.map(place => (
              <li key={place.ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-place={place.ref} data-place-access={place.access}>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium [overflow-wrap:anywhere]">{placeName(place)}</span>
                  {place.name && place.name !== place.ref && <span className="text-caption text-secondary [overflow-wrap:anywhere]">{place.ref}</span>}
                </span>
                <PlaceAccess kind={c.kind} place={place} />
              </li>
            ))}
          </ul>}
          {c.places.length === 0 && <p className="text-label-sm text-secondary">{t(words.noPlaces)}</p>}
          {familyOf(c.kind) === 'jira' && <p className="text-label-sm text-secondary" data-connection-next="">{t('web.settings.connections.jira.next')}</p>}
        </div>
      </SettingsCard>
    </div>
  )
}

/** What the connection leads to, and where that is; Figma has one address for everybody. */
export function KindAndAddress({ connection: c }: { connection: Pick<KnowledgeConnection, 'kind' | 'address' | 'tenant'> }) {
  const { t } = useTranslation()
  const address = c.address ?? c.tenant
  return <>{t(KIND_KEYS[c.kind])}{address && <><span aria-hidden="true"> · </span><span className="[overflow-wrap:anywhere]" data-connection-address="">{address}</span></>}</>
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-secondary">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function PlaceAccess({ kind, place }: { kind: KnowledgeConnectionKind; place: KnowledgeConnection['places'][number] }) {
  const { t } = useTranslation()
  if (place.access === 'none') {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
        {t(FAMILY_KEYS[familyOf(kind)].noAccess, { name: shortPlaceName(place) })}
      </span>
    )
  }
  if (place.access === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1.5 text-secondary">
        <CircleHelp aria-hidden="true" className="size-4 shrink-0" />
        {t('web.settings.connections.notChecked')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-secondary">
      <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
      {t('web.settings.connections.canRead')}
    </span>
  )
}

/** One thing the check found, in words; the tone is also said by the icon's place in front of them. */
function Finding({ tone, name, children }: { tone: 'error' | 'warning'; name: string; children: ReactNode }) {
  const Icon = tone === 'error' ? CircleAlert : TriangleAlert
  return (
    <div
      className={`flex items-start gap-2 rounded-md border px-3 py-2 text-label-sm ${tone === 'error' ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-info-border bg-info-tint text-info-text'}`}
      data-connection-finding={name}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">{children}</div>
    </div>
  )
}

// ── too much ─────────────────────────────────────────────────────────────────

/** The names of what is more than reading: permissions, and the sites, spaces or projects it could write to. */
function ExcessWords({ kind, excess }: { kind: KnowledgeConnectionKind; excess: Excess }) {
  const { t } = useTranslation()
  return (
    <>
      {excess.rights.length > 0 && <p>{t(kind === 'sharepoint' ? 'web.settings.connections.excess.appRights' : 'web.settings.connections.excess.tokenRights', { rights: excess.rights.join(', ') })}</p>}
      {excess.places.length > 0 && <p>{t(FAMILY_KEYS[familyOf(kind)].writes, { places: excess.places.join(', ') })}</p>}
    </>
  )
}

export const excessOf = (c: Pick<KnowledgeConnection, 'excessRights' | 'places'>): Excess => ({ rights: c.excessRights, places: c.places.filter(p => p.writable).map(placeName) })

function ExcessFinding({ connection }: { connection: KnowledgeConnection }) {
  const { t } = useTranslation()
  const excess = excessOf(connection)
  if (excess.rights.length + excess.places.length === 0) return null
  return (
    <Finding tone="warning" name="excess">
      <p className="font-medium">{t('web.settings.connections.excess.title')}</p>
      <ExcessWords kind={connection.kind} excess={excess} />
      <p>{t('web.settings.connections.excess.advice')}</p>
    </Finding>
  )
}

/** Before a credential that can do more than read is stored: what it can do, and that the person may go back. */
export function ExcessQuestion({ kind, excess }: { kind: KnowledgeConnectionKind; excess: Excess }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md border border-info-border bg-info-tint px-3 py-3 text-label-sm text-info-text [overflow-wrap:anywhere]" data-excess-question="">
      <ExcessWords kind={kind} excess={excess} />
      <p>{t('web.settings.connections.excess.question')}</p>
    </div>
  )
}

// ── what the administrator gives ─────────────────────────────────────────────

/** Each right with why it is needed, and the guide to send. `origin`: the address the copied link starts with. */
export function RightsExplained({ kind, origin }: { kind: KnowledgeConnectionKind; origin: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<boolean | null>(null)
  const path = guidePath(CONNECTION_GUIDES[kind])
  const placeRight = KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind]
  const rights: Array<[string, string]> = [...KNOWLEDGE_CONNECTION_RIGHTS[kind].map((right): [string, string] => [right, RIGHT_KEYS[right]]), [placeRight, PLACE_RIGHT_KEYS[placeRight]]]
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-md border border-border bg-sunken p-3 text-label-sm" data-connection-rights={kind}>
      <h3 id={id} className="font-semibold">{t('web.settings.connections.rightsTitle')}</h3>
      <dl className="flex flex-col gap-2">
        {rights.map(([right, key]) => (
          <div key={right} data-right={right}>
            <dt className="font-mono text-caption font-medium [overflow-wrap:anywhere]">{right}</dt>
            <dd className="text-secondary">{t(key)}</dd>
          </div>
        ))}
      </dl>
      <p>{t('web.settings.connections.guideHelp')}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <a href={path} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4" data-connection-guide="">
          {t('web.settings.connections.guideOpen')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
        <SecondaryButton
          className="gap-1.5 !px-3 !text-label-sm"
          onClick={() => {
            const written = navigator.clipboard?.writeText(`${origin}${path}`) ?? Promise.reject(new Error('no clipboard'))
            written.then(() => setCopied(true), () => setCopied(false))
          }}
        >
          <Copy aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.connections.guideCopy')}
        </SecondaryButton>
        <span role="status">{copied === null ? '' : copied ? t('web.settings.connections.guideCopied') : t('web.settings.connections.guideNotCopied', { address: `${origin}${path}` })}</span>
      </div>
    </section>
  )
}

// ── the form ─────────────────────────────────────────────────────────────────

export interface FormFieldsProps {
  /** The start of the fields' ids; `<id>-<field>` is a field's. */
  id: string
  form: ConnectionForm
  /** The problems to show: a field's own once it was left, and the server's. */
  problems: FormProblems
  busy: boolean
  onChange(next: Partial<ConnectionForm>): void
  onLeave(field: ConnectionField): void
}

function useField({ id, form, problems, busy, onChange, onLeave }: FormFieldsProps) {
  const { t } = useTranslation()
  return (field: ConnectionField, label: string, opts: { hint?: string; type?: string; placeholder?: string; mono?: boolean; maxLength?: number; min?: string } = {}) => {
    const { mono = false, hint, ...rest } = opts
    const problem = problems[field]
    return (
      <TextField
        id={`${id}-${field}`}
        label={label}
        hint={hint}
        error={problem ? t(problem.key, problem.values) : null}
        value={form[field]}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        data-connection-field={field}
        onChange={event => onChange({ [field]: event.target.value })}
        onBlur={() => onLeave(field)}
        className={`${mono ? 'font-mono' : ''} ${opts.type === 'date' ? 'w-fit max-w-full' : 'w-full'}`}
        {...rest}
      />
    )
  }
}

function TextArea({ id, field, label, hint, rows, mono = true, form, problems, busy, onChange, onLeave }: FormFieldsProps & { field: ConnectionField; label: string; hint: string; rows: number; mono?: boolean }) {
  const { t } = useTranslation()
  const at = `${id}-${field}`
  const problem = problems[field]
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={at} className="text-label-sm font-medium">{label}</label>
      <textarea
        id={at}
        rows={rows}
        value={form[field]}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${at}-hint ${at}-error` : `${at}-hint`}
        data-connection-field={field}
        onChange={event => onChange({ [field]: event.target.value })}
        onBlur={() => onLeave(field)}
        className={`py-2 ${mono ? 'font-mono' : ''} ${INPUT} ${problem ? 'border-destructive' : 'border-border'}`}
      />
      <p id={`${at}-hint`} className="text-label-sm text-foreground/60">{hint}</p>
      {problem && <p id={`${at}-error`} className="text-label-sm text-destructive [overflow-wrap:anywhere]">{t(problem.key, problem.values)}</p>}
    </div>
  )
}

/** A question with its answers as radio buttons. */
export function Choice<T extends string>({ legend, name, value, options, busy, onPick }: { legend: string; name: string; value: T | null; options: ReadonlyArray<{ value: T; label: string; hint?: string }>; busy: boolean; onPick(value: T): void }) {
  const id = useId()
  return (
    <fieldset className="flex flex-col gap-2" disabled={busy}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      {options.map(option => (
        <div key={option.value} className="flex items-start gap-2 text-label-sm">
          <input
            type="radio"
            id={`${id}-${option.value}`}
            name={`${id}-${name}`}
            value={option.value}
            checked={value === option.value}
            aria-describedby={option.hint ? `${id}-${option.value}-hint` : undefined}
            onChange={() => onPick(option.value)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
            data-choice={`${name}:${option.value}`}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <label htmlFor={`${id}-${option.value}`} className="cursor-pointer">{option.label}</label>
            {option.hint && <span id={`${id}-${option.value}-hint`} className="text-secondary">{option.hint}</span>}
          </span>
        </div>
      ))}
    </fieldset>
  )
}

export function KindChoice({ kind, busy, onPick }: { kind: KnowledgeConnectionKind; busy: boolean; onPick(kind: KnowledgeConnectionKind): void }) {
  const { t } = useTranslation()
  return <Choice legend={t('web.settings.connections.form.kind')} name="kind" value={kind} busy={busy} onPick={onPick} options={KNOWLEDGE_CONNECTION_KINDS.map(value => ({ value, label: t(KIND_KEYS[value]) }))} />
}

export function NameField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useField(props)
  return field('name', t('web.settings.connections.form.name'), { hint: t('web.settings.connections.form.nameHint'), maxLength: KNOWLEDGE_CONNECTION_LIMITS.nameChars })
}

/** Where the system is, and for SharePoint the app in it; nothing for Figma, which has one address. */
export function AddressFields(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useField(props)
  if (props.form.kind === 'figma') return null
  if (props.form.kind !== 'sharepoint') {
    const words = ADDRESS_WORDS[props.form.kind]
    return field('address', t('web.settings.connections.form.address'), {
      hint: t(words.hint),
      placeholder: words.example,
      type: 'url',
      maxLength: KNOWLEDGE_CONNECTION_LIMITS.addressChars,
    })
  }
  return (
    <>
      {field('tenant', t('web.settings.connections.form.tenant'), { hint: t('web.settings.connections.form.tenantHint'), mono: true })}
      <ClientIdField {...props} />
    </>
  )
}

/** SharePoint: the app's id. */
export function ClientIdField(props: FormFieldsProps) {
  const { t } = useTranslation()
  const field = useField(props)
  return field('clientId', t('web.settings.connections.form.clientId'), { hint: t('web.settings.connections.form.clientIdHint'), mono: true })
}

/** The secret, the certificate with its key, or the token; what is typed is never shown again. */
/** `tokenHint` and `endsHint`: other words under the two, where the token is not the one that reads (JSY-2.2). */
export function CredentialFields(props: FormFieldsProps & { tokenHint?: string; endsHint?: string }) {
  const { t } = useTranslation()
  const field = useField(props)
  const { form, busy, onChange } = props
  const certificate = form.kind === 'sharepoint' && form.proof === 'certificate'
  return (
    <>
      {form.kind === 'sharepoint' && (
        <Choice
          legend={t('web.settings.connections.form.proof')}
          name="proof"
          value={form.proof}
          busy={busy}
          onPick={proof => onChange({ proof })}
          options={[
            { value: 'secret', label: t('web.settings.connections.credential.secret') },
            { value: 'certificate', label: t('web.settings.connections.credential.certificate') },
          ]}
        />
      )}
      {form.kind !== 'sharepoint'
        ? field('token', t('web.settings.connections.form.token'), { type: 'password', mono: true, hint: props.tokenHint ?? t(tokenHint(form.kind)) })
        : !certificate && field('secret', t('web.settings.connections.form.secret'), { type: 'password', mono: true, hint: t('web.settings.connections.form.secretHint') })}
      {certificate && (
        <>
          <TextArea {...props} field="certificate" rows={4} label={t('web.settings.connections.form.certificate')} hint={t('web.settings.connections.form.certificateHint')} />
          <TextArea {...props} field="privateKey" rows={4} label={t('web.settings.connections.form.privateKey')} hint={t('web.settings.connections.form.privateKeyHint')} />
        </>
      )}
      {!certificate && field('ends', t('web.settings.connections.form.ends'), { type: 'date', hint: props.endsHint ?? t(endsHint(form.kind)), min: firstExpiryDay(new Date()) })}
    </>
  )
}

export function PlacesField(props: FormFieldsProps) {
  const { t } = useTranslation()
  if (!hasPlaces(props.form.kind)) return null
  const words = FAMILY_KEYS[familyOf(props.form.kind)]
  return (
    <TextArea
      {...props}
      field="places"
      rows={3}
      label={t(words.places)}
      hint={t(words.placesHint)}
    />
  )
}

// ── removing ─────────────────────────────────────────────────────────────────

/** What happens to the copies; nothing is picked beforehand. Without a copy there is nothing to ask. */
export function CopiesQuestion({ kind, files, value, busy, onPick }: { kind: KnowledgeConnectionKind; files: number; value: 'keep' | 'delete' | null; busy: boolean; onPick(value: 'keep' | 'delete'): void }) {
  const { t } = useTranslation()
  const words = FAMILY_KEYS[familyOf(kind)]
  const number = formatNumber(files)
  if (files === 0) return <p className="text-label-sm" data-copies-none="">{t(words.removeNone)}</p>
  return (
    <Choice
      legend={t(words.removeQuestion, { count: files, number })}
      name="copies"
      value={value}
      busy={busy}
      onPick={onPick}
      options={[
        { value: 'keep', label: t('web.settings.connections.removeKeep'), hint: t('web.settings.connections.removeKeepHint') },
        { value: 'delete', label: t(words.removeDelete, { count: files, number }), hint: t('web.settings.connections.removeDeleteHint') },
      ]}
    />
  )
}
