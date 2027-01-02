/** A page that is there, for somebody whose roles do not show it: they have its address from a colleague, or had another role when they kept it. */
import { roleName } from '../ui/role-name.ts'
import type { AreaOfMe, ConsolePage } from '../pages/index.ts'
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { anyOf } from './SignedInAs.tsx'
import { rolesFor } from './roles-for.ts'

/** Which page it is says nothing that they may not know: the pages are the same everywhere, and whose part is off in the area does not come here. */
export function OtherRole({ area, me, wanted }: { area: AreaOfMe; me: { name: string; email: string | null }; wanted: ConsolePage }) {
  const texts = useTexts()
  const { t, language } = texts
  const own = new Intl.ListFormat(language, { type: 'conjunction' }).format(area.roles.map((role) => roleName(texts, role)))
  return (
    <Page title={t('otherRole.title')}>
      <div className="max-w-prose space-y-3">
        <p className="wrap-anywhere">{t('otherRole.needs', { page: t(wanted.title), area: visible(area.name), roles: anyOf(texts, rolesFor(wanted, area)) })}</p>
        <p className="wrap-anywhere">{t('otherRole.have', { count: area.roles.length, roles: own })}</p>
        <p>{t('otherRole.ask')}</p>
        <p className="wrap-anywhere">{visible(me.email ?? me.name)}</p>
      </div>
    </Page>
  )
}
