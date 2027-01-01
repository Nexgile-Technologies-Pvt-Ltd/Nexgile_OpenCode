/**
 * The skills of the project beside the one that is open (PGE-5), as the tree beside every other document: by what they are for, with a
 * search for their names and descriptions. The rows are those of `contents/TreeRows.tsx`; which area a skill belongs to is
 * `skill-list.ts`. Which areas are closed is kept in this browser. That of the open skill is open until the person closes it here.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Puzzle } from 'lucide-react'
import { MAX_SKILLS_PER_PROJECT, type SkillSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useWayFromHere } from '../../shell/router'
import { safeStorage } from '../agent/chat/drawer-state'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { TreeLine } from '../contents/spec-tree'
import { TreeFilterFields, TreeHead } from '../contents/TreeHead'
import { openRow, TreeRows, type TreeLook } from '../contents/TreeRows'
import { InFrame } from '../editor/DocumentFrame'
import type { ReadState } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { skillPath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem } from '../specs-errors'
import { NewSkillDialog } from './SkillDialogs'
import { AREA_ICONS } from './area-icons'
import { areaOf, isLeft, shownSkills, SKILL_AREA_KEYS, type SkillArea, type SkillFilter } from './skill-list'

const PREFIX = 'nexgile.specs.skills.tree:'
/** Longer words find nothing: a name has 64 characters and a title 200. */
const SEARCH_MAX = 200
const CHOICES = ['all', 'changed', 'update'] as const satisfies readonly ('all' | SkillFilter)[]
type Choice = (typeof CHOICES)[number]
const CHOICE_KEYS: Record<Choice, string> = { all: 'specs.tree.only.all', changed: 'specs.skills.home.filter.changed', update: 'specs.skills.home.filter.update' }

export interface SkillRow extends TreeLine {
  area: SkillArea
  /** Null: the row of the area. */
  skill: SkillSummary | null
  count: number
}

/** The rows that show, from the top: the areas, and below an open one its skills by name. */
export function skillRows(items: readonly SkillSummary[], place: { orgSlug: string; projectKey: string }, { text, only }: { text: string; only: Choice }, isOpen: (area: SkillArea) => boolean, nameOf: (area: SkillArea) => string): SkillRow[] {
  const found = shownSkills(items.filter((skill) => only === 'all' || isLeft(skill, only, null)), { words: text, order: 'area', only: [] }, null)
  const groups = found.flatMap(({ area, skills }) => (area === null ? [] : [{ area, skills }]))
  return groups.flatMap(({ area, skills }, i): SkillRow[] => {
    const key = `area:${area}`
    const expanded = isOpen(area)
    const head: SkillRow = { key, level: 1, parentKey: null, posinset: i + 1, setsize: groups.length, hasChildren: true, expanded, node: { kind: 'area', title: nameOf(area), href: null }, area, skill: null, count: skills.length }
    const rows = skills.map((skill, at): SkillRow => ({
      key: `skill:${skill.id}`,
      level: 2,
      parentKey: key,
      posinset: at + 1,
      setsize: skills.length,
      hasChildren: false,
      expanded: false,
      node: { kind: 'skill', title: skill.title, href: skillPath(place.orgSlug, place.projectKey, skill.name) },
      area,
      skill,
      count: 0,
    }))
    return expanded ? [head, ...rows] : [head]
  })
}

function closedOf(projectId: string): string[] {
  try {
    const closed: unknown = JSON.parse(safeStorage()?.getItem(PREFIX + projectId) ?? '[]')
    return Array.isArray(closed) ? closed.filter((one): one is string => typeof one === 'string') : []
  } catch {
    return []
  }
}

export interface SkillTreeProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  /** The list of the skills, which the page read. */
  state: ReadState<{ items: SkillSummary[] }>
  onRetry(): void
  /** The skill that is open. */
  currentId: string | null
}

