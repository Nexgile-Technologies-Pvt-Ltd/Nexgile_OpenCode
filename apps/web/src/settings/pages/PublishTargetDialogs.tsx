/**
 * The dialogs of the places to publish to (SRC-17, #920):
 *
 * - **Add a place**: the kind, what the administrator gives, the fields and the one space or folder. The service signs in and
 *   looks where the credential may write before it stores anything. One that could write in another place too is refused, and
 *   the dialog names these places; there is no way around it.
 * - **Replace the sign-in**: the same credential fields. The place itself never changes.
 *
 * A credential lives only in a dialog's state. It is emptied when the dialog saves or closes.
 */
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, PUBLISH_TARGET_KINDS, PUBLISHING_LIMITS, type PublishTarget, type PublishTargetKind } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { Choice, useLine } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCheckedForm, type FieldProblems } from '../components/use-checked-form'
import { reportSettingsProblem } from '../settings-crash'
import { credentialFormProblems, emptyForm, KIND_KEYS, withoutCredential, type ConnectionField } from './connection-model'
import { AddressFields, ClientIdField, CredentialFields, RightsExplained } from './ConnectionParts'
import { addBody, addProblems, formOf, newCredentialBody, placeWords, rightsOf, targetProblem, type PublishForm, type PublishProblem } from './publish-model'

/** The heading of the guides that says what publishing needs. */
const GUIDE_SECTION = 'publish-approved-specs'

const labelsOf = (form: PublishForm): Readonly<Record<ConnectionField, string>> => ({
  name: 'web.settings.connections.form.name',
  tenant: 'web.settings.connections.form.tenant',
  clientId: 'web.settings.connections.form.clientId',
  address: 'web.settings.connections.form.address',
  secret: 'web.settings.connections.form.secret',
  certificate: 'web.settings.connections.form.certificate',
  privateKey: 'web.settings.connections.form.privateKey',
  token: 'web.settings.connections.form.token',
  // no place to publish to has one of these
  keyFile: 'web.settings.connections.google.key',
  organisationKey: 'web.settings.connections.form.organisationKey',
  signingSecret: 'web.settings.connections.slack.signingSecret',
  server: 'web.settings.connections.jira.relay.server',
  header: 'web.settings.connections.mcp.header',
  ends: 'web.settings.connections.form.ends',
  places: placeWords(form.kind).label,
})

function useTargetForm(initial: PublishForm, check: (form: PublishForm) => FieldProblems<ConnectionField>, send: (form: PublishForm) => Promise<void>) {
  return useCheckedForm<PublishForm, ConnectionField, PublishProblem>({
    initial,
    check,
    send,
    labels: labelsOf,
    describe(error, form) {
      const found = targetProblem(error, form)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      return found
    },
    emptied: form => ({ ...withoutCredential(form), kind: form.kind }),
  })
}
type FormState = ReturnType<typeof useTargetForm>

function Actions({ state, label, onClose }: { state: FormState; label: string; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} onMouseDown={event => event.preventDefault()} disabled={state.busy}>{t('cloud.common.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={state.busy || state.waiting > 0} data-connection-save="">
        {state.busy ? t('web.settings.publishing.trying') : state.waiting > 0 ? t('web.settings.connections.saveIn', { seconds: state.waiting }) : label}
      </PrimaryButton>
    </>
  )
}

/** A token of an account that writes, not of the one that reads. */
function Credential({ state }: { state: FormState }) {
  const { t } = useTranslation()
  return <CredentialFields {...state.fields} toPublish tokenHint={t('web.settings.publishing.form.tokenHint')} endsHint={t('web.settings.publishing.form.endsHint')} />
}

export function AddTargetDialog({ taken, onAdded, onClose }: { taken: readonly string[]; onAdded(target: PublishTarget): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const state = useTargetForm({ ...emptyForm(), kind: PUBLISH_TARGET_KINDS[0] }, form => addProblems(form, taken, new Date()), async (form) => {
    onAdded((await platform.call('specs.publishTargets.create', { params: { orgId: org.orgId }, body: addBody(form) }, { idempotencyKey: createIdempotencyKey() })).target)
  })
  const field = useLine(state.fields)
  const { kind } = state.form
  const words = placeWords(kind)
  const close = () => {
    if (state.busy) return
    state.clear()
    onClose()
  }
  const problem = state.refusal?.fieldProblems ? null : state.refusal
  return (
    <SettingsDialog
      name="add-publish-target"
      wide="lg"
      scrollBody
      title={t('web.settings.publishing.addTitle')}
      description={<p>{t('web.settings.publishing.addHelp')}</p>}
      busy={state.busy}
      onClose={close}
      onSubmit={() => void state.submit()}
      actions={<Actions state={state} label={t('web.settings.publishing.add')} onClose={close} />}
    >
      {state.summary}
      <Choice<PublishTargetKind>
        legend={t('web.settings.publishing.form.kind')}
        name="kind"
        value={kind}
        busy={state.busy}
        onPick={next => state.change({ ...withoutCredential(state.form), kind: next, places: '' })}
        options={PUBLISH_TARGET_KINDS.map(value => ({ value, label: t(KIND_KEYS[value]) }))}
      />
      <RightsExplained key={kind} kind={kind} origin={window.location.origin} rights={rightsOf(kind)} section={GUIDE_SECTION} />
      {field('name', t('web.settings.connections.form.name'), { hint: t('web.settings.publishing.form.nameHint'), maxLength: PUBLISHING_LIMITS.nameChars })}
      <AddressFields {...state.fields} />
      <Credential state={state} />
      {field('places', t(words.label), { hint: t(words.hint), maxLength: PUBLISHING_LIMITS.placeChars })}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function TargetCredentialDialog({ target, onSaved, onClose }: { target: PublishTarget; onSaved(target: PublishTarget): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const state = useTargetForm(formOf(target, emptyForm()), form => credentialFormProblems(form, new Date()), async (form) => {
    onSaved((await platform.call('specs.publishTargets.setCredential', { params: { orgId: org.orgId, targetId: target.id }, body: newCredentialBody(form) })).target)
  })
  const close = () => {
    if (state.busy) return
    state.clear()
    onClose()
  }
  return (
    <SettingsDialog
      name="replace-publish-credential"
      wide
      scrollBody
      title={t('web.settings.connections.credentialTitle', { name: target.name })}
      description={<p>{t('web.settings.publishing.credentialHelp', { place: target.place.name })}</p>}
      busy={state.busy}
      onClose={close}
      onSubmit={() => void state.submit()}
      actions={<Actions state={state} label={t('web.settings.connections.credentialSave')} onClose={close} />}
    >
      {state.summary}
      {target.kind === 'sharepoint' && <ClientIdField {...state.fields} />}
      <Credential state={state} />
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}
