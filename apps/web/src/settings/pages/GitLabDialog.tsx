/**
 * GitLab on the Git settings page (PLT-06), for owners and admins:
 *
 * - **Connect GitLab**: the address of gitlab.com or of a GitLab of the customer's own, and an access token of a project or
 *   a group. The token says which projects are connected, and GitLab says when it ends. The service tries it before it
 *   stores anything; what is missing (the token, a scope of it, the address) shows under the field that it is about.
 * - **Replace the token**: the old one works until the new one does. It must be of the same project or group.
 */
import { useTranslation } from 'react-i18next'
import { useLine } from '../components/form-fields'
import { GITLAB_LABELS, gitLabConnectBody, gitLabForm, gitLabProblems, gitLabRefusal, tokenBody, withoutToken, type GitLabField, type GitLabForm } from './git-token-model'
import { HostConnectionDialog, type HostDialogProps } from './HostConnectionDialog'

export function GitLabDialog(props: HostDialogProps) {
  const { t } = useTranslation()
  const { replacing } = props
  return (
    <HostConnectionDialog<GitLabForm, GitLabField>
      {...props}
      name="gitlab"
      title={t('web.settings.git.gitlab.connect')}
      help={{ connect: t('web.settings.git.gitlab.connectHelp'), replace: t('web.settings.git.gitlab.replaceHelp') }}
      guide="connect-gitlab"
      form={{
        initial: gitLabForm(replacing?.connection?.baseUrl),
        check: gitLabProblems,
        labels: () => GITLAB_LABELS,
        describe: error => gitLabRefusal(error, replacing !== undefined),
        emptied: withoutToken,
      }}
      body={{ create: gitLabConnectBody, rotate: ({ token }) => tokenBody({ token }) }}
    >
      {({ fields }) => <GitLabFields {...fields} isNew={!replacing} />}
    </HostConnectionDialog>
  )
}

function GitLabFields({ isNew, ...props }: Parameters<typeof useLine<GitLabForm, GitLabField>>[0] & { isNew: boolean }) {
  const { t } = useTranslation()
  const line = useLine(props)
  return (
    <>
      {isNew && line('address', t(GITLAB_LABELS.address), { hint: t('web.settings.git.gitlab.addressHint'), placeholder: 'https://gitlab.com', maxLength: 2048 })}
      {line('token', t(GITLAB_LABELS.token), { type: 'password', mono: true, hint: t('web.settings.git.gitlab.tokenHint') })}
    </>
  )
}
