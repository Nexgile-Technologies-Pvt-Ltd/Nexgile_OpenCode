/**
 * The dialog that connects a Git host on the Git settings page, and the one that replaces what a connection signs in with:
 * the frame and the requests that Azure DevOps (RPO-3), Bitbucket (RPO-4) and a Git server behind a relay (RPO-9) share. Each has its own fields.
 *
 * What is typed as a credential lives only in the dialog's state: it is emptied when the dialog saves or closes, and never
 * put in a URL, browser storage, `console` or a crash report.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { createIdempotencyKey, type CreateConnectionBody, type GitInstallation, type RotateTokenBody } from '@nexgile/platform-client'
import { guidePath, type GuideId } from '../../guides/guides'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { flagsStore } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCheckedForm, type CheckedFormOptions } from '../components/use-checked-form'
import { reportSettingsProblem } from '../settings-crash'
import { relayAdvice, type HostRefusal } from './host-connection-model'

/** What a create or a new credential answered. */
export interface HostConnected {
  installation: GitInstallation
  repositories: number
  /** Those that the credential before could read and this one cannot. */
  lost?: number
  warnings: readonly string[]
}

export interface HostDialogProps {
  /** The connection that gets a new credential; none: a new connection. */
  replacing?: GitInstallation
  /** What of this host is connected already. */
  connected?: ReadonlyArray<Pick<GitInstallation, 'accountLogin' | 'connection'>>
  onSaved(result: HostConnected): void
  onClose(): void
}

type FormState<F extends Record<K, string>, K extends string> = ReturnType<typeof useCheckedForm<F, K, HostRefusal<K>>>

export function HostConnectionDialog<F extends Record<K, string>, K extends string>({ name, title, change, help, guide, form, body, empty = false, replacing, onSaved, onClose, children }: Pick<HostDialogProps, 'replacing' | 'onSaved' | 'onClose'> & {
  /** `<name>-connect` or `<name>-credential` is the dialog's. */
  name: string
  /** The title of the dialog that connects. */
  title: string
  /** The title and the button of the one that replaces, where that is not a sign-in. */
  change?: { title: string; save: string }
  help: { connect: string; replace: string }
  /** The guide that the dialog links; of a host with two, the one for what is typed. */
  guide: GuideId | ((form: F) => GuideId)
  form: Omit<CheckedFormOptions<F, K, HostRefusal<K>>, 'send'>
  body: { create(form: F): CreateConnectionBody; rotate(form: F): RotateTokenBody }
  /** There is nothing to fill in, so nothing to save. */
  empty?: boolean
  children(state: FormState<F, K>): ReactNode
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const state = useCheckedForm<F, K, HostRefusal<K>>({
    ...form,
    async send(typed) {
      const answer = replacing
        ? await platform.call('git.connections.rotate', { params: { orgId: org.orgId, installationId: replacing.id }, body: body.rotate(typed) })
        : await platform.call('git.connections.create', { params: { orgId: org.orgId }, body: body.create(typed) }, { idempotencyKey: createIdempotencyKey() })
      onSaved({ installation: answer.installation, repositories: answer.repositories.length, lost: answer.repositoriesRemoved, warnings: answer.warnings })
    },
    describe(error, typed) {
      const found = relayAdvice(form.describe(error, typed), flagsStore.isSetOn(org.orgId, 'cloud.git_relay'))
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      return found
    },
  })
  const { busy, waiting } = state
  const close = () => {
    if (busy) return
    state.clear()
    onClose()
  }
  const label = replacing ? change?.save ?? t('web.settings.connections.credentialSave') : t('web.settings.connections.connect')
  return (
    <SettingsDialog
      name={replacing ? `${name}-credential` : `${name}-connect`}
      wide="lg"
      scrollBody
      title={replacing ? change?.title ?? t('web.settings.connections.credentialTitle', { name: replacing.accountLogin }) : title}
      description={
        <>
          <p>{replacing ? help.replace : help.connect}</p>
          <p>
            <a href={guidePath(typeof guide === 'function' ? guide(state.form) : guide)} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4" data-host-guide="">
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
          <SecondaryButton onClick={close} onMouseDown={event => event.preventDefault()} disabled={busy}>{t(empty ? 'common.close' : 'cloud.common.cancel')}</SecondaryButton>
          {!empty && (
            <PrimaryButton type="submit" disabled={busy || waiting > 0} data-host-save="">
              {busy ? t('web.settings.connections.connecting') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : label}
            </PrimaryButton>
          )}
        </>
      }
    >
      {state.summary}
      {children(state)}
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}

/** Said before it is sent: what the address names is connected already. */
export function ConnectedAlready({ children }: { children: string }) {
  return <p role="status" className="text-label-sm text-foreground/70" data-host-again="">{children}</p>
}
