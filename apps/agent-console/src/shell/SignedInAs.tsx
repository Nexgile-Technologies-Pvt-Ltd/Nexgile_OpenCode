import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { Answers } from '../state/answers.ts'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'

/** The roles of the Runtime that a person can have, and the one that may change the most at the end. */
export const ROLES = ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const

/** `“Auditor” or “Administrator”`: any of them will do. Programs have roles too, which nobody can give to a person. */
export const anyOf = ({ t, language }: Texts, roles: readonly string[]): string =>
  new Intl.ListFormat(language, { type: 'disjunction' }).format(ROLES.filter((role) => roles.includes(role)).map((role) => t('runs.quoted', { text: t(`role.${role}`) })))

/**
 * Below a page that is not there for this person. They often have its address from somebody who sees more than they do, and some people have two accounts. Nothing where
 * nobody is signed in, such as on the page of an email to somebody outside of the company. `roles`: who may see it, where the Runtime says no because of the role.
 */
export function SignedInAs({ roles = null }: { roles?: readonly string[] | null | undefined }) {
  const texts = useTexts()
  const { t } = texts
  const place = usePlace()
  const me = useConsole().answers.get(Answers.key('me.get', undefined)).data as Answer<'me.get'> | undefined
  if (!me) return null
  const own = place.kind === 'area' ? me.areas.find(({ id }) => id === place.area)?.roles : undefined
  // whoever has one of them was told no for another reason
  const isForOthers = own !== undefined && roles !== null && ROLES.some((role) => roles.includes(role)) && !own.some((role) => roles.includes(role))
  return (
    <p className="mt-2 max-w-prose wrap-anywhere">
      {isForOthers && `${t('otherRole.for', { roles: anyOf(texts, roles) })} `}
      {t('otherRole.as', { who: visible(me.email ?? me.name) })}
    </p>
  )
}
