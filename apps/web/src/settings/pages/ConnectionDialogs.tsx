/**
 * The dialogs of the Connections page (SRC-2, #896):
 *
 * - **Connect a system**: the kind, what the administrator gives (each right in one sentence, with the guide to
 *   send), the fields and the chosen places. The service signs in before it stores anything; what it refuses shows under
 *   the field it is about. When the credential could do more than read, the dialog names what is too much and asks; only
 *   then the same request is sent again with the answer.
 * - A relay (SRC-10) is asked for a name only; its code comes after that (`ConnectionPairDialog.tsx`).
 * - **Change**: the name and the places. **Replace the credential**: the same credential fields, with the same question.
 * - **Remove**: what happens to the copies, with their number; nothing is picked beforehand.
 *
 * A credential lives only in a dialog's state. It is emptied when the dialog saves or closes, and never put in a URL,
 * browser storage, `console` or a crash report.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, isMeetingKind, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgeConnectionUpdateBody, type PublishTarget } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useFlag, useFlagOffByDefault, useOpenSystems } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCheckedForm } from '../components/use-checked-form'
import { useLoaded } from '../components/use-loaded'
import { saveSettings } from '../merge-settings'
import { reportSettingsProblem } from '../settings-crash'
import {
  connectionProblem,
  connectProblems,
  createBody,
  credentialBody,
  credentialField,
  credentialFormProblems,
  emptyForm,
  FAMILY_KEYS,
  familyOf,
  gitServersOf,
  hasProblems,
  isThroughRelay,
  linesOf,
  nameProblem,
  placesProblem,
  withoutCredential,
  type ConnectionField,
  type ConnectionForm,
  type ConnectionProblem,
  type FormProblems,
} from './connection-model'
import { jiraChoices } from './relayed-systems'
import { ReachChoice, RelayJiraField } from './RelayedSystemFields'
import { AddressFields, ClientIdField, CopiesQuestion, CredentialFields, ExcessQuestion, KindAndAddress, KindChoice, LINEAR_APP_LABELS, MEETINGS_LABELS, MeetingsRedirect, NameField, PlacesField, RightsExplained, SlackAppText, TeamsAppParts } from './ConnectionParts'

const report = (error: unknown, problem: ConnectionProblem) => {
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
}

const FIELD_LABELS: Readonly<Record<Exclude<ConnectionField, 'places'>, string>> = {
  name: 'web.settings.connections.form.name',
  tenant: 'web.settings.connections.form.tenant',
  clientId: 'web.settings.connections.form.clientId',
  address: 'web.settings.connections.form.address',
  server: 'web.settings.connections.jira.relay.server',
  secret: 'web.settings.connections.form.secret',
  certificate: 'web.settings.connections.form.certificate',
  privateKey: 'web.settings.connections.form.privateKey',
  token: 'web.settings.connections.form.token',
  keyFile: 'web.settings.connections.google.key',
  organisationKey: 'web.settings.connections.form.organisationKey',
  signingSecret: 'web.settings.connections.slack.signingSecret',
  header: 'web.settings.connections.mcp.header',
  ends: 'web.settings.connections.form.ends',
}

/** The form's state; `check` is what the form itself finds wrong, `send` makes the request. */
function useConnectionForm(initial: ConnectionForm, check: (form: ConnectionForm) => FormProblems, send: (form: ConnectionForm, accepted: boolean) => Promise<void>) {
  const { refusal, ...state } = useCheckedForm<ConnectionForm, ConnectionField, ConnectionProblem>({
    initial,
    check,
    send,
    labels: form => ({ ...FIELD_LABELS, ...(form.kind === 'mcp' ? { clientId: 'web.settings.connections.mcp.clientId', secret: 'web.settings.connections.mcp.clientSecret' } : isMeetingKind(form.kind) ? MEETINGS_LABELS[form.kind] : form.kind === 'linear' ? LINEAR_APP_LABELS : {}), places: FAMILY_KEYS[familyOf(form.kind)].places }),
    describe(error, form) {
      const found = connectionProblem(error, form)
      report(error, found)
      return found
    },
    emptied: withoutCredential,
  })
  return { ...state, excess: refusal?.excess ?? null, problem: refusal && !refusal.fieldProblems && !refusal.excess ? refusal : null }
}
type FormState = ReturnType<typeof useConnectionForm>

