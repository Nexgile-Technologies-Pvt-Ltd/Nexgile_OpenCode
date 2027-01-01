/**
 * CTL-5, under a person on a workspace's access list: that the workspace is closed for them, because of which repository, and what an owner of the organisation
 * allowed them by name. Whoever runs the workspace reads it; only an Owner of the organisation allows and takes back.
 */
import { useTranslation } from 'react-i18next'
import type { AllowedRepositories, WorkspaceAccessEntry } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { namesOf, THEIR_REASONS } from './rights-words'

/** The entry after an owner allowed something, or took it back. */
export function withRights(entry: WorkspaceAccessEntry, { closed, repositories, allowed }: AllowedRepositories): WorkspaceAccessEntry {
  const { closed: _closed, repositories: _repositories, allowed: _allowed, ...rest } = entry
  return { ...rest, ...(closed && { closed, repositories }), ...(allowed.length > 0 && { allowed }) }
}

export function PlaceOnList({ entry, name, mayAllow, busy, onAllow, onTakeBack }: { entry: WorkspaceAccessEntry; name: string; mayAllow: boolean; busy: boolean; onAllow(): void; onTakeBack(): void }) {
  const { t } = useTranslation()
  const { closed, repositories = [], allowed = [] } = entry
  const unnamed = t('web.settings.git.rights.unnamed')
  if (!closed && allowed.length === 0) return null
  return (
    <div className="flex min-w-0 basis-full flex-col gap-1.5 wrap-anywhere" data-place={closed ? closed.why : 'allowed'}>
      {closed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-info-tint px-2.5 py-2">
          <p className="min-w-0 flex-1 basis-56">
            <span className="font-medium">{t('web.settings.git.rights.placeClosed')}</span>{' '}
            {t(THEIR_REASONS[closed.why], { host: closed.host })}
            {repositories.length > 0 && <>: <span className="font-mono">{formatList(namesOf(repositories, unnamed))}</span></>}
            {!mayAllow && <>. {t('web.settings.git.rights.closedAdmin')}</>}
          </p>
          {mayAllow && <SecondaryButton disabled={busy} aria-haspopup="dialog" aria-label={t('web.settings.git.rights.allowOne', { person: name })} onClick={onAllow} data-allow="">{t('web.settings.git.rights.allow')}</SecondaryButton>}
        </div>
      )}
      {allowed.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-56 text-secondary">{t('web.settings.git.rights.allowedNames')} <span className="font-mono">{formatList(namesOf(allowed, unnamed))}</span></p>
          {mayAllow && <SecondaryButton disabled={busy} aria-label={t('web.settings.git.rights.takeBackOf', { person: name })} onClick={onTakeBack} data-take-back="">{t('web.settings.git.rights.takeBack')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}
