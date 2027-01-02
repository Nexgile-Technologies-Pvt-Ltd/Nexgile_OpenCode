/** LRN-2: the skills that a project uses most, by their names with their numbers: above the list of **Skills**, and at the foot of **The agents learned something** on **Automations**. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { formatMonth, formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { skillPath, skillsPath } from '../paths'
import { usedMost } from './skill-list'
import { useSkillUses } from './use-skill-uses'

export interface UsedMostProps {
  most: NonNullable<ReturnType<typeof usedMost>>
  orgSlug: string
  projectKey: string
  headingId: string
  heading: 'h2' | 'h3'
}

export function UsedMost({ most, orgSlug, projectKey, headingId, heading: Heading }: UsedMostProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <>
      <Heading id={headingId} className="font-semibold">{most.isNow ? t('specs.skills.home.most') : t('specs.skills.home.mostIn', { month: formatMonth(most.month, { locale }) })}</Heading>
      <ol aria-labelledby={headingId} className="flex min-w-0 flex-wrap gap-x-4 gap-y-1" data-skills-most={most.month}>
        {most.items.map(({ row, uses }) => (
          <li key={row.skill.id} className="flex min-w-0 items-baseline gap-1.5" data-skill-most={row.skill.name}>
            <ShellLink href={skillPath(orgSlug, projectKey, row.skill.name ?? '')} className={`min-w-0 truncate ${SPECS_LINK}`}>{row.skill.title}</ShellLink>
            <span className="font-semibold tabular-nums">{formatNumber(uses, { locale })}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

/** With the way to all of them. Nothing while the numbers are not there: the box above says what matters. */
export function UsedMostFoot({ org, project, client }: { org: { orgId: string; slug: string }; project: { id: string; key: string }; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { status, uses } = useSkillUses(client, org.orgId, project.id).state
  if (status === 'loading') return <div data-answer-waits="" />
  if (!uses) return null
  const most = usedMost(uses)
  const count = uses.items.filter((row) => !row.skill.deleted).length
  if (count === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-label-sm" data-skills-foot="">
      {most && <UsedMost most={most} orgSlug={org.slug} projectKey={project.key} headingId={id} heading="h3" />}
      <ShellLink href={skillsPath(org.slug, project.key)} className={`${SPECS_LINK} sm:ms-auto pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-skills-all="">
        {t('specs.skills.home.all', { count, shown: formatNumber(count, { locale: i18n.language || 'en' }) })}
      </ShellLink>
    </div>
  )
}
