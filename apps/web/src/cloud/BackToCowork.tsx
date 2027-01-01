/** The way from a page of Cowork back to the page that leads to them all: the same place and the same look on each of them. */
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { PROJECT_BACK } from '../pages/page-headings'
import { ShellLink } from '../shell/ShellLink'
import { agentsPath } from './agents/agents-model'

export function BackToCowork({ slug }: { slug: string }) {
  const { t } = useTranslation()
  return <ShellLink href={agentsPath(slug)} className={`${PROJECT_BACK} self-start max-sm:min-h-11`} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.titles.cowork')}</ShellLink>
}
