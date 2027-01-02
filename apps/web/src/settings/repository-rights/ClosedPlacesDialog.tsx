/**
 * CTL-5: whose place in which workspace is closed, because of a repository that they may not read at its Git host, and since when (`repositoryRights.closed`).
 * Owners and Admins read it; an Owner can let somebody in by name.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type ClosedPlaceOfPerson } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { apart, nameProps, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListSearch } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { usePagedList } from '../components/use-paged-list'
import { useSettled } from '../components/use-settled'
import { AllowDialog, type PlaceToOpen } from './AllowDialog'
import { namesOf, THEIR_REASONS } from './rights-words'

const SEARCH_PAUSE_MS = 250
const PAGE = 50
const keyOf = (one: ClosedPlaceOfPerson): string => `${one.workspace.id} ${one.person.userId}`

export function ClosedPlacesDialog({ onClose, onChanged }: { onClose(): void; onChanged(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [words, setWords] = useState('')
  const sought = useSettled(words.trim(), SEARCH_PAUSE_MS)
  const [places, list] = usePagedList<ClosedPlaceOfPerson>(`closed-places:${org.orgId}:${sought}`, cursor =>
    platform.call('repositoryRights.closed', { params: { orgId: org.orgId }, query: { limit: PAGE, ...(sought ? { q: sought } : {}), ...(cursor ? { cursor } : {}) } }))
  const [opening, setOpening] = useState<{ key: string; place: PlaceToOpen } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const mayAllow = memberAllows(org, 'workspace.repository.allow')
  const nameOf = ({ person }: ClosedPlaceOfPerson) => person.displayName || person.email || t('web.settings.members.unnamed')
  return (
    <SettingsDialog
      name="closed-places"
      wide="lg"
      scrollBody
      title={t('web.settings.git.rights.closedTitle')}
      description={
        <>
          <p>{t('web.settings.git.rights.closedAbout')}</p>
          <p className="text-secondary">{t(mayAllow ? 'web.settings.git.rights.closedOwner' : 'web.settings.git.rights.closedAdmin')}</p>
        </>
      }
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('web.settings.workspaces.done')}</SecondaryButton>}
    >
      <div className="flex"><ListSearch isWide label={t('web.settings.git.rights.closedSearch')} value={words} onChange={setWords} /></div>
      <p role="status" data-press-result="" className="text-label-sm empty:hidden">{said}</p>
      {places.status === 'loading' && places.items.length === 0 && <SettingsLoading />}
      {places.status === 'error' && places.items.length === 0 && <LoadFailed error={places.error} onRetry={() => void list.refresh()} />}
      {places.status === 'ready' && places.items.length === 0 && <p className="text-label-sm text-secondary" data-closed-places="0">{t(sought ? 'web.settings.git.rights.closedNotFound' : 'web.settings.git.rights.closedNone')}</p>}
      {places.items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-closed-places={places.items.length}>
          {places.items.map((one) => {
            const name = nameOf(one)
            return (
              <li key={keyOf(one)} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3 text-label-sm" data-closed-place={keyOf(one)} data-closed-why={one.closed.why}>
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5 wrap-anywhere">
                  <p className="font-medium"><bdi>{shortName(name, 80)}</bdi> <span className="font-normal text-secondary">{t('web.settings.git.rights.closedIn', { workspace: apart(shortName(one.workspace.name, 80)) })}</span></p>
                  <ul className="flex flex-col font-mono">{namesOf(one.repositories, t('web.settings.git.rights.unnamed')).map((repository, at) => <li key={one.repositories[at]!.id} {...nameProps(repository, 120)} />)}</ul>
                  <p className="text-secondary">{t(THEIR_REASONS[one.closed.why], { host: one.closed.host })} · {t('web.settings.git.rights.closedSince', { date: formatDate(one.since) })}</p>
                </div>
                {mayAllow && (
                  <SecondaryButton
                    className="min-h-9 pointer-coarse:min-h-11"
                    aria-haspopup="dialog"
                    aria-label={t('web.settings.git.rights.allowOf', { person: name, workspace: one.workspace.name })}
                    onClick={() => {
                      setSaid(null)
                      setOpening({ key: keyOf(one), place: { ...one, person: { userId: one.person.userId, name } } })
                    }}
                    data-allow=""
                  >
                    {t('web.settings.git.rights.allow')}
                  </SecondaryButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {places.hasMore && <SecondaryButton className="min-h-9 pointer-coarse:min-h-11 self-start" disabled={places.loadingMore} onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton>}
      {opening && (
        <AllowDialog
          orgId={org.orgId}
          place={opening.place}
          onClose={() => setOpening(null)}
          onAllowed={(answer) => {
            const { place, key } = opening
            // something else may be in the way by now: then the row stays, with what it is
            list.update(all => all.flatMap(one => (keyOf(one) !== key ? [one] : answer.closed ? [{ ...one, closed: answer.closed, repositories: answer.repositories, allowed: answer.allowed }] : [])))
            setSaid(t(answer.closed ? 'web.settings.git.rights.allowedNotYet' : 'web.settings.git.rights.allowed', { person: apart(place.person.name), workspace: apart(place.workspace.name) }))
            setOpening(null)
            onChanged()
          }}
        />
      )}
    </SettingsDialog>
  )
}
