/** Easy requests of a role at a cheaper model: what a person changes about it, and what the tests and this month say. */
import { type Draft, isChanged, keyOf, type Levels, type LevelsOfRole, type ModelsOfArea, type OneLevel, type Role, savedDraft, withValue } from './draft.ts'

export type LevelName = 'easy' | 'hard' | 'decides'
type OfRelease = LevelsOfRole['releases'][number]
type Numbers = NonNullable<OfRelease['compared']>['without']

/** Roles whose model answers no request of an agent: another one would have nothing to do. */
const NEVER = new Set(['reserve', 'judge', 'search-draft'])
export const mayHaveLevels = ({ role, writes, agents, levels }: Role): boolean => levels !== null || (writes && (agents > 0 || !NEVER.has(role)))

/** The models to choose from: those that the area names somewhere, each once and with its price where one stands beside it. */
export function knownModels(data: ModelsOfArea | undefined): OneLevel[] {
  const found = new Map<string, OneLevel>()
  for (const role of data?.roles ?? []) {
    if (!role.writes) continue
    const { models, values } = savedDraft(role)
    const { easy, hard, decides } = values.levels ?? {}
    for (const { when: _, ...one } of [...models, easy ?? [], hard ?? [], decides ?? []].flat() as Array<OneLevel & { when?: unknown }>) {
      const key = keyOf(one)
      if (!found.has(key) || (one['prices'] !== undefined && found.get(key)!['prices'] === undefined)) found.set(key, one as OneLevel)
    }
  }
  return [...found.values()].toSorted((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
}

/** Null takes the model away. Without one for easy requests there is nothing left. */
export function withLevel(draft: Draft, name: LevelName, one: OneLevel | null): Draft {
  const { [name]: _, ...others } = draft.values.levels ?? ({} as Levels)
  if (name === 'easy' && one === null) return withValue(draft, 'levels', undefined)
  return withValue(draft, 'levels', { ...others, ...(one && { [name]: one }) } as Levels)
}
export const withLevels = (draft: Draft, part: Partial<Levels>): Draft => (draft.values.levels ? withValue(draft, 'levels', { ...draft.values.levels, ...part }) : draft)

/** Nothing else of the role has been changed. */
export const areOnlyLevelsChanged = (draft: Draft, value: unknown): boolean => {
  const { levels: _, ...before } = (value ?? {}) as { levels?: unknown }
  return isChanged(draft, value) && !isChanged(withValue(draft, 'levels', undefined), before)
}

/** The tests that ran prove nothing about these models, or about one that may be less sure. */
export function levelsAskForTests(draft: Draft, value: unknown): boolean {
  const { levels: now } = draft.values
  if (!now || now.on === false) return false
  const { levels: before, ...first } = (value ?? {}) as { connection?: string; model?: string; levels?: Levels }
  const names = (role: { connection?: string; model?: string } | undefined, levels: Levels | undefined) => JSON.stringify([role?.connection, role?.model, ...[levels?.easy, levels?.hard, levels?.decides].map((one) => one && keyOf(one))])
  return names(draft.models[0], now) !== names(first, before) || (now.sureFrom ?? 0.8) < (before?.sureFrom ?? 0.8)
}

export interface Together {
  without: Numbers
  with: Numbers
  steps: LevelsOfRole['month']['steps']
}
/** The tests of all packages that ran with both, as one. The time in the middle of two packages is none of their times, so then there is none. */
export function together(releases: readonly OfRelease[]): Together | null {
  const all = releases.flatMap(({ compared }) => compared ?? [])
  if (all.length <= 1) return all[0] ?? null
  const sum = (numbers: readonly number[]): number => numbers.reduce((total, one) => total + one, 0)
  const side = (which: 'without' | 'with'): Numbers => {
    const its = all.map((one) => one[which])
    const runs = sum(its.map((one) => one.runs))
    const costUsd = its.some((one) => one.costUsd === null) || runs === 0 ? null : sum(its.map((one) => one.costUsd! * one.runs)) / runs
    return { tests: sum(its.map(({ tests }) => tests)), right: sum(its.map(({ right }) => right)), runs, costUsd, ms: null }
  }
  const steps = (level: 'easy' | 'normal' | 'hard') => sum(all.map((one) => one.steps[level]))
  return { without: side('without'), with: side('with'), steps: { easy: steps('easy'), normal: steps('normal'), hard: steps('hard') } }
}
