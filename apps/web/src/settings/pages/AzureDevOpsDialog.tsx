/**
 * An Azure DevOps organisation on the Git settings page (RPO-3.1, #970), for owners and admins:
 *
 * - **Connect Azure DevOps**: the organisation, and what Nexgile signs in with: a service principal of the customer's
 *   Microsoft Entra ID by its certificate (first, because its key never leaves Nexgile) or its client secret, or a person's
 *   own token, which the form warns about. The service signs in and reads the organisation before it stores anything; what
 *   is missing (the tenant, the application, its place in the organisation, its access level, a project) shows under the
 *   field that it is about.
 * - **Replace the credential**: the same fields without the organisation; the old one works until the new one does.
 *
 * What is typed as a credential lives only in the dialog's state: it is emptied when the dialog saves or closes, and never
 * put in a URL, browser storage, `console` or a crash report.
 */
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { createIdempotencyKey, type GitInstallation } from '@nexgile/platform-client'
import { guidePath } from '../../guides/guides'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { Choice, TextArea, useLine, type FormFieldsProps } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCheckedForm } from '../components/use-checked-form'
import { reportSettingsProblem } from '../settings-crash'
import { azureForm, azureProblems, azureRefusal, connectBody, FIELD_LABELS, METHOD_KEYS, organisationName, SIGN_IN_METHODS, signInOf, withoutSignIn, type AzureField, type AzureForm, type AzureRefusal } from './azure-devops-model'
import { firstExpiryDay } from './secret-rules'

/** What a create or a new credential answered. */
export interface AzureConnected {
  installation: GitInstallation
  repositories: number
  warnings: readonly string[]
}

type Fields = FormFieldsProps<AzureForm, AzureField>

export function AzureDevOpsDialog({ replacing, connected = [], onSaved, onClose }: {
  /** The connection that gets a new credential; none: a new connection. */
  replacing?: GitInstallation
  /** The organisations that are connected already, by name. */
  connected?: readonly string[]
  onSaved(result: AzureConnected): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const state = useCheckedForm<AzureForm, AzureField, AzureRefusal>({
    initial: azureForm(replacing?.connection ?? undefined),
    check: form => azureProblems(form, new Date()),
    labels: () => FIELD_LABELS,
    async send(form) {
      const answer = replacing
        ? await platform.call('git.connections.rotate', { params: { orgId: org.orgId, installationId: replacing.id }, body: { signIn: signInOf(form) } })
        : await platform.call('git.connections.create', { params: { orgId: org.orgId }, body: connectBody(form) }, { idempotencyKey: createIdempotencyKey() })
      onSaved({ installation: answer.installation, repositories: answer.repositories.length, warnings: answer.warnings })
    },
    describe(error, form) {
      const found = azureRefusal(error, form)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      return found
    },
    emptied: withoutSignIn,
  })
  const { busy, waiting, form, fields } = state
  const again = !replacing && connected.some(name => name.toLowerCase() === organisationName(form.organisation)?.toLowerCase())
  const close = () => {
    if (busy) return
    state.clear()
    onClose()
  }
  const label = replacing ? t('web.settings.connections.credentialSave') : t('web.settings.connections.connect')
  return (
    <SettingsDialog
      name={replacing ? 'azure-devops-credential' : 'azure-devops-connect'}
      wide="lg"
      scrollBody
      title={replacing ? t('web.settings.connections.credentialTitle', { name: replacing.accountLogin }) : t('web.settings.git.azure.connect')}
      description={
        <>
          <p>{t(replacing ? 'web.settings.git.azure.replaceHelp' : 'web.settings.git.azure.connectHelp')}</p>
          <p>
            <a href={guidePath('connect-azure-devops')} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4" data-azure-guide="">
              {t('web.settings.connections.guideOpen')}
              <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
            </a>
          </p>
        </>
      }
      busy={busy}
      onClose={close}
      onSubmit={() => void state.submit()}
      actions={
        <>
          {/* The press keeps the focus in the field: the message a left field shows would move the button away from the click */}
          <SecondaryButton onClick={close} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-azure-save="">
            {busy ? t('web.settings.connections.connecting') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : label}
          </PrimaryButton>
        </>
      }
    >
      {state.summary}
      {!replacing && <Organisation {...fields} />}
      {again && <p role="status" className="text-label-sm text-foreground/70" data-azure-again="">{t('web.settings.git.azure.again', { name: organisationName(form.organisation) })}</p>}
      <Choice
        legend={t('web.settings.git.azure.method.legend')}
        name="method"
        value={form.method}
        busy={busy}
        onPick={method => state.change({ ...withoutSignIn(form), method, ends: '' })}
        options={SIGN_IN_METHODS.map(value => ({ value, label: t(METHOD_KEYS[value].label), hint: t(METHOD_KEYS[value].hint) }))}
      />
      <SignInFields {...fields} />
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}

function Organisation(props: Fields) {
  const { t } = useTranslation()
  return useLine(props)('organisation', t(FIELD_LABELS.organisation), { hint: t('web.settings.git.azure.organisationHint'), placeholder: 'https://dev.azure.com/contoso', maxLength: 2048 })
}

/** The application and its proof, or the person's token; what is typed is never shown again. */
function SignInFields(props: Fields) {
  const { t } = useTranslation()
  const line = useLine(props)
  const { method } = props.form
  return (
    <>
      {method === 'token'
        ? line('token', t(FIELD_LABELS.token), { type: 'password', mono: true, hint: t('web.settings.git.azure.tokenHint') })
        : (
            <>
              {line('tenant', t(FIELD_LABELS.tenant), { hint: t('web.settings.connections.form.tenantHint'), mono: true })}
              {line('clientId', t(FIELD_LABELS.clientId), { hint: t('web.settings.git.azure.clientIdHint'), mono: true })}
            </>
          )}
      {method === 'client_secret' && line('secret', t(FIELD_LABELS.secret), { type: 'password', mono: true, hint: t('web.settings.connections.form.secretHint') })}
      {method === 'certificate' && (
        <>
          <TextArea {...props} field="certificate" rows={4} label={t(FIELD_LABELS.certificate)} hint={t('web.settings.connections.form.certificateHint')} />
          <TextArea {...props} field="privateKey" rows={4} label={t(FIELD_LABELS.privateKey)} hint={t('web.settings.connections.form.privateKeyHint')} />
        </>
      )}
      {method !== 'certificate' && line('ends', t(FIELD_LABELS.ends), { type: 'date', hint: t('web.settings.git.azure.endsHint'), min: firstExpiryDay(new Date()) })}
    </>
  )
}
