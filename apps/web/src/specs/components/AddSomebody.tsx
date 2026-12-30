/** Beside a sentence that nobody else is there: the way to add somebody to the project, for whoever may do that. */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { ShellLink } from './parts'

/** The members page of the project; null for whoever may not add anybody. */
export const addSomebodyHref = (orgSlug: string, project: Pick<SpecProjectDetail, 'key' | 'allowed'>): string | null =>
  projectAllows(project, 'members.manage') ? projectSettingsPath(orgSlug, project.key, 'members') : null

export function AddSomebody({ href }: { href: string | null | undefined }) {
  const { t } = useTranslation()
  if (!href) return null
  return <> <ShellLink href={href} className="font-medium text-accent underline underline-offset-4" data-add-somebody="">{t('specs.members.addSomebody')}</ShellLink></>
}
