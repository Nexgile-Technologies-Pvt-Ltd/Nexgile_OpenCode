/**
 * A Git server that is none of the hosts with a dialog of their own (Gitea, Forgejo and others), on the Git settings page
 * (PLT-06), for owners and admins:
 *
 * - **Connect another Git server**: the address each repository is cloned from, and a user name with its token. Such a
 *   server cannot say which repositories it has, so the list is the one that a person enters.
 * - **Replace the token**: the user name too, when the new token is another user's. The old one works until the new one does.
 * - **Add repositories** (`AddRepositoriesDialog`): more of them, read with the connection's token.
 */
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type GitInstallation } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { TextArea, useLine, type FormFieldsProps } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCheckedForm } from '../components/use-checked-form'
import { reportSettingsProblem } from '../settings-crash'
import { addRepositoriesBody, GIT_SERVER_LABELS, gitServerConnectBody, gitServerForm, gitServerProblems, gitServerRefusal, REPOSITORIES_LABELS, repositoriesProblem, repositoriesRefusal, tokenBody, withoutToken, type GitServerField, type GitServerForm, type RepositoriesForm } from './git-token-model'
import type { HostRefusal } from './host-connection-model'
import { HostConnectionDialog, type HostConnected, type HostDialogProps } from './HostConnectionDialog'

export function GitServerDialog(props: HostDialogProps) {
  const { t } = useTranslation()
  const { replacing } = props
  return (
    <HostConnectionDialog<GitServerForm, GitServerField>
      {...props}
      name="git-server"
      title={t('web.settings.git.server.connect')}
      help={{ connect: t('web.settings.git.server.connectHelp'), replace: t('web.settings.git.server.replaceHelp') }}
      guide="connect-git-server"
      form={{
        initial: gitServerForm(),
        check: form => gitServerProblems(form, !replacing),
        labels: () => GIT_SERVER_LABELS,
        describe: error => gitServerRefusal(error, replacing !== undefined),
        emptied: withoutToken,
      }}
      body={{ create: gitServerConnectBody, rotate: tokenBody }}
    >
      {({ fields }) => (
        <>
          {!replacing && <TextArea {...fields} field="repositories" label={t(GIT_SERVER_LABELS.repositories)} hint={t('web.settings.git.server.repositoriesHint')} rows={4} />}
          <SignInFields {...fields} isNew={!replacing} />
        </>
      )}
    </HostConnectionDialog>
  )
}

function SignInFields({ isNew, ...props }: FormFieldsProps<GitServerForm, GitServerField> & { isNew: boolean }) {
  const { t } = useTranslation()
  const line = useLine(props)
  return (
    <>
      {line('username', t(GIT_SERVER_LABELS.username), { hint: t(isNew ? 'web.settings.git.server.usernameHint' : 'web.settings.git.server.usernameKeep'), maxLength: 100 })}
      {line('token', t(GIT_SERVER_LABELS.token), { type: 'password', mono: true, hint: t('web.settings.git.server.tokenHint') })}
    </>
  )
}

/** More repositories of a connection to such a server. */
export function AddRepositoriesDialog({ installation, onSaved, onClose }: { installation: GitInstallation; onSaved(result: HostConnected): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { fields, busy, waiting, summary, refusal, submit } = useCheckedForm<RepositoriesForm, 'repositories', HostRefusal<'repositories'>>({
    initial: { repositories: '' },
    check: ({ repositories }) => {
      const problem = repositoriesProblem(repositories, installation.connection?.host)
      return problem ? { repositories: problem } : {}
    },
    labels: () => REPOSITORIES_LABELS,
    async send(form) {
      const answer = await platform.call('git.connections.repositories.add', { params: { orgId: org.orgId, installationId: installation.id }, body: addRepositoriesBody(form) }, { idempotencyKey: createIdempotencyKey() })
      onSaved({ installation: answer.installation, repositories: answer.repositories.length, warnings: answer.warnings })
    },
    describe(error) {
      const found = repositoriesRefusal(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      return found
    },
    emptied: form => form,
  })
  return (
    <SettingsDialog
      name="git-server-repositories"
      wide="lg"
      title={t('web.settings.git.server.addTitle', { name: installation.accountLogin })}
      description={<p>{t('web.settings.git.server.addHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-host-save="">
            {busy ? t('web.settings.connections.connecting') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : t('web.settings.git.server.addSave')}
          </PrimaryButton>
        </>
      }
    >
      {summary}
      <TextArea {...fields} field="repositories" label={t(REPOSITORIES_LABELS.repositories)} hint={t('web.settings.git.server.repositoriesHint')} rows={4} />
      <ProblemNotice problem={refusal?.fieldProblems ? null : refusal} />
    </SettingsDialog>
  )
}
