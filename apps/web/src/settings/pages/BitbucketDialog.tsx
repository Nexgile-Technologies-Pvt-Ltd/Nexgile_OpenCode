/**
 * Bitbucket on the Git settings page (RPO-4, #973), for owners and admins:
 *
 * - **Connect Bitbucket**: the address of a workspace of Bitbucket Cloud or of a Bitbucket Data Center server, of one of its
 *   projects or of one repository, and an access token for it. What the form says of the token, and the guide that it links,
 *   are those of the product that the address is at.
 *   Bitbucket does not say when a token ends, so the form asks for the day. The service reads the list of repositories
 *   before it stores anything; what is missing (the token, a permission of it, the workspace, a repository) shows under the
 *   field that it is about.
 * - **Replace the token**: the token and its day; the old one works until the new one does.
 */
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../server-clock'
import { useLine, type FormFieldsProps } from '../components/form-fields'
import { bitbucketForm, bitbucketProblems, bitbucketRefusal, connectBody, addressOf, FIELD_LABELS, isConnected, isServerAddress, placeAt, tokenBody, withoutToken, type BitbucketField, type BitbucketForm } from './bitbucket-model'
import { ConnectedAlready, HostConnectionDialog, type HostDialogProps } from './HostConnectionDialog'
import { firstExpiryDay } from './secret-rules'

export function BitbucketDialog({ connected = [], ...props }: HostDialogProps) {
  const { t } = useTranslation()
  const { replacing } = props
  return (
    <HostConnectionDialog<BitbucketForm, BitbucketField>
      {...props}
      name="bitbucket"
      title={t('web.settings.git.bitbucket.connect')}
      help={{ connect: t('web.settings.git.bitbucket.connectHelp'), replace: t('web.settings.git.bitbucket.replaceHelp') }}
      guide={form => (isServerAddress(form.address) ? 'connect-bitbucket-server' : 'connect-bitbucket')}
      form={{
        // the address of a connection stays: a token for another place is a new connection
        initial: bitbucketForm(replacing ? addressOf(replacing) : ''),
        check: form => bitbucketProblems(form, new Date(serverNow())),
        labels: () => FIELD_LABELS,
        describe: (error, form) => bitbucketRefusal(error, { replacing: replacing !== undefined, address: form.address }),
        emptied: withoutToken,
      }}
      body={{ create: connectBody, rotate: tokenBody }}
    >
      {({ form, fields }) => {
        const place = placeAt(form.address)
        return (
          <>
            {!replacing && <Address {...fields} />}
            {!replacing && place && isConnected(place, connected) && <ConnectedAlready>{t('web.settings.git.bitbucket.again', { name: place.name })}</ConnectedAlready>}
            <TokenFields {...fields} />
          </>
        )
      }}
    </HostConnectionDialog>
  )
}

type Fields = FormFieldsProps<BitbucketForm, BitbucketField>

function Address(props: Fields) {
  const { t } = useTranslation()
  return useLine(props)('address', t(FIELD_LABELS.address), { hint: t('web.settings.git.bitbucket.addressHint'), placeholder: 'https://bitbucket.org/contoso', maxLength: 2048 })
}

function TokenFields(props: Fields) {
  const { t } = useTranslation()
  const line = useLine(props)
  const server = isServerAddress(props.form.address)
  return (
    <>
      {line('token', t(FIELD_LABELS.token), { type: 'password', mono: true, hint: t(server ? 'web.settings.git.bitbucket.tokenHintServer' : 'web.settings.git.bitbucket.tokenHint') })}
      {line('ends', t(FIELD_LABELS.ends), { type: 'date', hint: t('web.settings.git.bitbucket.endsHint'), min: firstExpiryDay(new Date(serverNow())) })}
    </>
  )
}
