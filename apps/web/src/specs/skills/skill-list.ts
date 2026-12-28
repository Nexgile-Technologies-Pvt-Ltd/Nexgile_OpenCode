/**
 * LRN-2: what the Skills page of the new screens shows, without React (docs/specs/skills.md#how-often-a-skill-is-used): the area of a skill,
 * the search, the filters, the order, and which skills were used most. What is shown stands in the address, so a reload and a link say the same.
 */
import type { SkillCategoryName, SkillSummary, SkillUseList, SkillUseMonth, SkillUseRow } from '@nexgile/platform-client'
import { holdsWords } from '../../shell/find-words'
import { isLibraryCopy } from './skills-model'

export const SKILL_AREAS = ['requirements', 'design', 'work_items', 'tests', 'feedback', 'knowledge', 'old_systems', 'coding_agents', 'general'] as const
export type SkillArea = (typeof SKILL_AREAS)[number]

export const SKILL_AREA_KEYS: Record<SkillArea, string> = {
  requirements: 'specs.skills.category.requirements',
  design: 'specs.skills.category.design',
  work_items: 'specs.skills.category.workItems',
  tests: 'specs.skills.category.tests',
  feedback: 'specs.skills.category.feedback',
  knowledge: 'specs.skills.category.knowledge',
  old_systems: 'specs.skills.area.oldSystems',
  coding_agents: 'specs.skills.area.codingAgents',
  general: 'specs.skills.category.general',
}

/** Skills of Nexgile that belong together although their categories differ. A copy whose category the team changed stands where the team put it. */
const OWN_AREA: Readonly<Record<string, readonly [SkillArea, SkillCategoryName]>> = {
  'builtin/agent-operating-guide': ['coding_agents', 'knowledge'],
  'builtin/compare-old-specs': ['old_systems', 'knowledge'],
  'builtin/data-migration-mapping': ['old_systems', 'design'],
  'builtin/find-oddities': ['old_systems', 'knowledge'],
  'builtin/import-from-jira': ['old_systems', 'general'],
  'builtin/parity': ['old_systems', 'requirements'],
  'builtin/reverse-engineering': ['old_systems', 'general'],
}

export function areaOf(skill: Pick<SkillSummary, 'source' | 'category'>): SkillArea {
  const own = skill.source === null ? undefined : OWN_AREA[skill.source]
  return own && own[1] === skill.category ? own[0] : skill.category
}

// ── the address ─────────────────────────────────────────────────────────────

export const SKILL_ORDERS = ['area', 'used', 'newest', 'rated'] as const
export type SkillOrder = (typeof SKILL_ORDERS)[number]
export const SKILL_FILTERS = ['unused', 'changed', 'update'] as const
export type SkillFilter = (typeof SKILL_FILTERS)[number]

export interface SkillsShown {
  words: string
  order: SkillOrder
  /** All of them hold. */
  only: readonly SkillFilter[]
}

export function skillsShownOf(search: string): SkillsShown {
  const q = new URLSearchParams(search)
  const only = new Set((q.get('only') ?? '').split(','))
  return { words: (q.get('q') ?? '').slice(0, 200), order: SKILL_ORDERS.find((o) => o === q.get('sort')) ?? 'area', only: SKILL_FILTERS.filter((f) => only.has(f)) }
}

/** The query of the address, without its question mark; what is as usual is left out. */
export function skillsQuery({ words, order, only }: SkillsShown): string {
  const q = new URLSearchParams()
  if (words.trim()) q.set('q', words.trim())
  if (order !== 'area') q.set('sort', order)
  if (only.length > 0) q.set('only', SKILL_FILTERS.filter((f) => only.includes(f)).join(','))
  return q.toString()
}

// ── the numbers ─────────────────────────────────────────────────────────────

export type UseOf = ReadonlyMap<string, SkillUseRow>
export const usesBySkill = (uses: SkillUseList | null): UseOf | null => (uses ? new Map(uses.items.map((row) => [row.skill.id, row])) : null)

