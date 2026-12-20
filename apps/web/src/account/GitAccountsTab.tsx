/**
 * `/account/git-accounts` (BRN-4): the person's own GitHub account. Linking it lets the agent read, for them, the
 * private repositories they can open on GitHub, in organisations that turned on "Agents read only repositories the
 * person can open on the Git host" (Settings, Git). Nexgile keeps the account's id and login, never a GitHub token.
 *
 * - Not linked: "Link your GitHub account" asks platform-api for GitHub's address and goes there; GitHub sends the
 *   person back here with `?linked=github`, or `?error=<code>` (said once: the query leaves the address).
 * - Linked: the login and since when, and "Unlink" (asked first). An account unlinked meanwhile (another tab) goes.
 * - Without the deployment's GitHub App there is nothing to link with: the page says so.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitIdentitiesAnswer } from '@nexgile/platform-client'
import { dateTimeFormat } from '../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { gitAccountsProblem, LINK_ERROR_KEYS, linkReturnOf, loadGitIdentities, safeLinkUrl, startGitHubLink, unlinkGitHub, withoutLinkReturn, type GitAccountsProblem } from './git-account-links'

type ListState = { status: 'loading' } | { status: 'ready'; answer: GitIdentitiesAnswer } | { status: 'failed'; problem: GitAccountsProblem }

export default function GitAccountsTab() {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [returned] = useState(() => linkReturnOf(window.location.search))
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [linking, setLinking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GitAccountsProblem | null>(null)
  /** After Unlink: unlinked now, or already unlinked (in another tab) when this one asked. */
  const [unlinked, setUnlinked] = useState<'now' | 'already' | null>(null)

  // Said once: a reload does not repeat what the link's return said
  useEffect(() => {
    const clean = withoutLinkReturn(window.location.href)
    if (clean) window.history.replaceState(window.history.state, '', clean)
  }, [])

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      setState({ status: 'ready', answer: await loadGitIdentities(platform) })
    } catch (error) {
      if (!isHandledBySession(error)) setState({ status: 'failed', problem: gitAccountsProblem(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function link() {
    if (linking) return
    setLinking(true)
    setProblem(null)
    setUnlinked(null)
    try {
      const url = safeLinkUrl(await startGitHubLink(platform))
      if (!url) throw new Error('not an address')
      window.location.assign(url)
    } catch (error) {
      if (!isHandledBySession(error)) setProblem(gitAccountsProblem(error))
      setLinking(false)
    }
  }

  async function unlink() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await unlinkGitHub(platform)
      setConfirming(false)
      setUnlinked('now')
      await load()
    } catch (error) {
      if (isHandledBySession(error)) return
      const p = gitAccountsProblem(error)
      setConfirming(false)
      if (p.gone) {
        setUnlinked('already')
        await load()
      } else setProblem(p)
    } finally {
      setBusy(false)
    }
  }

  const date = dateTimeFormat(i18n.language || 'en', { dateStyle: 'medium' })
  const github = state.status === 'ready' ? state.answer.identities.find(i => i.provider === 'github') ?? null : null
  const available = state.status === 'ready' && state.answer.github.available
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4" data-git-accounts="">
      <h2 id={`${id}-heading`} className="text-label font-semibold">{t('web.account.gitAccounts.heading')}</h2>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('web.account.gitAccounts.intro')}</p>

      {returned.kind === 'linked' && (
        <Notice tone="info">
          <span data-git-link-return="linked">{t('web.account.gitAccounts.linkedNow')}</span>
        </Notice>
      )}
      {returned.kind === 'error' && (
        <Notice>
          <span data-git-link-return={returned.code}>{t(LINK_ERROR_KEYS[returned.code])}</span>
        </Notice>
      )}
      {unlinked && (
        <Notice tone="info">
          <span data-git-unlinked={unlinked}>{unlinked === 'now' ? t('web.account.gitAccounts.unlinkedNow') : t('web.account.gitAccounts.alreadyGone')}</span>
        </Notice>
      )}

      {state.status === 'loading' && <p role="status" className="text-label-sm text-foreground/60">{t('web.shell.loading')}</p>}
      {state.status === 'failed' && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
          <span className="flex-1">{t(state.problem.key, state.problem.values)}</span>
          <SecondaryButton onClick={() => void load()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}

      {state.status === 'ready' && (
        <div className="flex flex-col gap-3 rounded-md border border-border px-4 py-3 text-label-sm md:flex-row md:items-center md:gap-4" data-git-account="github" data-linked={github ? 'yes' : 'no'}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="font-medium text-foreground">{t('web.account.gitAccounts.github')}</h3>
            {github ? (
              <p className="break-words text-foreground/80" data-git-account-login={github.login}>
                {t('web.account.gitAccounts.linkedAs', { login: github.login, date: date.format(new Date(github.linkedAt)) })}
              </p>
            ) : (
              <p className="text-foreground/70">{available ? t('web.account.gitAccounts.notLinked') : t('web.account.gitAccounts.notAvailable')}</p>
            )}
          </div>
          {github ? (
            <SecondaryButton
              className="self-start md:self-center"
              onClick={() => {
                setProblem(null)
                setConfirming(true)
              }}
              aria-label={t('web.account.gitAccounts.unlinkOf', { login: github.login })}
              data-git-unlink=""
            >
              {t('web.account.gitAccounts.unlink')}
            </SecondaryButton>
          ) : (
            available && (
              <PrimaryButton className="self-start md:self-center" onClick={() => void link()} disabled={linking} aria-busy={linking} data-git-link="">
                {linking ? t('web.account.gitAccounts.linking') : t('web.account.gitAccounts.link')}
              </PrimaryButton>
            )
          )}
        </div>
      )}

      {problem && !confirming && (
        <Notice>
          <span data-git-accounts-problem="">{t(problem.key, problem.values)}</span>
        </Notice>
      )}

      {confirming && github && (
        <SettingsDialog
          name="unlink-github"
          title={t('web.account.gitAccounts.unlinkTitle', { login: github.login })}
          description={<p>{t('web.account.gitAccounts.unlinkBody')}</p>}
          busy={busy}
          onClose={() => setConfirming(false)}
          onSubmit={() => void unlink()}
          actions={
            <>
              <SecondaryButton onClick={() => setConfirming(false)} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
              <DangerButton type="submit" disabled={busy} aria-busy={busy} data-git-unlink-confirm="">
                {busy ? t('web.account.gitAccounts.unlinking') : t('web.account.gitAccounts.unlink')}
              </DangerButton>
            </>
          }
        />
      )}
    </section>
  )
}
