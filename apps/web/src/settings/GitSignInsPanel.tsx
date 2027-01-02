/**
 * PRQ-6: how people sign in at the organisation's Git servers that are not GitHub, under the choice of whose name stands on a commit
 * (`CommitNamesPanel.tsx`), for owners and admins (`git.signIns.list`, `.save`, `.remove`). GitHub's App brings its own sign-in. At a
 * GitLab, an Azure DevOps organisation and a Bitbucket somebody registers an application once; its dialog has the steps, the address
 * to copy there and the fields. Shown only when such a server is connected.
 *
 * The secret lives only in the dialog's state: it is emptied when the dialog saves or closes, and no answer has it.
 */
import { useId, useState } from 'react'
import { ExternalLink, LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { GitSignInServer } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { guidePath } from '../guides/guides'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ConfirmDialog } from './components/ConfirmDialog'
import { useLine } from './components/form-fields'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsDialog } from './components/SettingsDialog'
import { SettingsLoading } from './components/SettingsLoading'
import { ToldValue, ToldValues } from './components/ToldValues'
import { useCheckedForm } from './components/use-checked-form'
import { useLoaded } from './components/use-loaded'
import type { HostRefusal } from './pages/host-connection-model'
import { isAnotherApp, kindOf, SIGN_IN_WORDS, signInBody, signInForm, signInLabels, signInProblems, signInRefusal, withoutSecret, type SignInField, type SignInForm } from './pages/git-sign-in-model'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem } from './settings-errors'

/** What stands under the list after something was done. */
export type SignInsSaid = { kind: 'saved' | 'removed'; host: string }

export function GitSignInsPanel({ connections, onPeople }: {
  /** How many Git connections there are: with another one the servers are read again. */
  connections: number
  /** People were unlinked, so how many have linked an account is another number. */
  onPeople(): void
}) {
  const org = useCurrentOrg()
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded(`git-sign-ins:${org.orgId}:${connections}`, () => platform.call('git.signIns.list', { params: { orgId: org.orgId } }))
  const [editing, setEditing] = useState<GitSignInServer | null>(null)
  const [removing, setRemoving] = useState<GitSignInServer | null>(null)
  const [said, setSaid] = useState<SignInsSaid | null>(null)

  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={settingsProblem(state.error)} inline />
        <div><SecondaryButton onClick={reload}>{t('cloud.common.retry')}</SecondaryButton></div>
      </div>
    )
  }
  const { callbackUrl, servers } = state.data
  const changed = (next: SignInsSaid) => {
    setSaid(next)
    refresh()
    onPeople()
  }
  return (
    <>
      <GitSignInsView servers={servers} said={said} onEdit={setEditing} onRemove={setRemoving} />
      {editing && (
        <SignInDialog
          server={editing}
          callbackUrl={callbackUrl}
          onClose={() => setEditing(null)}
          onSave={async (form) => {
            setSaid(null)
            await platform.call('git.signIns.save', { params: { orgId: org.orgId }, body: signInBody(editing, form) })
            changed({ kind: 'saved', host: editing.host })
            setEditing(null)
          }}
        />
      )}
      {removing?.app && (
        <ConfirmDialog
          name="remove-git-sign-in"
          danger
          title={t('web.settings.git.signIns.removeTitle', { host: removing.host })}
          description={
            <>
              <p>{t('web.settings.git.signIns.removeBody')}</p>
              {removing.app.people > 0 && <p>{t('web.settings.git.signIns.unlinks', { count: removing.app.people, number: formatNumber(removing.app.people) })}</p>}
              <p>{t('web.settings.git.signIns.removeThere')}</p>
            </>
          }
          confirmLabel={t('web.settings.git.signIns.remove')}
          busyLabel={t('web.settings.git.signIns.removing')}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try {
              await platform.call('git.signIns.remove', { params: { orgId: org.orgId, signInId: removing.app!.id } })
            } catch (error) {
              // somebody else removed it: it is gone all the same
              if (!settingsProblem(error).gone) throw error
            }
            changed({ kind: 'removed', host: removing.host })
            setRemoving(null)
          }}
        />
      )}
    </>
  )
}