export function SkillTree({ client, orgId, orgSlug, project, state, onRetry, currentId }: SkillTreeProps) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const filterId = useId()
  const [text, setText] = useState('')
  const [only, setOnly] = useState<Choice>('all')
  const [isFilterOpen, setFilterOpen] = useState(false)
  const [isNew, setNew] = useState(false)
  const [closed, setClosed] = useState(() => closedOf(project.id))
  const items = useMemo(() => (state.status === 'ready' ? state.value.items : []), [state])
  const current = items.find(({ id }) => id === currentId)
  const area = current && areaOf(current)
  /** The area of the open skill, once the person closed it while that skill was open. */
  const [closedHere, setClosedHere] = useState<string | null>(null)
  const isFiltered = only !== 'all' || text.trim() !== ''
  const isOpen = (one: SkillArea) => isFiltered || (one === area ? closedHere !== currentId : !closed.includes(one))
  const rows = skillRows(items, { orgSlug, projectKey: project.key }, { text, only }, isOpen, (one) => t(SKILL_AREA_KEYS[one]))
  const toggle = (row: SkillRow, open: boolean) => {
    if (isFiltered || row.skill) return
    const { area: one } = row
    if (one === area) return setClosedHere(open ? null : currentId)
    const next = open ? closed.filter((was) => was !== one) : [...closed, one]
    setClosed(next)
    try {
      safeStorage()?.setItem(PREFIX + project.id, JSON.stringify(next))
    } catch {
      // kept for this page only
    }
  }
  const close = () => {
    setFilterOpen(false)
    setText('')
    setOnly('all')
    document.querySelector<HTMLElement>('[data-tree-filter-button]')?.focus()
  }
  const lookOf = ({ area: of, skill, count }: SkillRow): TreeLook => (skill ? { icon: Puzzle } : { icon: AREA_ICONS[of], words: t('specs.tree.skills.count', { count, formatted: formatNumber(count) }) })
  const title = t('specs.project.tabs.skills')
  const mayCreate = projectAllows(project, 'spec.create') && state.status === 'ready' && items.length < MAX_SKILLS_PER_PROJECT
  const found = rows.filter(({ skill }) => skill).length
  return (
    <>
      <InFrame part="tree">
        <TreeHead
          title={title}
          filterId={filterId}
          isFilterOpen={isFilterOpen}
          isFiltered={isFiltered}
          onFilter={() => (isFilterOpen ? close() : setFilterOpen(true))}
          addLabel={t('specs.skills.new.dialogTitle')}
          waits={state.status === 'loading' && projectAllows(project, 'spec.create')}
          adds={mayCreate ? [{ id: 'skill', icon: Plus, label: t('specs.skills.new.dialogTitle'), run: () => setNew(true) }] : []}
        />
      </InFrame>
      {isFilterOpen && (
        <TreeFilterFields
          id={filterId}
          text={text}
          only={only}
          label={t('specs.tree.skills.search')}
          hint={t('specs.tree.skills.searchHint')}
          maxChars={SEARCH_MAX}
          choicesLabel={t('specs.skills.home.only')}
          choices={CHOICES.map((id) => ({ id, words: t(CHOICE_KEYS[id]) }))}
          said={!isFiltered ? '' : found === 0 ? t('specs.tree.nothingFound') : t('specs.tree.skills.count', { count: found, formatted: formatNumber(found) })}
          onText={setText}
          onOnly={(id) => setOnly(CHOICES.find((choice) => choice === id) ?? 'all')}
          onClose={close}
        />
      )}
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.skills.page.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
      {rows.length > 0 && (
        <TreeRows
          rows={rows}
          label={title}
          currentKey={currentId === null ? null : `skill:${currentId}`}
          placeKey={null}
          lookOf={lookOf}
          isMovable={() => false}
          actionsOf={() => []}
          onToggle={toggle}
          onOpen={openRow}
          onArrow={() => {}}
          dropOf={() => null}
          onSay={() => {}}
          onAction={() => {}}
        />
      )}
      {isNew && (
        <NewSkillDialog
          client={client}
          orgId={orgId}
          projectId={project.id}
          onClose={() => setNew(false)}
          onCreated={(skill) => {
            setNew(false)
            leadOn(skillPath(orgSlug, project.key, skill.name))
          }}
        />
      )}
    </>
  )
}
