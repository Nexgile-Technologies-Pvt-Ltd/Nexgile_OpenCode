/** EVR-5: keeps the page in the language of whoever reads it (`app-language.ts`). It draws nothing. */
import { useEffect, useRef } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import type { PlatformClient } from '@nexgile/platform-client'
import { showLanguage } from '../app-strings'
import { orgSettingsRegistry } from '../settings/registry'
import { platform } from '../shell/platform'
import type { ShellRoute } from '../shell/router'
import type { ShellRouteDefinition } from '../shell/routes'
import { useKnownSession } from '../shell/session'
import { browserLanguage, keepLanguage, keptLanguage, languageFor } from './app-language'
import { useOffered } from './offered'

/** Whether the page is one of Specs or Studio, or made of their parts. */
export const isInEnglish = (route: Pick<ShellRoute, 'name' | 'params'>, area: ShellRouteDefinition['area'] | undefined): boolean =>
  area === 'specs' || area === 'studio' || (route.name === 'orgSettings' && orgSettingsRegistry.page(route.params.page ?? '')?.english === true)

export function AppLanguage({ route, area, client = platform }: { route: ShellRoute; area: ShellRouteDefinition['area'] | undefined; client?: Pick<PlatformClient, 'call'> }) {
  const { session, state } = useKnownSession()
  const offered = useOffered()
  const english = isInEnglish(route, area)
  const orgId = session?.memberships.find(({ slug }) => slug === route.params.orgSlug)?.orgId
  const isOut = state === 'signed-out'
  useEffect(() => {
    const wanted = languageFor({ person: session ?? (isOut ? null : undefined), orgId, english, offered }, browserLanguage(), keptLanguage())
    if (!wanted) return
    if (wanted.kept) keepLanguage(wanted.kept)
    void showLanguage(i18n, wanted.page)
  }, [session, isOut, orgId, english, offered])

  // emails are written while nobody looks: the platform keeps what the browser speaks, where the person chose nothing
  const told = useRef<string | null>(null)
  const languages = session?.languages
  const personId = session?.user.id
  useEffect(() => {
    const speaks = browserLanguage()
    if (!languages || !speaks || languages.mine || languages.browser === speaks || told.current === `${personId} ${speaks}`) return
    told.current = `${personId} ${speaks}`
    client.call('me.update', { body: { browserLanguage: speaks } }).catch(() => undefined)
  }, [languages, personId, client])
  return null
}
