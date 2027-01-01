/**
 * GitLab's signing token for the webhook of a connection (PLT-06 step 9), in the dialog that shows the webhook's address and
 * secret: GitLab 19.0 and later makes one in the form of the webhook, where the address is needed first. With it Nexgile
 * checks a signature of each event, and the secret that the dialog made is not used any more. It lives only in this field.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WebhookSetupBody } from '@nexgile/platform-client'
import { Notice, SecondaryButton, TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { useCountdown } from '../components/use-countdown'
import { reportSettingsProblem } from '../settings-crash'
import type { SettingsProblem } from '../settings-errors'
import { gitProblem } from './git-model'

/** Whether it has the form of one, as the server asks for it. */
export const isSigningToken = (text: string): boolean => text.trim() !== '' && WebhookSetupBody.safeParse({ signingToken: text.trim() }).success

export function GitLabSigningToken({ installationId }: { installationId: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [token, setToken] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const wait = useCountdown()

  async function save() {
    if (busy || wait.left > 0) return
    if (!isSigningToken(token)) return setInvalid(true)
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('git.connections.webhook', { params: { orgId: org.orgId, installationId }, body: { signingToken: token.trim() } })
      setToken('')
      setDone(true)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'validation_failed') return setInvalid(true)
      const found = gitProblem(error)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      setProblem(found)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" data-signing-token={done ? 'used' : ''}>
      <h3 id={id} className="text-label font-medium">{t('web.settings.git.gitlab.hooks.signing.title')}</h3>
      {done
        ? <Notice tone="info">{t('web.settings.git.gitlab.hooks.signing.done')}</Notice>
        : (
            <>
              <p className="text-label-sm">{t('web.settings.git.gitlab.hooks.signing.help')}</p>
              <TextField
                id={`${id}-token`}
                label={t('web.settings.git.gitlab.hooks.signing.label')}
                error={invalid ? t('web.settings.git.gitlab.hooks.signing.invalid') : null}
                value={token}
                type="password"
                disabled={busy}
                {...KEY_FIELD}
                className="w-full font-mono"
                onChange={(event) => {
                  setToken(event.target.value)
                  setInvalid(false)
                }}
                enterKeyHint="done"
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  void save()
                }}
              />
              <SecondaryButton className="self-start" disabled={busy || wait.left > 0} onClick={() => void save()} data-signing-save="">
                {wait.left > 0 ? t('web.settings.connections.saveIn', { seconds: wait.left }) : t('web.settings.git.gitlab.hooks.signing.save')}
              </SecondaryButton>
              <ProblemNotice problem={problem} />
            </>
          )}
    </section>
  )
}