/** The section once read; nothing where GitHub is the only server (tested on its own: `git-sign-ins.test.tsx`). */
export function GitSignInsView({ servers, said, onEdit, onRemove }: { servers: readonly GitSignInServer[]; said: SignInsSaid | null; onEdit(server: GitSignInServer): void; onRemove(server: GitSignInServer): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (servers.length === 0) return null
  return (
    <div data-git-sign-ins="">
      <SettingsCard id={`${id}-title`} icon={LogIn} title={t('web.settings.git.signIns.title')} subtitle={<p>{t('web.settings.git.signIns.help')}</p>}>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-sunken text-label-sm">
          {servers.map(server => (
            <li key={server.baseUrl} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:p-4" data-git-sign-in={server.host} data-state={server.app ? 'ready' : 'none'}>
              <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                <h3 className="break-words text-label font-semibold text-foreground">{server.host}</h3>
                <p className="text-foreground/80">{server.app ? t('web.settings.git.signIns.linked', { count: server.app.people, number: formatNumber(server.app.people) }) : t('web.settings.git.signIns.none')}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {server.app
                  ? (
                      <>
                        <SecondaryButton onClick={() => onEdit(server)} aria-label={t('web.settings.git.signIns.changeOf', { host: server.host })} data-git-sign-in-change="">{t('web.settings.git.signIns.change')}</SecondaryButton>
                        <SecondaryButton onClick={() => onRemove(server)} aria-label={t('web.settings.git.signIns.removeOf', { host: server.host })} data-git-sign-in-remove="">{t('web.settings.git.signIns.remove')}</SecondaryButton>
                      </>
                    )
                  : <PrimaryButton onClick={() => onEdit(server)} aria-label={t('web.settings.git.signIns.setUpOf', { host: server.host })} data-git-sign-in-set-up="">{t('web.settings.git.signIns.setUp')}</PrimaryButton>}
              </div>
            </li>
          ))}
        </ul>
        <div role="status" data-press-result="" className="contents">
          {said && <Notice tone="info">{t(said.kind === 'saved' ? 'web.settings.git.signIns.saved' : 'web.settings.git.signIns.removed', { host: said.host })}</Notice>}
        </div>
      </SettingsCard>
    </div>
  )
}

function SignInDialog({ server, callbackUrl, onSave, onClose }: { server: GitSignInServer; callbackUrl: string; onSave(form: SignInForm): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const kind = kindOf(server)
  const words = SIGN_IN_WORDS[kind]
  const state = useCheckedForm<SignInForm, SignInField, HostRefusal<SignInField>>({
    initial: signInForm(server),
    check: form => signInProblems(server, form),
    labels: () => signInLabels(kind),
    send: onSave,
    describe(error) {
      const found = signInRefusal(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      return found
    },
    emptied: withoutSecret,
  })
  const { busy, waiting } = state
  const close = () => {
    if (busy) return
    state.clear()
    onClose()
  }
  return (
    <SettingsDialog
      name="git-sign-in"
      wide="lg"
      scrollBody
      title={t('web.settings.git.signIns.dialogTitle', { host: server.host })}
      description={
        <>
          <p>{t('web.settings.git.signIns.dialogHelp')}</p>
          <p>
            <a href={guidePath(words.guide)} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4" data-host-guide="">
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
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-git-sign-in-save="">
            {busy ? t('web.settings.git.signIns.checking') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : t('web.settings.git.signIns.save')}
          </PrimaryButton>
        </>
      }
    >
      {state.summary}
      <SignInSteps server={server} callbackUrl={callbackUrl} />
      <SignInFields {...state.fields} server={server} />
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}

/** What to do at the server, and the address that its form asks for. */
export function SignInSteps({ server, callbackUrl }: { server: GitSignInServer; callbackUrl: string }) {
  const { t } = useTranslation()
  const words = SIGN_IN_WORDS[kindOf(server)]
  const address = t(words.address)
  return (
    <>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm" data-git-sign-in-steps="">
        {words.steps.map(key => <li key={key}>{t(key, { address })}</li>)}
      </ol>
      <ToldValues><ToldValue name="address" label={address} value={callbackUrl} copy /></ToldValues>
    </>
  )
}

export function SignInFields({ server, ...props }: Parameters<typeof useLine<SignInForm, SignInField>>[0] & { server: GitSignInServer }) {
  const { t } = useTranslation()
  const line = useLine(props)
  const kind = kindOf(server)
  const labels = signInLabels(kind)
  const { app } = server
  return (
    <>
      {kind === 'azure_devops' && line('tenant', t(labels.tenant), { mono: true, maxLength: 253, hint: t('web.settings.git.signIns.tenantHint') })}
      {line('clientId', t(labels.clientId), { mono: true })}
      {line('clientSecret', t(labels.clientSecret), { type: 'password', mono: true, hint: t(app ? 'web.settings.git.signIns.secretKept' : 'web.settings.git.signIns.secretHint') })}
      {app !== null && app.people > 0 && isAnotherApp(server, props.form) && (
        <Notice><span data-git-sign-in-unlinks="">{t('web.settings.git.signIns.another')} {t('web.settings.git.signIns.unlinks', { count: app.people, number: formatNumber(app.people) })}</span></Notice>
      )}
    </>
  )
}
