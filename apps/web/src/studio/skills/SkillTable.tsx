/** The skills of the organisation, one in each line (LIB-2): what it holds and who answers for it, its version, and how many projects have it. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkillInfo } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useFirstNew } from '../first-new'
import { sourceMark } from './from/from-words'
import { UnitMark } from '../units/parts'
import { Badge, PHONE_BODY, PHONE_CELL, PHONE_HEAD, PHONE_NAME, PHONE_ROW, PHONE_TABLE, VersionWord } from './parts'
import { holds, ownerName, SOURCE_MARKS } from './skill-words'

/** Lines that are drawn at once. */
const LINES = 100
const HEAD = 'px-2 pb-2 text-start text-label-sm font-medium text-secondary'

export interface SkillTableProps {
  skills: readonly StudioSkillInfo[]
  /** Projects that the person sees: a skill that all of them have says so. */
  projects: number
  /** The one that stands beside the list. */
  shown: string | null
  pathOf(skill: StudioSkillInfo): string
}

function UsedBy({ skill: { projects: count, older, oldest }, all }: { skill: StudioSkillInfo; all: number }) {
  const { t } = useTranslation()
  if (count === 0) return <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.skills.used.nobody')}</span></span>
  const values = { count: older, number: formatNumber(older), version: formatNumber(oldest ?? 0) }
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span data-skill-projects={count}>{count === all && all > 1 ? t('studio.skills.used.all') : t('studio.skills.used.projects', { count, number: formatNumber(count) })}</span>
      {older > 0 && <Badge look="old" data-skill-older={older}>{t(older === 1 ? 'studio.skills.used.oneOlder' : 'studio.skills.used.older', values)}</Badge>}
    </span>
  )
}

function Row({ skill, all, isShown, href }: { skill: StudioSkillInfo; all: number; isShown: boolean; href: string }) {
  const { t } = useTranslation()
  const { id, title, version, waiting, source, owner } = skill
  /** Nothing of it was ever approved, and nothing waits any more. */
  const isRefused = version === null && waiting === null
  const mark = sourceMark(skill)
  return (
    <tr role="row" className={`group relative border-t border-border ${PHONE_ROW} ${isShown ? 'bg-accent-tint' : 'hover:bg-sunken'} focus-within:bg-accent-tint`} data-skill-row={id} data-skill-name={skill.name}>
      <th role="rowheader" scope="row" className={`min-w-0 px-2 py-3 text-start align-top font-normal ${PHONE_NAME}`}>
        {/* The whole row is the link, and its name is the title alone */}
        <ShellLink href={href} dir="auto" aria-current={isShown ? 'true' : undefined} className="text-label font-semibold outline-none wrap-anywhere after:absolute after:inset-0 group-hover:text-accent focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{written(title)}</ShellLink>
        {waiting !== null && source !== 'hand' && <span className="mt-1 block"><Badge look="plain" data-skill-source={source}>{t(SOURCE_MARKS[source])}</Badge></span>}
        <span dir="auto" className="mt-0.5 block text-label-sm text-secondary wrap-anywhere">{t('studio.skills.row', { owner: ownerName(t, owner), holds: holds(t, skill) })}</span>
        {mark !== null && <span className="mt-1 block"><Badge look={mark.is === 'newer' ? 'wait' : 'bad'} data-skill-mark={mark.is}>{t(mark.word)}</Badge></span>}
        <span className="mt-1 block empty:hidden"><UnitMark unit={skill.unit} /></span>
        {waiting !== null && <span className="block text-label-sm text-secondary" data-skill-waits={waiting}>{version === null ? t('studio.skills.waits') : t('studio.skills.waitsNewer', { version: formatNumber(waiting) })}</span>}
        {isRefused && <span className="block text-label-sm text-secondary" data-skill-refused="">{t('studio.skills.isRefused')}</span>}
      </th>
      <td role="cell" className={`px-2 py-3 align-top text-label tabular-nums ${PHONE_CELL}`}><VersionWord />{isRefused ? <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.skills.noVersion')}</span></span> : formatNumber(version ?? waiting!)}</td>
      <td role="cell" className={`px-2 py-3 align-top text-label ${PHONE_CELL}`}><UsedBy skill={skill} all={all} /></td>
    </tr>
  )
}

export function SkillTable({ skills, projects, shown, pathOf }: SkillTableProps) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(LINES)
  const [body, goOn] = useFirstNew<HTMLTableSectionElement>()
  const hidden = skills.length - most
  return (
    <div className="min-w-0">
      <table role="table" className={`w-full table-fixed border-collapse ${PHONE_TABLE}`} data-skills={skills.length}>
        <caption className="sr-only">{t('studio.skills.title')}</caption>
        <colgroup><col /><col className="w-20 lg:max-xl:w-16" /><col className="w-40 lg:max-xl:w-24" /></colgroup>
        <thead role="rowgroup" className={PHONE_HEAD}><tr role="row"><th role="columnheader" scope="col" className={HEAD}>{t('studio.skills.column.skill')}</th><th role="columnheader" scope="col" className={HEAD}>{t('studio.skills.column.version')}</th><th role="columnheader" scope="col" className={HEAD}>{t('studio.skills.column.usedBy')}</th></tr></thead>
        <tbody role="rowgroup" ref={body} className={PHONE_BODY}>{skills.slice(0, most).map((skill) => <Row key={skill.id} skill={skill} all={projects} isShown={skill.id === shown} href={pathOf(skill)} />)}</tbody>
      </table>
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} mt-2 min-h-8 px-2`} data-skills-more="">{t('studio.skills.more', { count: Math.min(hidden, LINES), number: formatNumber(Math.min(hidden, LINES)) })}</button>}
    </div>
  )
}
