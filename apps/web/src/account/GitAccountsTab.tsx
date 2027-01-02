/**
 * `/account/git-accounts` (BRN-4): the person's own GitHub account. Linking it lets the agent read, for them, the
 * private repositories they can open on GitHub, in organisations that turned on "Agents read only repositories the
 * person can open on the Git host" (Settings, Git). Nexgile keeps the account's id and login, never a GitHub token.
 *
 * - Not linked: "Link your GitHub account" asks platform-api for GitHub's address and goes there; GitHub sends the
 *   person back here with `?linked=github`, or `?error=<code>` (said once: the query leaves the address).
 * - Linked: the login and since when, and "Unlink" (asked first). An account unlinked meanwhile (another tab) goes.
 * - Without the deployment's GitHub App there is nothing to link with: the page says so.
 *
 * Under it, where an organisation of the person puts people's names on commits (PRQ-6), or shows each person what they may read at the Git host (CTL-5):
 * their account at each of its Git servers (`CommitAccounts.tsx`).
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitIdentitiesAnswer } from '@nexgile/platform-client'
import { GitBranch, GitFork } from 'lucide-react'
import { dateTimeFormat } from '../format'
import { RequestError } from '../notifications/RequestError'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsTableSkeleton } from '../settings/components/SettingsLoading'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { useStillHere } from '../shell/use-still-here'
import { CommitAccounts } from './CommitAccounts'
import { COMMITS_ERROR_KEYS, gitAccountsProblem, LINK_ERROR_KEYS, linkReturnOf, loadGitIdentities, safeLinkUrl, startGitHubLink, unlinkGitHub, withoutLinkReturn, type GitAccountsProblem, type LinkReturn } from './git-account-links'

type ListState = { status: 'loading' } | { status: 'ready'; answer: GitIdentitiesAnswer } | { status: 'failed'; problem: GitAccountsProblem }

export default function GitAccountsTab() {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [returned, setReturned] = useState<LinkReturn>(() => linkReturnOf(window.location.search))
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [linking, setLinking] = useState(false)
  const stillHere = useStillHere()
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

  /** The list again, without a word when it fails: what is shown stays, with the message that is on it. */
  const refresh = useCallback(() => void loadGitIdentities(platform).then(answer => setState({ status: 'ready', answer }), () => {}), [])

  async function link() {
    if (linking) return
    const isHere = stillHere()
    setLinking(true)
    setProblem(null)
    setUnlinked(null)
    setReturned({ kind: 'none' })
    try {
      const url = safeLinkUrl(await startGitHubLink(platform))
      if (!isHere()) return setLinking(false)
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
    // "Your GitHub account is linked" would stand beside "is unlinked"
    setReturned({ kind: 'none' })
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
  const isForRights = state.status === 'ready' && (state.answer.organisations?.some(org => org.repositoriesByPerson) ?? false)
  return (
    <div data-git-accounts="" className="flex min-w-0 flex-col gap-6">
      <SettingsCard id={`${id}-heading`} title={t('web.account.gitAccounts.heading')} subtitle={t('web.account.gitAccounts.intro')} icon={GitBranch}>

        {returned.kind === 'linked' && (
          <Notice tone="info">
            <span data-git-link-return="linked">{t(!returned.commits ? 'web.account.gitAccounts.linkedNow' : isForRights ? 'web.account.gitAccounts.rights.linkedNow' : 'web.account.gitAccounts.commits.linkedNow')}</span>
          </Notice>
        )}
        {returned.kind === 'error' && (
          <Notice>
            <span data-git-link-return={returned.code}>{t((returned.commits && COMMITS_ERROR_KEYS[returned.code]) || LINK_ERROR_KEYS[returned.code])}</span>
          </Notice>
        )}
        {unlinked && (
          <Notice tone="info">
            <span data-git-unlinked={unlinked}>{unlinked === 'now' ? t('web.account.gitAccounts.unlinkedNow') : t('web.account.gitAccounts.alreadyGone')}</span>
          </Notice>
        )}

        {state.status === 'loading' && <SettingsTableSkeleton />}
        {state.status === 'failed' && (
          <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
            <span className="flex-1">{t(state.problem.key, state.problem.values)}</span>
            <SecondaryButton onClick={() => void load()}>{t('web.notifications.retry')}</SecondaryButton>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-lg border border-border bg-sunken p-3 text-label-sm sm:p-4 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center" data-git-account="github" data-linked={github ? 'yes' : 'no'}>
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg border border-border bg-raised text-foreground"><GitFork className="size-4" /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h3 className="text-label font-semibold text-foreground">{t('web.account.gitAccounts.github')}</h3>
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
                className="col-start-2 justify-self-start md:col-start-3"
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
                <PrimaryButton className="col-start-2 justify-self-start md:col-start-3" onClick={() => void link()} disabled={linking} aria-busy={linking} data-git-link="">
                  {linking ? t('web.account.gitAccounts.linking') : t('web.account.gitAccounts.link')}
                </PrimaryButton>
              )
            )}
          </div>
        )}

        {problem && !confirming && (
          <div className="contents" data-git-accounts-problem=""><RequestError problem={problem} /></div>
        )}

      </SettingsCard>

      {state.status === 'ready' && state.answer.organisations?.map(org => (
        <CommitAccounts
          key={org.id}
          org={org}
          onStart={() => { setReturned({ kind: 'none' }); setUnlinked(null) }}
          onNotNeeded={() => {
            setReturned({ kind: 'error', code: 'turned_off', commits: true })
            refresh()
          }}
          onUnlinked={() => void load()}
          onStale={refresh}
        />
      ))}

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
    </div>
  )
}
