/**
 * CTL-5: beside a choice or a list of repositories, where each person sees the ones that they may read at the Git host: why one may be missing, and what helps.
 * Nobody learns here whether there is one that they may not read.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LockKeyhole } from 'lucide-react'
import type { MyRepositoryRights, RepositoryRightsProblem } from '@nexgile/platform-client'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { GIT_ACCOUNTS_PATH, helpsToLink, outcomeOf, useMyRights } from './my-rights'

const PLACE_KEYS: Readonly<Record<Exclude<RepositoryRightsProblem, 'no_access'>, string>> = {
  not_linked: 'cloud.rights.place.notLinked',
  ended: 'cloud.rights.place.ended',
  sso: 'cloud.rights.place.sso',
  no_sign_in: 'cloud.rights.place.noSignIn',
  away: 'cloud.rights.place.away',
}

/** Beside a list that is not a choice nobody reads it while every Git server says what the person may read; what Look again found stays. */
export const showsNote = (rights: MyRepositoryRights | null, onlyProblems: boolean, hasSaid: boolean): rights is MyRepositoryRights =>
  rights !== null && (!onlyProblems || rights.places.length > 0 || hasSaid)

export function RightsNote({ orgId, onlyProblems = false, onLooked }: {
  orgId: string
  /** Nothing while every Git server says what the person may read. */
  onlyProblems?: boolean
  /** The Git hosts were asked again: the list beside the note is read again. */
  onLooked(): void
}) {
  const { t } = useTranslation()
  const { rights, isLooking, look } = useMyRights(orgId)
  const [said, setSaid] = useState<ReturnType<typeof outcomeOf> | null>(null)
  if (!showsNote(rights, onlyProblems, said !== null)) return null
  const again = async () => {
    setSaid(null)
    const reading = await look()
    setSaid(outcomeOf(reading, 'cloud.rights.looked'))
    if (!reading?.failed) onLooked()
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm" data-rights-note={rights.places.length}>
      <LockKeyhole aria-hidden="true" className="size-4 shrink-0 text-secondary" />
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 wrap-anywhere">
        <p>{t('cloud.rights.note')}</p>
        {rights.places.length > 0 && (
          <ul className="flex flex-col gap-1 text-secondary">
            {rights.places.map(({ why, host }) => why !== 'no_access' && <li key={host} data-rights-place={why}>{t(PLACE_KEYS[why], { host })}</li>)}
          </ul>
        )}
        <p role="status" data-press-result="" className="text-secondary empty:hidden">{said && t(said.key, said.values)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {rights.places.some(({ why }) => helpsToLink(why)) && <a href={GIT_ACCOUNTS_PATH} className={`${SECONDARY_BUTTON_CLASS} min-h-9 pointer-coarse:min-h-11`} data-rights-link="">{t('cloud.rights.link')}</a>}
        <SecondaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={() => void again()} disabled={isLooking} aria-busy={isLooking} data-rights-look="">{t(isLooking ? 'cloud.rights.looking' : 'cloud.rights.lookAgain')}</SecondaryButton>
      </div>
    </div>
  )
}
