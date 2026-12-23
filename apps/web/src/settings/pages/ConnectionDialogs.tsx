/**
 * The dialogs of the Connections page (SRC-2, #896):
 *
 * - **Connect a system**: the kind, what the administrator gives (each right in one sentence, with the guide to
 *   send), the fields and the chosen places. The service signs in before it stores anything; what it refuses shows under
 *   the field it is about. When the credential could do more than read, the dialog names what is too much and asks; only
 *   then the same request is sent again with the answer.
 * - **Change**: the name and the places. **Replace the credential**: the same credential fields, with the same question.
 * - **Remove**: what happens to the copies, with their number; nothing is picked beforehand.
 *
 * A credential lives only in a dialog's state. It is emptied when the dialog saves or closes, and never put in a URL,
 * browser storage, `console` or a crash report.
 */
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type KnowledgeConnection } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCountdown } from '../components/use-countdown'
import { reportSettingsProblem } from '../settings-crash'
import {
  connectionProblem,
  connectProblems,
  createBody,
  credentialBody,
  credentialFormProblems,
  emptyForm,
  FAMILY_KEYS,
  familyOf,
  hasProblems,
  KIND_KEYS,
  linesOf,
  nameProblem,
  placesProblem,
  withoutCredential,
  type ConnectionField,
  type ConnectionForm,
  type ConnectionProblem,
  type FormProblems,
} from './connection-model'
import { AddressFields, ClientIdField, CopiesQuestion, CredentialFields, ExcessQuestion, KindChoice, NameField, PlacesField, RightsExplained, type FormFieldsProps } from './ConnectionParts'

const report = (error: unknown, problem: ConnectionProblem) => {
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
}

const FIELD_LABELS: Readonly<Record<Exclude<ConnectionField, 'places'>, string>> = {
  name: 'web.settings.connections.form.name',
  tenant: 'web.settings.connections.form.tenant',
  clientId: 'web.settings.connections.form.clientId',
  address: 'web.settings.connections.form.address',
  secret: 'web.settings.connections.form.secret',
  certificate: 'web.settings.connections.form.certificate',
  privateKey: 'web.settings.connections.form.privateKey',
  token: 'web.settings.connections.form.token',
  ends: 'web.settings.connections.form.ends',
}

/**
 * A form's state: what is typed, the problems to show, the answer of the last send, and one send at a time. `check` is
 * what the form itself finds wrong; `send` makes the request.
 */
