/**
 * The facts of a design, a product page and a skill, as the one line under its name (PGE-5): for a design the feature it belongs to, what
 * must not be touched in its code, who looks after it and how much code belongs to it, for a product or steering page when the agent reads it, for a skill what it is for, and what is still open.
 * Those of a feature are in `features/FeatureFacts.tsx`.
 */
import { useTranslation } from 'react-i18next'
import type { DocumentLink, ProjectDocumentSummary, SkillSummary, SpecProjectDetail } from '@nexgile/platform-client'
import type { SteeringInclusion } from '@nexgile/spec-model/steering/types'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import { useDocumentLinks } from '../design-docs/links-store'
import { useLookedAfter } from '../differences/LooksAfterThis'
import { useMarksBeside } from '../do-not-touch/use-marks'
import { FactsLine, type Fact } from '../editor/FactsLine'
import { useWorksInside } from '../feature-designs/HowItWorksInside'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { usePointsOfDocument } from '../open-points/PointsOfDocument'
import { skillsPath } from '../paths'
import { onPartsOnly, projectAllows } from '../permissions'
import { codeFact, marksFact, personFact, pointsFact, ShowAll, type T } from './facts'
import { INCLUSION_KEYS } from './panel-model'

export interface ProjectDocFactsProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  document: Pick<ProjectDocumentSummary, 'id' | 'kind' | 'frontMatter' | 'design'>
  /** What the list of the skills says of this one; null while it is read, or when it could not be. */
  skill: SkillSummary | null
  isSkillRead: boolean
}

/** A place in the code as the page names it, with its repository and its lines. */
export const linkPlace = (link: Pick<DocumentLink, 'href' | 'targetPath' | 'repository' | 'lineFrom' | 'lineTo'>): string => {
  if (link.targetPath === null) return link.href
  const path = link.repository ? `${link.repository.name}//${link.targetPath}` : link.targetPath
  if (link.lineFrom === null) return path
  return link.lineTo === null || link.lineTo === link.lineFrom ? `${path}:${link.lineFrom}` : `${path}:${link.lineFrom}-${link.lineTo}`
}

const READ_KEYS: Record<SteeringInclusion, string> = {
  always: 'specs.frame.facts.read.always',
  fileMatch: 'specs.frame.facts.read.fileMatch',
  manual: 'specs.frame.facts.read.manual',
  auto: 'specs.frame.facts.read.auto',
}

/** When the agent reads a product or steering page: for who writes it, not for who only reads it. */
function readFact({ frontMatter }: ProjectDocFactsProps['document'], t: T): Fact {
  const { inclusion, fileMatchPattern, description } = frontMatter
  return {
    id: 'read',
    words: t(READ_KEYS[inclusion]),
    label: t('specs.frame.facts.label.read'),
    details: (
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p>{t(INCLUSION_KEYS[inclusion].hint)}</p>
        {inclusion === 'fileMatch' && fileMatchPattern && <p className="font-mono break-all">{fileMatchPattern.join(', ')}</p>}
        {inclusion === 'auto' && description && <p dir="auto" className="whitespace-pre-wrap">{description}</p>}
        <ShowAll panel="front-matter">{t('specs.frame.facts.change')}</ShowAll>
      </div>
    ),
  }
}

/** What a skill is for: the agent reads it to decide whether it fits. */
function skillFacts(skill: SkillSummary, href: string, t: T): Array<Fact | false> {
  const { description, newerVersion } = skill
  return [
    {
      id: 'description',
      words: description ?? t('specs.frame.facts.skill.without'),
      isWarning: description === null,
      label: t('specs.frame.facts.label.skill'),
      details: (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p dir="auto" className="whitespace-pre-wrap">{description ?? t('specs.skills.issues.descriptionRequired')}</p>
          <ShowAll panel="skill">{t('specs.frame.facts.change')}</ShowAll>
        </div>
      ),
    },
    newerVersion !== null && {
      id: 'newer',
      words: t('specs.frame.facts.skill.newer'),
      isWarning: true,
      label: t('specs.frame.facts.label.version'),
      details: <ShellLink href={href} className={SPECS_LINK_ACTION}>{t('specs.frame.facts.skill.newerShow')}</ShellLink>,
    },
  ]
}

export function ProjectDocFacts(props: ProjectDocFactsProps) {
  return props.document.kind === 'system_design' ? <DesignFacts {...props} /> : <OtherFacts {...props} />
}

function DesignFacts({ client, orgId, orgSlug, project, document }: ProjectDocFactsProps) {
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? null
  const looked = useLookedAfter({ client, orgId, project, documentId: document.id })
  const links = useDocumentLinks(orgId, project.id, document.id, client)
  const points = usePointsOfDocument(client, orgId, project.id, document.id)
  const inside = useWorksInside({ client, orgId, orgSlug, project, featureId: document.design?.featureId, on: 'design' })
  const marks = useMarksBeside(client, orgId, project.id, onPartsOnly(project) ? null : { documentId: document.id })
  const code = (links.list?.items ?? []).filter((link) => link.kind === 'code' && !link.closed)
  const isReading = looked.state.status === 'loading' || links.status === 'loading' || points.isReading || inside.isReading || (marks.state.status === 'loading' && !onPartsOnly(project))
  return (
    <FactsLine
      isReading={isReading}
      facts={[
        inside.fact,
        marksFact(marks.state, { orgSlug, project, again: () => void marks.reload(false) }, t),
        personFact({ client, orgId, project, documentId: document.id, read: looked }, me, t),
        // what is missing stands first, so that it is seen
        codeFact([...code.filter(isMissing), ...code.filter((link) => !isMissing(link))].map(linkPlace), code.length, code.filter(isMissing).length, t),
        pointsFact(points.list, { orgSlug, projectKey: project.key }, t),
      ]}
    />
  )
}
const isMissing = ({ status }: DocumentLink): boolean => status === 'missing'

function OtherFacts({ client, orgId, orgSlug, project, document, skill, isSkillRead }: ProjectDocFactsProps) {
  const { t } = useTranslation()
  const points = usePointsOfDocument(client, orgId, project.id, document.id)
  const isSkill = document.kind === 'skill'
  // when the agent reads it says nothing where none reads
  const usesAi = useFlag('cloud.ai', orgId)
  return (
    <FactsLine
      isReading={points.isReading || (isSkill && !isSkillRead)}
      facts={[...(isSkill ? (skill ? skillFacts(skill, skillsPath(orgSlug, project.key), t) : []) : [usesAi && projectAllows(project, 'document.suggest') && readFact(document, t)]), pointsFact(points.list, { orgSlug, projectKey: project.key }, t)]}
    />
  )
}