export const usedNow = (row: SkillUseRow | undefined): number => row?.uses.at(-1) ?? 0
export const usedInYear = (row: SkillUseRow | undefined): number => row?.uses.reduce((sum, n) => sum + n, 0) ?? 0

/** How a skill is used. */
export const MONTH_WAYS = ['chat', 'automation', 'job', 'test'] as const
export const monthUses = (month: SkillUseMonth): number => MONTH_WAYS.reduce((sum, way) => sum + month[way], 0)
export const usesByWay = (months: readonly SkillUseMonth[]) => MONTH_WAYS.map((way) => ({ way, uses: months.reduce((sum, month) => sum + month[way], 0) }))

/** One thumb up is not better than nine of ten: a skill with few ratings stands nearer to the middle. */
export const ratingOf = (row: SkillUseRow | undefined): number => ((row?.up ?? 0) + 1) / ((row?.up ?? 0) + (row?.down ?? 0) + 2)

/** The skills used most: of this month, or of the month before while nobody used one in this month yet. */
export function usedMost(uses: SkillUseList, count = 3): { month: string; isNow: boolean; items: Array<{ row: SkillUseRow; uses: number }> } | null {
  for (const back of [1, 2]) {
    const items = uses.items
      .map((row) => ({ row, uses: row.uses.at(-back) ?? 0 }))
      .filter(({ row, uses }) => uses > 0 && !row.skill.deleted)
      .sort((a, b) => b.uses - a.uses || (a.row.skill.title ?? '').localeCompare(b.row.skill.title ?? '', 'en'))
      .slice(0, count)
    if (items.length > 0) return { month: uses.months.at(-back)!, isNow: back === 1, items }
  }
  return null
}

/** The team has a skill of its own: one that it wrote, brought, took from its library or changed, and not only those that came with the project. */
export const isBegun = (items: readonly SkillSummary[]): boolean => items.some((skill) => (!skill.protected && (skill.source === null || isLibraryCopy(skill))) || skill.changedHere === true)

/** HLP-3: nobody began with skills here, neither by having one nor by using one. Without the numbers it is not known. */
export const isBare = (items: readonly SkillSummary[], uses: SkillUseList | null): boolean =>
  items.length === 0 || (!isBegun(items) && uses !== null && uses.items.every((row) => usedInYear(row) === 0))

// ── the list ────────────────────────────────────────────────────────────────

/** Without the numbers nothing is said to be unused. */
export function isLeft(skill: SkillSummary, filter: SkillFilter, uses: UseOf | null): boolean {
  if (filter === 'changed') return skill.changedHere === true
  if (filter === 'update') return skill.newerVersion !== null
  return uses !== null && usedInYear(uses.get(skill.id)) === 0
}

export interface SkillGroup {
  /** Null: one list of all areas. */
  area: SkillArea | null
  skills: SkillSummary[]
}

export function shownSkills(items: readonly SkillSummary[], { words, order, only }: SkillsShown, uses: UseOf | null): SkillGroup[] {
  const byName = (a: SkillSummary, b: SkillSummary) => a.title.localeCompare(b.title, 'en') || (a.name < b.name ? -1 : 1)
  const byUse = (a: SkillSummary, b: SkillSummary) => usedNow(uses?.get(b.id)) - usedNow(uses?.get(a.id)) || usedInYear(uses?.get(b.id)) - usedInYear(uses?.get(a.id)) || byName(a, b)
  const by: Record<SkillOrder, (a: SkillSummary, b: SkillSummary) => number> = {
    area: byUse,
    used: byUse,
    newest: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || byName(a, b),
    rated: (a, b) => ratingOf(uses?.get(b.id)) - ratingOf(uses?.get(a.id)) || byUse(a, b),
  }
  const found = items.filter((skill) => only.every((f) => isLeft(skill, f, uses)) && holdsWords(words, skill.title, skill.name, skill.description ?? '')).sort(by[order])
  if (found.length === 0) return []
  if (order !== 'area') return [{ area: null, skills: found }]
  return SKILL_AREAS.map((area) => ({ area, skills: found.filter((skill) => areaOf(skill) === area) })).filter((group) => group.skills.length > 0)
}
