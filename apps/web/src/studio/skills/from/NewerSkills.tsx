/** What is newer, or not as it was, at the places that the skills of the library come from (BLD-7): one line for each, and the way to it. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkillInfo } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../../format'
import { SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { useFirstNew } from '../../first-new'
import { studioSkillPath } from '../../paths'
import { Badge } from '../parts'
import { differenceWords, problemWords, sinceWords, sourceMark } from './from-words'

const LINES = 10

function Line({ skill, mayWrite }: { skill: StudioSkillInfo; mayWrite: boolean }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { id, name } = skill
  const follows = skill.follows!
  const { newer } = follows
  const isNewer = newer !== null && mayWrite
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-sunken px-4 py-3 text-label-sm" data-newer-skill={name} data-newer-is={newer ? 'newer' : follows.problem!.code}>
      <span className="min-w-0 wrap-anywhere">
        <strong><bdi>{written(name)}</bdi></strong>: {newer ? t('studio.skills.from.newer.line', { since: sinceWords(t, newer.since), what: differenceWords(t, newer) }) : problemWords(t, follows)}
      </span>
      {newer !== null && newer.marked > 0 && <Badge look="bad">{t('studio.skills.from.newer.marked')}</Badge>}
      <ShellLink
        href={isNewer ? studioSkillPath(slug, id, {}, '/newer') : studioSkillPath(slug, id)} aria-label={t(isNewer ? 'studio.skills.from.newer.lookOf' : 'studio.skills.from.newer.sourceOf', { name: written(name) })}
        className={`${SECONDARY_BUTTON_CLASS} inline-flex items-center`} data-newer-look=""
      >{t('studio.skills.from.newer.look')}</ShellLink>
    </li>
  )
}

export function NewerSkills({ skills, mayWrite }: { skills: readonly StudioSkillInfo[]; mayWrite: boolean }) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(LINES)
  const [lines, goOn] = useFirstNew<HTMLUListElement>()
  const all = skills.filter((skill) => sourceMark(skill) !== null)
  if (all.length === 0) return null
  const hidden = all.length - most
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" data-newer-skills={all.length}>
      <h3 className="text-label font-semibold">{t('studio.skills.from.newer.title')}</h3>
      <p className="text-label-sm text-secondary">{t('studio.skills.from.newer.about')}</p>
      <ul role="list" ref={lines} className="flex min-w-0 flex-col gap-2">{all.slice(0, most).map((skill) => <Line key={skill.id} skill={skill} mayWrite={mayWrite} />)}</ul>
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} min-h-8 self-start px-2`} data-newer-more="">{t('studio.skills.from.newer.more', { count: Math.min(hidden, LINES), number: formatNumber(Math.min(hidden, LINES)) })}</button>}
    </div>
  )
}
