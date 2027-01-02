/**
 * CTL-5: a workspace, or a chat that somebody shared, works with a repository that the person may not read at its Git host. The page says why and what helps,
 * and never which repository it is. Everybody else goes on with it.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LockKeyhole } from 'lucide-react'
import type { ClosedPlace, RepositoryRightsProblem } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { agentsPath } from '../agents/agents-model'
import { GIT_ACCOUNTS_PATH, helpsToLink, outcomeOf, RIGHTS_GUIDE_PATH, useMyRights, type Reading } from './my-rights'

export const WHY_KEYS: Readonly<Record<RepositoryRightsProblem, string>> = {
  no_access: 'cloud.rights.why.noAccess',
  not_linked: 'cloud.rights.why.notLinked',
  ended: 'cloud.rights.why.ended',
  sso: 'cloud.rights.why.sso',
  no_sign_in: 'cloud.rights.why.noSignIn',
  away: 'cloud.rights.why.away',
}

/** The reason, and the buttons that go with it. */
export function ClosedReason({ closed, ownerHelps, isLooking, onLook }: {
  closed: ClosedPlace
  /** An owner of the organisation can let the person in by name. */
  ownerHelps: boolean
  isLooking: boolean
  onLook(): void
}) {
  const { t } = useTranslation()
  const { why, host } = closed
  const links = helpsToLink(why)
  const Look = links ? SecondaryButton : PrimaryButton
  return (
    <>
      <div className="flex max-w-xl flex-col gap-2 text-label wrap-anywhere" data-closed-why={why}>
        <p>{t(WHY_KEYS[why], { host })}</p>
        <p className="text-secondary">{t('cloud.rights.othersGoOn')}{ownerHelps && (why === 'no_access' || why === 'no_sign_in') && <> {t('cloud.rights.askOwner')}</>}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {links && <a href={GIT_ACCOUNTS_PATH} className={`${PRIMARY_BUTTON_CLASS} min-h-9 pointer-coarse:min-h-11`} data-rights-link="">{t('cloud.rights.link')}</a>}
        <Look className="min-h-9 pointer-coarse:min-h-11" onClick={onLook} disabled={isLooking} aria-busy={isLooking} data-rights-look="">{t(isLooking ? 'cloud.rights.looking' : 'cloud.rights.lookAgain')}</Look>
      </div>
    </>
  )
}

/** The page in the place of a workspace that is closed for the person. */
export function ClosedForYouPage({ name, closed, slug, isLooking, look, onOpen, isStillClosed }: {
  name: string
  closed: ClosedPlace
  slug: string
  isLooking: boolean
  look(): Promise<Reading>
  /** It is open again. */
  onOpen(): void
  isStillClosed(reading: Reading): boolean
}) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [said, setSaid] = useState<ReturnType<typeof outcomeOf> | null>(null)
  useShellTitle('cloud.rights.closedTitle', { name: shortName(name, 80) })
  const again = async () => {
    setSaid(null)
    const reading = await look()
    if (reading?.rights && !isStillClosed(reading)) onOpen()
    else setSaid(outcomeOf(reading, 'cloud.rights.stillClosed'))
  }
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 py-8 text-center font-sans text-foreground" data-closed-for-you="">
      <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-info-tint text-info"><LockKeyhole className="size-5" /></span>
      <h1 ref={heading} tabIndex={-1} className="max-w-xl text-title font-semibold outline-none wrap-anywhere">{t('cloud.rights.closedTitle', { name: shortName(name, 80) })}</h1>
      <ClosedReason closed={closed} ownerHelps isLooking={isLooking} onLook={() => void again()} />
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden">{said && t(said.key, said.values)}</p>
      <p className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-label-sm">
        <ShellLink href={agentsPath(slug)} className="inline-flex min-h-6 items-center text-accent underline-offset-4 hover:underline pointer-coarse:min-h-11">{t('cloud.rights.allWorkspaces')}</ShellLink>
        <a href={RIGHTS_GUIDE_PATH} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center text-accent underline-offset-4 hover:underline pointer-coarse:min-h-11">{t('cloud.rights.guide')}</a>
      </p>
    </div>
  )
}

/** In the place of a workspace that the person may not open: why it is closed for them, or `children` where that has another reason. */
export function ClosedOr({ orgId, slug, workspaceId, children }: { orgId: string; slug: string; workspaceId: string; children: ReactNode }) {
  const { isAsked, reading, isLooking, look, readAnew } = useMyRights(orgId)
  const placeIn = (from: Reading) => from?.rights?.workspaces.find(one => one.id === workspaceId.toLowerCase()) ?? null
  const place = placeIn(reading)
  const [isSure, setSure] = useState(false)
  const isUnsure = isAsked && !place && !isSure
  useEffect(() => {
    if (!isUnsure) return
    let isCurrent = true
    void readAnew().then(() => { if (isCurrent) setSure(true) })
    return () => { isCurrent = false }
  }, [isUnsure, readAnew])
  if (isUnsure) return <LoadingScreen />
  if (!place) return children
  return (
    <ClosedForYouPage
      name={place.name} closed={place.closed} slug={slug} isLooking={isLooking} look={look}
      isStillClosed={from => placeIn(from) !== null}
      onOpen={() => window.location.reload()}
    />
  )
}
