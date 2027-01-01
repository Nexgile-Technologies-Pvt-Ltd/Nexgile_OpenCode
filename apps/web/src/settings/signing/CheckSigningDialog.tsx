/**
 * PRQ-7: "Check" on the card "Signed commits": an Owner or Admin chooses a repository, the platform pushes a signed commit to a branch of its
 * own there, asks the server and deletes the branch (`git.signing.check`), and the dialog says what the server said and what to do next.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, CircleAlert } from 'lucide-react'
import type { Repository, SigningCheck, SigningKey } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { wholeList } from '../../shell/whole-list'
import { repositoryChoices } from '../../shell/repository-choices'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListSearch } from '../components/SettingsList'
import { useCountdown } from '../components/use-countdown'
import { useLoaded } from '../components/use-loaded'
import { useSettled } from '../components/use-settled'
import { refusalOf } from './SigningKeyParts'
import { checkWords, type Server, type SigningRefusal } from './signing-model'

const PAGE = 100
/** So many can be read at a glance; the search is for more. */
const GLANCE = 8

type Checkable = Repository & { name: string }
/** Nobody pushes to an archive. */
const checkable = (repositories: readonly Repository[]): Checkable[] => repositoryChoices(repositories.filter(one => !one.archived), new Set())

export function CheckSigningDialog({ orgId, signingKey, onClose, onChecked, onStale, onAccount, onWhere }: {
  orgId: string
  signingKey: SigningKey
  onClose(): void
  /** The card shows what was said. */
  onChecked(): void
  onStale(problem: SigningRefusal): void
  onAccount(): void
  onWhere(): void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const search = useSettled(text.trim().slice(0, 100), 250)
  const { state, reload } = useLoaded<{ items: Repository[]; hasMore: boolean }>(`signing-repositories:${orgId}:${search}`, async () => {
    const answer = await platform.call('repositories.list', { params: { orgId }, query: { ...wholeList(orgId), limit: PAGE, ...(search ? { query: search } : {}) } })
    return { items: answer.items, hasMore: answer.nextCursor !== null }
  })
  const items = useMemo(() => (state.status === 'ready' ? checkable(state.data.items) : []), [state])
  const [chosen, setChosen] = useState<Checkable | null>(null)
  const [isSearched, setSearched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<{ check: SigningCheck; at: Checkable } | null>(null)
  const [problem, setProblem] = useState<SigningRefusal | null>(null)
  const wait = useCountdown()
  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => { isOpen.current = false }
  }, [])
  // the only one there is needs no choice
  useEffect(() => {
    if (search === '' && items.length === 1) setChosen(only => only ?? items[0]!)
    if (items.length > GLANCE) setSearched(true)
  }, [items, search])

  async function check() {
    if (busy || !chosen || wait.left > 0) return
    setBusy(true)
    setAnswer(null)
    setProblem(null)
    try {
      const said = await platform.call('git.signing.check', { params: { orgId }, body: { keyId: signingKey.id, repositoryId: chosen.id } })
      onChecked()
      if (isOpen.current) setAnswer({ check: said, at: chosen })
    } catch (error) {
      const found = refusalOf(error)
      if (found.isStale) return onStale(found)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
      setProblem(found.silent ? null : found)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="check-signing"
      wide
      scrollBody
      title={t('web.settings.git.signing.checkTitle')}
      description={<p>{t('web.settings.git.signing.checkHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void check()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('web.settings.git.signing.close')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !chosen || wait.left > 0} data-signing-check-run="">
            {busy ? t('web.settings.git.signing.checking') : wait.left > 0 ? t('web.settings.git.signing.checkIn', { seconds: wait.left }) : t(answer ? 'web.settings.git.signing.checkAgain' : 'web.settings.git.signing.check')}
          </PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="mb-1.5 text-label-sm font-medium">{t('web.settings.git.signing.repository')}</legend>
        {isSearched && <ListSearch label={t('web.settings.git.signing.findRepository')} value={text} onChange={setText} />}
        <div className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1">
          {items.map(one => (
            <label key={one.id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 px-3 py-1 text-label-sm hover:bg-fill-hover has-[:focus-visible]:bg-fill-hover pointer-coarse:min-h-11">
              <input
                type="radio"
                name="signing-repository"
                className="size-4 shrink-0 accent-accent-solid"
                checked={chosen?.id === one.id}
                onChange={() => { setChosen(one); setAnswer(null); setProblem(null) }}
                data-signing-repository={one.fullName}
              />
              <bdi className="min-w-0 wrap-anywhere">{one.name}</bdi>
            </label>
          ))}
          {state.status === 'loading' && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t('web.shell.loading')}</span>}
          {state.status === 'ready' && items.length === 0 && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t(search ? 'web.settings.table.noMatch' : 'web.settings.git.signing.noRepository')}</span>}
          {state.status === 'ready' && state.data.hasMore && <span className="px-3 py-2 text-label-sm text-secondary">{t('web.settings.git.signing.moreRepositories')}</span>}
        </div>
        {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="signing-repositories" />}
      </fieldset>
      <div role="status" className="contents">{answer && <CheckAnswer check={answer.check} place={answer.at} email={signingKey.account?.email ?? ''} onAccount={onAccount} onWhere={onWhere} />}</div>
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** What the server said, with the way to put it right (tested on its own: `signed-commits.test.tsx`). */
export function CheckAnswer({ check, place, email, onAccount, onWhere }: { check: SigningCheck; place: Server; email: string; onAccount(): void; onWhere(): void }) {
  const { t } = useTranslation()
  const isGood = check.result === 'verified' || check.result === 'unsaid'
  const Icon = isGood ? CheckCircle2 : CircleAlert
  const isAccounts = check.doubt === 'no_account' || check.doubt === 'address'
  return (
    <div className={`flex min-w-0 items-start gap-2 rounded-md border border-border px-3 py-2 text-label-sm ${isGood ? 'bg-success-tint' : 'bg-info-tint'}`} data-signing-answer={check.result} data-doubt={check.doubt ?? undefined}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${isGood ? 'text-success' : 'text-info'}`} />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="wrap-anywhere">{checkWords(check, place, email, t)}</p>
        {check.doubt === 'unknown_key' && <button type="button" onClick={onWhere} className="min-h-6 rounded-sm font-medium text-accent hover:underline">{t('web.settings.git.signing.where')}</button>}
        {isAccounts && <button type="button" onClick={onAccount} className="min-h-6 rounded-sm font-medium text-accent hover:underline">{t('web.settings.git.signing.changeAccount')}</button>}
      </div>
    </div>
  )
}