function useConnectionForm(initial: ConnectionForm, check: (form: ConnectionForm) => FormProblems, send: (form: ConnectionForm, accepted: boolean) => Promise<void>) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState(initial)
  const [left, setLeft] = useState<ReadonlySet<ConnectionField> | 'all'>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const running = useRef(false)
  const wait = useCountdown()
  const own = check(form)
  const shown: FormProblems = { ...problem?.fieldProblems }
  for (const field of Object.keys(own) as ConnectionField[]) if (left === 'all' || left.has(field)) shown[field] = own[field]
  const errors = useErrorSummary(
    Object.entries({ ...FIELD_LABELS, places: FAMILY_KEYS[familyOf(form.kind)].places }).map(([field, label]) => {
      const found = shown[field as ConnectionField]
      return { id: `${id}-${field}`, label: t(label), message: found ? t(found.key, found.values) : null }
    }),
  )

  function change(next: Partial<ConnectionForm>) {
    setForm(current => ({ ...current, ...next }))
    setProblem((current) => {
      if (!current?.fieldProblems) return null
      // the server's word about a field holds until that field changes
      const rest = Object.fromEntries(Object.entries(current.fieldProblems).filter(([field]) => !(field in next)))
      return hasProblems(rest) ? { ...current, fieldProblems: rest } : null
    })
  }

  async function submit(accepted = false) {
    if (running.current || wait.left > 0) return
    if (hasProblems(own)) {
      setLeft('all')
      errors.show(true)
      return
    }
    running.current = true
    setBusy(true)
    // the question stays while the answer to it is sent
    if (!accepted) setProblem(null)
    try {
      await send(form, accepted)
      setForm(withoutCredential)
    } catch (error) {
      const found = connectionProblem(error, form)
      report(error, found)
      setProblem(found.silent ? null : found)
      if (found.fieldProblems) errors.show(true)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const fields: FormFieldsProps = {
    id,
    form,
    problems: shown,
    busy,
    onChange: change,
    onLeave: field => setLeft(current => (current === 'all' || current.has(field) ? current : new Set([...current, field]))),
  }
  return {
    fields,
    form,
    busy,
    summary: errors.summary,
    excess: problem?.excess ?? null,
    problem: problem && !problem.fieldProblems && !problem.excess ? problem : null,
    waiting: wait.left,
    change,
    submit,
    back: () => setProblem(null),
    clear: () => setForm(withoutCredential),
  }
}
type FormState = ReturnType<typeof useConnectionForm>

/** Cancel and the form's button; after the question about rights, Back and the answer. */
function FormActions({ state, label, busyLabel, acceptLabel, onClose }: { state: FormState; label: string; busyLabel: string; acceptLabel?: string; onClose(): void }) {
  const { t } = useTranslation()
  if (state.excess && acceptLabel) {
    return (
      <>
        <SecondaryButton onClick={state.back} disabled={state.busy}>{t('web.settings.connections.back')}</SecondaryButton>
        <DangerButton type="submit" disabled={state.busy} data-connection-accept="">{state.busy ? busyLabel : acceptLabel}</DangerButton>
      </>
    )
  }
  return (
    <>
      {/* The press keeps the focus in the field: the message a left field shows would move the button away from the click */}
      <SecondaryButton onClick={onClose} onMouseDown={event => event.preventDefault()} disabled={state.busy}>{t('cloud.common.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={state.busy || state.waiting > 0} data-connection-save="">
        {state.busy ? busyLabel : state.waiting > 0 ? t('web.settings.connections.saveIn', { seconds: state.waiting }) : label}
      </PrimaryButton>
    </>
  )
}

/** The question replaces the form's fields, which stay as they are for Back: that leads to the credential, which is what to change. */
function useFocusQuestion({ excess, form, fields }: FormState) {
  const ref = useRef<HTMLDivElement>(null)
  const asked = useRef(false)
  const open = excess !== null
  const credential = `${fields.id}-${form.kind !== 'sharepoint' ? 'token' : form.proof === 'secret' ? 'secret' : 'certificate'}`
  useLayoutEffect(() => {
    if (open) ref.current?.focus()
    else if (asked.current) document.getElementById(credential)?.focus()
    asked.current = open
  }, [open, credential])
  return ref
}

export function ConnectDialog({ taken, onConnected, onClose }: { taken: readonly string[]; onConnected(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const state = useConnectionForm(emptyForm(), form => connectProblems(form, taken, new Date()), async (form, accepted) => {
    const { connection } = await platform.call('specs.knowledgeConnections.create', { params: { orgId: org.orgId }, body: createBody(form, accepted) }, { idempotencyKey: createIdempotencyKey() })
    onConnected(connection)
  })
  const question = useFocusQuestion(state)
  const close = () => {
    if (state.busy) return
    state.clear()
    onClose()
  }
  return (
    <SettingsDialog
      name="connect"
      wide="lg"
      scrollBody
      title={t(state.excess ? 'web.settings.connections.excess.title' : 'web.settings.connections.connectTitle')}
      description={state.excess ? undefined : <p>{t('web.settings.connections.connectHelp')}</p>}
      busy={state.busy}
      onClose={close}
      onSubmit={() => void state.submit(state.excess !== null)}
      actions={<FormActions state={state} label={t('web.settings.connections.connect')} busyLabel={t('web.settings.connections.connecting')} acceptLabel={t('web.settings.connections.excess.connect')} onClose={close} />}
    >
      {state.excess ? (
        <div ref={question} tabIndex={-1} className="outline-none"><ExcessQuestion kind={state.form.kind} excess={state.excess} /></div>
      ) : (
        <>
          {state.summary}
          <KindChoice kind={state.form.kind} busy={state.busy} onPick={kind => state.change({ ...withoutCredential(state.form), kind, places: '' })} />
          <RightsExplained key={state.form.kind} kind={state.form.kind} origin={window.location.origin} />
          <NameField {...state.fields} />
          <AddressFields {...state.fields} />
          <CredentialFields {...state.fields} />
          <PlacesField {...state.fields} />
          <ProblemNotice problem={state.problem} />
        </>
      )}
    </SettingsDialog>
  )
}

/** The name and the places; the address and the credential's app never change here. */
export function EditConnectionDialog({ connection, taken, onSaved, onClose }: { connection: KnowledgeConnection; taken: readonly string[]; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const before = connection.places.map(p => p.ref)
  const initial: ConnectionForm = { ...emptyForm(connection.kind), name: connection.name, places: before.join('\n') }
  const others = taken.filter(name => name !== connection.name)
  const check = (form: ConnectionForm): FormProblems => {
    const name = nameProblem(form.name, others)
    const places = placesProblem(form.places, form.kind)
    return { ...(name ? { name } : {}), ...(places ? { places } : {}) }
  }
  const state = useConnectionForm(initial, check, async (form) => {
    const places = linesOf(form.places)
    const body = { ...(form.name.trim() === connection.name ? {} : { name: form.name.trim() }), ...(places.join('\n') === before.join('\n') ? {} : { places }) }
    if (Object.keys(body).length === 0) return onClose()
    onSaved((await platform.call('specs.knowledgeConnections.update', { params: { orgId: org.orgId, connectionId: connection.id }, body })).connection)
  })
  return (
    <SettingsDialog
      name="edit-connection"
      wide
      title={t('web.settings.connections.editTitle', { name: connection.name })}
      description={<p>{t(FAMILY_KEYS[familyOf(connection.kind)].editHelp)}</p>}
      busy={state.busy}
      onClose={onClose}
      onSubmit={() => void state.submit()}
      actions={<FormActions state={state} label={t('web.settings.connections.save')} busyLabel={t('web.settings.connections.saving')} onClose={onClose} />}
    >
      {state.summary}
      <NameField {...state.fields} />
      <PlacesField {...state.fields} />
      <ProblemNotice problem={state.problem} />
    </SettingsDialog>
  )
}

export function CredentialDialog({ connection, onSaved, onClose }: { connection: KnowledgeConnection; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const initial: ConnectionForm = { ...emptyForm(connection.kind), clientId: connection.clientId ?? '', proof: connection.credential === 'certificate' ? 'certificate' : 'secret' }
  const state = useConnectionForm(initial, form => credentialFormProblems(form, new Date()), async (form, accepted) => {
    onSaved((await platform.call('specs.knowledgeConnections.setCredential', { params: { orgId: org.orgId, connectionId: connection.id }, body: credentialBody(form, accepted) })).connection)
  })
  const question = useFocusQuestion(state)
  const close = () => {
    if (state.busy) return
    state.clear()
    onClose()
  }
  return (
    <SettingsDialog
      name="replace-connection-credential"
      wide
      scrollBody
      title={state.excess ? t('web.settings.connections.excess.title') : t('web.settings.connections.credentialTitle', { name: connection.name })}
      description={state.excess ? undefined : <p>{t('web.settings.connections.credentialHelp')}</p>}
      busy={state.busy}
      onClose={close}
      onSubmit={() => void state.submit(state.excess !== null)}
      actions={<FormActions state={state} label={t('web.settings.connections.credentialSave')} busyLabel={t('web.settings.connections.connecting')} acceptLabel={t('web.settings.connections.excess.replace')} onClose={close} />}
    >
      {state.excess ? (
        <div ref={question} tabIndex={-1} className="outline-none"><ExcessQuestion kind={state.form.kind} excess={state.excess} /></div>
      ) : (
        <>
          {state.summary}
          <p className="text-label-sm text-secondary">{t(KIND_KEYS[connection.kind])}<span aria-hidden="true"> · </span><span className="[overflow-wrap:anywhere]">{connection.address ?? connection.tenant}</span></p>
          {connection.kind === 'sharepoint' && <ClientIdField {...state.fields} />}
          <CredentialFields {...state.fields} />
          <ProblemNotice problem={state.problem} />
        </>
      )}
    </SettingsDialog>
  )
}

export function RemoveConnectionDialog({ connection, onRemoved, onClose }: { connection: KnowledgeConnection; onRemoved(copies: 'keep' | 'delete'): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const none = connection.fileCount === 0
  const [copies, setCopies] = useState<'keep' | 'delete' | null>(none ? 'keep' : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const running = useRef(false)

  async function remove() {
    if (running.current || !copies) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('specs.knowledgeConnections.delete', { params: { orgId: org.orgId, connectionId: connection.id }, query: { copies } })
      onRemoved(copies)
    } catch (error) {
      const found = connectionProblem(error)
      report(error, found)
      if (!found.silent) setProblem(found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="remove-connection"
      wide
      title={t('web.settings.connections.removeTitle', { name: connection.name })}
      description={<p>{t('web.settings.connections.removeHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy || !copies} aria-disabled={busy || !copies} data-connection-remove="">
            {busy ? t('web.settings.connections.removing') : t('web.settings.connections.removeConfirm')}
          </DangerButton>
        </>
      }
    >
      <CopiesQuestion kind={connection.kind} files={connection.fileCount} value={copies} busy={busy} onPick={setCopies} />
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
