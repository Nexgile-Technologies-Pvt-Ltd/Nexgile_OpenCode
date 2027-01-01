/** Who is signed in, and the way to another account of theirs. On the page of something that they cannot see: many come there with a link that a colleague sent. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../pages/page-parts'
import { platform } from './platform'
import { currentReturnTo, signInPathFor } from './return-to'
import { sessionStore, useSession } from './session'

/** Who is signed in, for whoever has an account at work and one of their own: the link may be for the other one. */
export function OtherAccount({ path, isInPage = false }: { path: string; /** Below a notice of a page that stands on the left, and not in the middle of the window. */ isInPage?: boolean }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [isLeaving, setLeaving] = useState(false)
  const email = session?.user.email
  if (!email || !/^\/(?:o|shared)\//.test(path)) return null
  const signInAgain = async () => {
    setLeaving(true)
    const returnTo = currentReturnTo()
    // The place behind `#` waits as in every sign-in (`SignedInRoute`). The ways to sign in are no part of the page that everybody loads
    const next = await Promise.all([import('../pages/invitation-link'), import('../pages/email-sign-in')])
      .then(async ([link, ways]) => link.otherAccountUrl(returnTo, await ways.loadSignInMethods(platform)))
      .catch(() => signInPathFor(returnTo))
    await sessionStore.signOut({ next })
  }
  return (
    <div className={`mt-3 flex max-w-md flex-col gap-2 border-t border-border pt-4 text-label-sm text-foreground/80 ${isInPage ? 'items-start' : 'items-center'}`} data-other-account="">
      <p className="wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>
      <SecondaryButton disabled={isLeaving} onClick={() => void signInAgain()}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
    </div>
  )
}
