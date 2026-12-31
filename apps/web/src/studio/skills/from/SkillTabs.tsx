/** The parts of the page of skills (BLD-7, BLD-6): those that the organisation has, those that come with Studio, and the way to those of other people. */
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../../format'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { studioReadySkillsPath, studioSkillsAddressPath, studioSkillsPath } from '../../paths'

export type SkillTab = 'library' | 'ready' | 'address'

export function SkillTabs({ open, count, ready }: { open: SkillTab; /** Skills in the library, when it is known. */ count: number | null; /** Ready skills, when it is known. */ ready: number | null }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const tabs = [
    ['library', studioSkillsPath(slug), 'studio.skills.tabs.library', count], ['ready', studioReadySkillsPath(slug), 'studio.skills.tabs.ready', ready], ['address', studioSkillsAddressPath(slug), 'studio.skills.tabs.address', null],
  ] as const
  return (
    <nav aria-label={t('studio.skills.tabs.label')} className="flex min-w-0 flex-wrap gap-x-1 border-b border-border">
      {tabs.map(([name, href, word, number]) => (
        <ShellLink key={name} href={href} aria-current={name === open ? 'page' : undefined} className={`-mb-px inline-flex min-h-10 items-center gap-1.5 rounded-t-md border-b-2 px-3 text-label outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset max-sm:min-h-11 ${name === open ? 'border-accent font-semibold' : 'border-transparent'}`} data-skill-tab={name}>
          {t(word)}{number !== null && <span className="tabular-nums" {...{ [`data-${name}-count`]: number }}>{formatNumber(number)}</span>}
        </ShellLink>
      ))}
    </nav>
  )
}
