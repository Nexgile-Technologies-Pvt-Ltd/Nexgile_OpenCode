/**
 * An Azure DevOps organisation on the Git settings page (RPO-3.1, #970), for owners and admins:
 *
 * - **Connect Azure DevOps**: the organisation, and what Nexgile signs in with: a service principal of the customer's
 *   Microsoft Entra ID by its certificate (first, because its key never leaves Nexgile) or its client secret, or a person's
 *   own token, which the form warns about. The service signs in and reads the organisation before it stores anything; what
 *   is missing (the tenant, the application, its place in the organisation, its access level, a project) shows under the
 *   field that it is about.
 * - **Replace the credential**: the same fields without the organisation; the old one works until the new one does.
 */
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../server-clock'
import { Choice, TextArea, useLine, type FormFieldsProps } from '../components/form-fields'
import { azureForm, azureProblems, azureRefusal, connectBody, FIELD_LABELS, METHOD_KEYS, organisationName, SIGN_IN_METHODS, signInOf, withoutSignIn, type AzureField, type AzureForm } from './azure-devops-model'
import { ConnectedAlready, HostConnectionDialog, type HostDialogProps } from './HostConnectionDialog'
import { firstExpiryDay } from './secret-rules'

type Fields = FormFieldsProps<AzureForm, AzureField>

export function AzureDevOpsDialog({ connected = [], ...props }: HostDialogProps) {
  const { t } = useTranslation()
  const { replacing } = props
  return (
    <HostConnectionDialog<AzureForm, AzureField>
      {...props}
      name="azure-devops"
      title={t('web.settings.git.azure.connect')}
      help={{ connect: t('web.settings.git.azure.connectHelp'), replace: t('web.settings.git.azure.replaceHelp') }}
      guide="connect-azure-devops"
      form={{ initial: azureForm(replacing?.connection ?? undefined), check: form => azureProblems(form, new Date(serverNow())), labels: () => FIELD_LABELS, describe: azureRefusal, emptied: withoutSignIn }}
      body={{ create: connectBody, rotate: form => ({ signIn: signInOf(form) }) }}
    >
      {({ form, fields, busy, change }) => {
        const name = organisationName(form.organisation)
        return (
          <>
            {!replacing && <Organisation {...fields} />}
            {!replacing && name && connected.some(other => other.accountLogin.toLowerCase() === name.toLowerCase()) && <ConnectedAlready>{t('web.settings.git.azure.again', { name })}</ConnectedAlready>}
            <Choice
              legend={t('web.settings.git.azure.method.legend')}
              name="method"
              value={form.method}
              busy={busy}
              onPick={method => change({ ...withoutSignIn(form), method, ends: '' })}
              options={SIGN_IN_METHODS.map(value => ({ value, label: t(METHOD_KEYS[value].label), hint: t(METHOD_KEYS[value].hint) }))}
            />
            <SignInFields {...fields} />
          </>
        )
      }}
    </HostConnectionDialog>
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
          <TextArea {...props} field="privateKey" isSecret rows={4} label={t(FIELD_LABELS.privateKey)} hint={t('web.settings.connections.form.privateKeyHint')} />
        </>
      )}
      {method !== 'certificate' && line('ends', t(FIELD_LABELS.ends), { type: 'date', hint: t('web.settings.git.azure.endsHint'), min: firstExpiryDay(new Date(serverNow())) })}
    </>
  )
}
