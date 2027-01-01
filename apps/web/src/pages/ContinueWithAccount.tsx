/** What the button of the account sign-in says on a page that a person without a session opened: in an installation for one customer (CTL-10) the account is the company's own. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { installationWords } from '../shell/own-installation'
import { platform } from '../shell/platform'
import { loadSignInMethods } from './email-sign-in'

export function ContinueWithAccount() {
  const { t } = useTranslation()
  const [isOwn, setIsOwn] = useState(false)
  useEffect(() => {
    let isGone = false
    void loadSignInMethods(platform).then((methods) => { if (!isGone) setIsOwn(methods.isSingleOrg === true) })
    return () => { isGone = true }
  }, [])
  return <>{t(installationWords('web.signIn.continue', isOwn))}</>
}
