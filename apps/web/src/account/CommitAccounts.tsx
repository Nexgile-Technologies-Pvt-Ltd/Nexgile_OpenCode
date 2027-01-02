/**
 * PRQ-6, on `/account/git-accounts`: the person's account at each Git server of one organisation that puts its people's names on
 * commits. It says what is kept of them there and why, with a button to link, to link again (the server takes their access no
 * more, or their organisation there wants its own sign-in first) and to unlink. The same account says what they may read, where each person sees that (CTL-5). Under it their own key for signing (PRQ-7, `OwnSigningKey.tsx`).
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PersonGitOrganisation, PersonGitPlace } from '@nexgile/platform-client'
import { GitCommitHorizontal } from 'lucide-react'
import { dateTimeFormat } from '../format'
import { RequestError } from '../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { SettingsCard } from '../settings/components/SettingsCard'
import { codeOf, isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { spaceName } from '../shell/spaces'
import { useStillHere } from '../shell/use-still-here'
import { OwnSigningKey } from './OwnSigningKey'
import { gitAccountsProblem, placeStateOf, safeLinkUrl, startAccountLink, unlinkAccount, type GitAccountsProblem, type PlaceState } from './git-account-links'

const STATE_KEYS: Record<Exclude<PlaceState, 'works'>, string> = {
  link: 'web.account.gitAccounts.commits.notLinked',
  again: 'web.account.gitAccounts.commits.ended',
  sso: 'web.account.gitAccounts.commits.sso',
  closed: 'web.account.gitAccounts.commits.closed',
}

export function CommitAccounts({ org, onStart, onNotNeeded, onUnlinked, onStale }: {
  org: PersonGitOrganisation
  /** The person goes to link an account: what an earlier link said is not news any more. */
  onStart(): void
  /** No account can be linked there any more: the server was taken out, our bot took all commits back, or the person left. */
  onNotNeeded(): void
  onUnlinked(): void
  /** What stands here about the person's key is not so any more. */
  onStale(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [goingTo, setGoingTo] = useState<string | null>(null)
  const stillHere = useStillHere()
  const [unlinking, setUnlinking] = useState<PersonGitPlace | null>(null)
  const [problem, setProblem] = useState<GitAccountsProblem | null>(null)

  async function link(place: PersonGitPlace) {
    if (goingTo !== null) return
    const isHere = stillHere()
    setGoingTo(place.baseUrl)
    setProblem(null)
    onStart()
    try {
      const url = safeLinkUrl(await startAccountLink(platform, org, place))
      if (!isHere()) return setGoingTo(null)
      if (!url) throw new Error('not an address')
      window.location.assign(url)
    } catch (error) {
      // nothing was unlinked here, as "already unlinked" would say, and this card may go with the list that is read again
      if (codeOf(error) === 'not_found') onNotNeeded()
      else if (!isHandledBySession(error)) setProblem(gitAccountsProblem(error))
      setGoingTo(null)
    }
  }

  return (
    <div data-commit-accounts={org.slug}>
      <SettingsCard
        id={`${id}-title`}
        icon={GitCommitHorizontal}
        title={t(org.repositoriesByPerson ? 'web.account.gitAccounts.rights.heading' : 'web.account.gitAccounts.commits.heading', { name: spaceName(org, t) })}
        subtitle={
          <div className="flex flex-col gap-1">
            {org.repositoriesByPerson && <p data-account-for="rights">{t('web.account.gitAccounts.rights.about')}</p>}
            {(org.identity !== 'bot' || !org.repositoriesByPerson) && <p data-account-for="commits">{t(org.identity === 'person' ? 'web.account.gitAccounts.commits.person' : org.repositoriesByPerson ? 'web.account.gitAccounts.rights.beside' : 'web.account.gitAccounts.commits.beside')}</p>}
            {org.required && <p>{t('web.account.gitAccounts.commits.required')}</p>}
          </div>
        }
      >
        {org.places.length === 0 ? (
          <p className="text-label-sm text-secondary">{t('web.account.gitAccounts.commits.noServer')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-sunken text-label-sm">
            {org.places.map(place => (
              <Place key={place.baseUrl} org={org} place={place} going={goingTo === place.baseUrl} onLink={() => void link(place)} onUnlink={() => setUnlinking(place)} />
            ))}
          </ul>
        )}
        {problem && <RequestError problem={problem} />}
        {/* a key signs with an account; one that is there stays in sight, also while the account does not work */}
        {org.signing && (org.signing.key || org.places.some(place => place.state === 'valid')) && <OwnSigningKey org={org} onStale={onStale} />}
      </SettingsCard>

      {unlinking?.accountId && (
        <ConfirmDialog
          name="unlink-git-account"
          danger
          title={t('web.account.gitAccounts.commits.unlinkTitle', { login: unlinking.person?.login, host: unlinking.host })}
          description={
            <>
              {org.identity !== 'bot' && <p>{t(org.identity === 'person' ? 'web.account.gitAccounts.commits.unlinkBody' : 'web.account.gitAccounts.commits.unlinkBodyName')}</p>}
              {org.repositoriesByPerson && <p>{t('web.account.gitAccounts.rights.unlinkBody')}</p>}
            </>
          }
          confirmLabel={t('web.account.gitAccounts.unlink')}
          busyLabel={t('web.account.gitAccounts.unlinking')}
          onClose={() => setUnlinking(null)}
          onConfirm={async () => {
            try {
              await unlinkAccount(platform, org.id, unlinking.accountId!)
            } catch (error) {
              // unlinked in another tab: it is gone all the same
              if (!gitAccountsProblem(error).gone) throw error
            }
            setUnlinking(null)
            onUnlinked()
          }}
        />
      )}
    </div>
  )
}

function Place({ org, place, going, onLink, onUnlink }: { org: PersonGitOrganisation; place: PersonGitPlace; going: boolean; onLink(): void; onUnlink(): void }) {
  const { t, i18n } = useTranslation()
  const state = placeStateOf(org, place)
  const { host, person } = place
  const names = { host, name: spaceName(org, t) }
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:p-4" data-commit-account={host} data-state={state}>
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <h3 className="break-words text-label font-semibold text-foreground">{host}</h3>
        {person && (state === 'works' || place.accountId) && (
          <p className="break-words text-foreground/80">
            {place.linkedAt
              ? t('web.account.gitAccounts.commits.linkedAs', { login: person.login, date: dateTimeFormat(i18n.language || 'en', { dateStyle: 'medium' }).format(new Date(place.linkedAt)) })
              : t('web.account.gitAccounts.commits.linkedForReading', { login: person.login })}
          </p>
        )}
        {person && state === 'works' && <p className="break-words font-mono text-label-sm text-secondary" data-commit-author="" dir="auto">{`${person.name} <${person.email}>`}</p>}
        {state !== 'works' && <p className="text-foreground/80">{t(state === 'link' && person && !place.accountId ? (org.repositoriesByPerson ? 'web.account.gitAccounts.rights.onceMore' : 'web.account.gitAccounts.commits.onceMore') : STATE_KEYS[state], { host })}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {(state === 'link' || state === 'again' || state === 'sso') && (
          <PrimaryButton onClick={onLink} disabled={going} aria-busy={going} aria-label={t(state === 'link' ? 'web.account.gitAccounts.commits.linkOf' : 'web.account.gitAccounts.commits.linkAgainOf', names)} data-commit-link="">
            {t(going ? 'web.account.gitAccounts.commits.opening' : state === 'link' ? 'web.account.gitAccounts.commits.link' : 'web.account.gitAccounts.commits.linkAgain', { host })}
          </PrimaryButton>
        )}
        {place.accountId && person && (
          <SecondaryButton onClick={onUnlink} aria-label={t('web.account.gitAccounts.commits.unlinkOf', { login: person.login, ...names })} data-commit-unlink="">{t('web.account.gitAccounts.unlink')}</SecondaryButton>
        )}
      </div>
    </li>
  )
}
