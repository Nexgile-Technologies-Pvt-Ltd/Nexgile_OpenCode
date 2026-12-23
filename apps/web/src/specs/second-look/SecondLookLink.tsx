/** RUL-6: the way from the Rules tab of a feature to its page **Second look**. */
import { useTranslation } from 'react-i18next'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import { secondLookPath } from '../paths'

export function SecondLookLink({ ctx }: { ctx: Pick<SpecDocumentContext, 'orgId' | 'name' | 'shared'> }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const on = useFlag('specs.second_look', ctx.orgId)
  const key = projectKeyOfPage()
  // the page reads the project, which a person the document is only shared with cannot
  if (!on || ctx.shared || !org || !key || !ctx.name) return null
  return (
    <p className="min-w-0 text-label-sm">
      <ShellLink href={secondLookPath(org.slug, key, ctx.name)} className="font-medium underline underline-offset-2 hover:text-accent" data-second-look="">{t('specs.secondLook.link')}</ShellLink>{' '}
      <span className="text-foreground/70">{t('specs.secondLook.linkHelp')}</span>
    </p>
  )
}