/** Cancel and the form's button; after the question about rights, Back and the answer. `off`: there is nothing that could be sent. */
function FormActions({ state, label, busyLabel, acceptLabel, off = false, onClose }: { state: FormState; label: string; busyLabel: string; acceptLabel?: string; off?: boolean; onClose(): void }) {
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
      <PrimaryButton type="submit" disabled={state.busy || off || state.waiting > 0} data-connection-save="">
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
  const credential = `${fields.id}-${credentialField(form)}`
  useLayoutEffect(() => {
    if (open) ref.current?.focus()
    else if (asked.current) document.getElementById(credential)?.focus()
    asked.current = open
  }, [open, credential])
  return ref
}

/** `connections`: all that there are, with what each relay names, which `onRefresh` reads again. `relays`: whether a relay can be connected; false while that is switched off (SRC-10). `kind`: what is chosen beforehand. */
export function ConnectDialog({ connections, relays, kind, onRefresh, onConnected, onClose }: { connections: readonly KnowledgeConnection[]; relays: boolean; kind?: KnowledgeConnectionKind; onRefresh(): void; onConnected(connection: KnowledgeConnection): void; onClose(): void }) {
  const taken = connections.map(c => c.name)
  const { t } = useTranslation()
  const org = useCurrentOrg()
  // unlike `useFlag`, only an answer that says it is on: a newer app may ask an older service
  const places = useOpenSystems(org.orgId)
  const systems = useFlag('specs.connected_systems', org.orgId)
  const linear = useFlagOffByDefault('cloud.ticket_agents', org.orgId)
  // an address that somebody kept may ask for a system that is off here
  const state = useConnectionForm(emptyForm(kind && (places.isOff(kind) || (kind === 'linear' && linear === 'off')) ? undefined : kind), form => connectProblems(form, taken, new Date(serverNow())), async (form, accepted) => {
    const { connection } = await platform.call('specs.knowledgeConnections.create', { params: { orgId: org.orgId }, body: createBody(form, accepted) }, { idempotencyKey: createIdempotencyKey() })
    onConnected(connection)
  })
  const question = useFocusQuestion(state)
  const close = () => {
    if (state.busy) return
    state.clear()
    onClose()
  }
  const throughRelay = isThroughRelay(state.form)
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
      actions={<FormActions state={state} label={t('web.settings.connections.connect')} busyLabel={t(state.form.kind === 'relay' ? 'web.settings.connections.saving' : 'web.settings.connections.connecting')} acceptLabel={t('web.settings.connections.excess.connect')} off={throughRelay && jiraChoices(connections).servers.length === 0} onClose={close} />}
    >
      {state.excess ? (
        <div ref={question} tabIndex={-1} className="outline-none"><ExcessQuestion kind={state.form.kind} excess={state.excess} /></div>
      ) : (
        <>
          {state.summary}
          <KindChoice kind={state.form.kind} systems={systems} linear={linear === 'on'} arrives={places.isOn} busy={state.busy} relays={relays} onPick={kind => state.change({ ...withoutCredential(state.form), kind, proof: emptyForm(kind).proof, places: '', ...([kind, state.form.kind].includes('mcp') ? { clientId: '' } : {}) })} />
          {state.form.kind === 'jira_datacenter' && relays && <ReachChoice reach={state.form.reach} busy={state.busy} onPick={reach => state.change({ ...withoutCredential(state.form), reach, server: '', address: '', places: '' })} />}
          <RightsExplained key={`${state.form.kind} ${state.form.reach}`} kind={state.form.kind} origin={window.location.origin} {...(throughRelay ? { throughRelay: 'jira' } : {})} />
          {state.form.kind === 'slack' && <SlackAppText origin={window.location.origin} />}
          {state.form.kind === 'teams' && <TeamsAppParts origin={window.location.origin} clientId={state.form.clientId} />}
          {isMeetingKind(state.form.kind) && <MeetingsRedirect origin={window.location.origin} />}
          <NameField {...state.fields} />
          {throughRelay && <RelayJiraField {...state.fields} connections={connections} onRefresh={onRefresh} />}
          <AddressFields {...state.fields} />
          <CredentialFields {...state.fields} origin={window.location.origin} />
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
  const [before] = useState(() => connection.places.map(p => p.ref))
  const initial: ConnectionForm = { ...emptyForm(connection.kind), name: connection.name, reach: connection.through ? 'relay' : 'internet', places: before.join('\n') }
  const others = taken.filter(name => name !== connection.name)
  const check = (form: ConnectionForm): FormProblems => {
    const name = nameProblem(form.name, others)
    const places = placesProblem(form.places, form.kind)
    return { ...(name ? { name } : {}), ...(places ? { places } : {}) }
  }
  const state = useConnectionForm(initial, check, async (form) => {
    const places = linesOf(form.places)
    const name = form.name.trim() === connection.name ? {} : { name: form.name.trim() }
    const samePlaces = places.join('\n') === before.join('\n')
    if (samePlaces && Object.keys(name).length === 0) return onClose()
    const send = (body: KnowledgeConnectionUpdateBody) => platform.call('specs.knowledgeConnections.update', { params: { orgId: org.orgId, connectionId: connection.id }, body })
    onSaved((samePlaces ? await send(name) : await saveSettings({ places }, { places: before }, (next, expected) => send({ ...name, ...next, expected }))).connection)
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
      {connection.kind === 'teams' && <TeamsAppParts again origin={window.location.origin} clientId={connection.clientId ?? ''} />}
      <ProblemNotice problem={state.problem} />
    </SettingsDialog>
  )
}

export function CredentialDialog({ connection, onSaved, onClose }: { connection: KnowledgeConnection; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const initial: ConnectionForm = { ...emptyForm(connection.kind), clientId: connection.clientId ?? '', ...(connection.credential === 'key' || connection.credential === 'relay' ? {} : { proof: connection.credential }) }
  const state = useConnectionForm(initial, form => credentialFormProblems(form, new Date(serverNow())), async (form, accepted) => {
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
      description={state.excess ? undefined : <p>{t(isMeetingKind(connection.kind) ? 'web.settings.connections.meetings.credentialHelp' : connection.signIn ? 'web.settings.connections.mcp.credentialHelp' : 'web.settings.connections.credentialHelp')}</p>}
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
          <p className="text-label-sm text-secondary"><KindAndAddress connection={connection} /></p>
          {connection.kind === 'sharepoint' && <ClientIdField {...state.fields} />}
          <CredentialFields {...state.fields} keeps={connection.credential} origin={window.location.origin} />
          <ProblemNotice problem={state.problem} />
        </>
      )}
    </SettingsDialog>
  )
}

/** `relayed` and `places`: for a relay, the connections and the places to publish to that go through it. */
export function RemoveConnectionDialog({ connection, relayed, places, onRemoved, onClose }: { connection: KnowledgeConnection; relayed: readonly KnowledgeConnection[]; places: readonly PublishTarget[]; onRemoved(copies: 'keep' | 'delete', files: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const gitServers = gitServersOf(connection)
  // The list may be from before the last copying, and a number that is too low would keep the question from being asked
  const { state } = useLoaded(connection.id, async () => (await platform.call('specs.knowledgeConnections.get', { params: { orgId: org.orgId, connectionId: connection.id } })).connection.fileCount)
  const files = state.status === 'ready' ? state.data : state.status === 'error' ? connection.fileCount : null
  const [picked, setPicked] = useState<'keep' | 'delete' | null>(null)
  const copies = files === 0 ? 'keep' : files === null ? null : picked
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const running = useRef(false)

  async function remove() {
    if (running.current || !copies || files === null) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('specs.knowledgeConnections.delete', { params: { orgId: org.orgId, connectionId: connection.id }, query: { copies } })
      onRemoved(copies, files)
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
      description={
        <>
          <p>{t(connection.kind === 'relay' ? 'web.settings.connections.relay.removeHelp' : connection.kind === 'mcp' ? 'web.settings.connections.mcp.removeHelp' : isMeetingKind(connection.kind) ? 'web.settings.connections.meetings.removeHelp' : 'web.settings.connections.removeHelp')}</p>
          {gitServers.length > 0 && <p data-connection-git="">{t('web.settings.connections.relay.removeGit', { servers: gitServers.join(', ') })}</p>}
          {relayed.length > 0 && <p data-connection-relayed="">{t('web.settings.connections.jira.relay.removeWith', { names: relayed.map(c => c.name).join(', ') })}</p>}
          {places.length > 0 && <p data-connection-places="">{t('web.settings.publishing.relay.removeWith', { names: places.map(place => place.name).join(', ') })}</p>}
        </>
      }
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
      {files === null
        ? <p className="text-label-sm" role="status" data-copies-counting="">{t('web.settings.connections.removeCounting')}</p>
        : <CopiesQuestion kind={connection.kind} files={files} value={copies} busy={busy} onPick={setPicked} />}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
