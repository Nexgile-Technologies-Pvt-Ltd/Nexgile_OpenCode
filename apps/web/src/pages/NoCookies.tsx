/**
 * A browser that is set to keep no cookies can sign nobody in: the service finds nothing of the sign-in that began here, and says each time that it began
 * in another browser. Only the page can know the reason, and says it before the first try.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from './page-parts'

const NAME = 'nexgile_keeps'

/** Writes one and reads it back: some browsers say that they keep them, and do not. */
export function keepsCookies(browser: Pick<Navigator, 'cookieEnabled'> = navigator, page: Pick<Document, 'cookie'> = document): boolean {
  if (!browser.cookieEnabled) return false
  page.cookie = `${NAME}=1; Path=/; SameSite=Lax; Max-Age=60`
  const isThere = page.cookie.split('; ').includes(`${NAME}=1`)
  page.cookie = `${NAME}=; Path=/; SameSite=Lax; Max-Age=0`
  return isThere
}

export function useKeepsCookies(): boolean {
  const [keeps, setKeeps] = useState(true)
  useEffect(() => setKeeps(keepsCookies()), [])
  return keeps
}

export function NoCookies() {
  const { t } = useTranslation()
  return <Notice>{t('web.signIn.noCookies', { host: window.location.host })}</Notice>
}
