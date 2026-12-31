/**
 * The pools of own machines (MCH-10, docs/cloud/own-machines.md, "Pools"), apart from React: what a pool is used for in one line, the form that makes and changes
 * one, and the workspaces that a change concerns.
 */
import { AffectedWorkspaces, MACHINE_LIMITS, type MachinePool, type MachinePoolInput, type PoolUsedBy, type PoolWhenFull } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { formatList, formatNumber } from '../../format'
import { apart } from '../../shell/display'
import { detailsOf, reasonOf } from '../../shell/errors'
import type { Named } from '../components/picked'
import type { SettingsProblem } from '../settings-errors'
import { machineProblem } from './machines-model'

// ---- one line ----

/** So many names are said; the others are counted. */
const NAMES_SAID = 3
/** A repository without its owner, as the card has little room; the dialog has the whole name. */
const shortRepository = (fullName: string): string => fullName.slice(fullName.lastIndexOf('/') + 1)

/** "payment-service, only here", "Who asks for it", "All workspaces". */
export function usedForText(pool: Pick<MachinePool, 'usedBy' | 'onlyHere' | 'repositories' | 'people'>, t: TFunction, locale: string): string {
  const names = [...pool.repositories.map((r) => shortRepository(r.fullName)), ...pool.people.map((p) => p.displayName ?? t('web.settings.machines.people.unnamed'))].map((name) => apart(name))
  const more = names.length - NAMES_SAID
  const who =
    pool.usedBy === 'asked' ? t('web.settings.machines.pools.for.asked')
    : pool.usedBy === 'all' ? t('web.settings.machines.pools.for.all')
    : names.length === 0 ? t('web.settings.machines.pools.for.nobody')
    : formatList(more > 0 ? [...names.slice(0, NAMES_SAID), t('web.settings.machines.pools.for.more', { count: more, number: formatNumber(more, { locale }) })] : names, { locale })
  return pool.onlyHere ? t('web.settings.machines.pools.onlyHere', { who }) : who
}

/** By its own name and by those of its repositories and people. */
export function matchesPool(pool: Pick<MachinePool, 'name' | 'repositories' | 'people'>, text: string): boolean {
  const wanted = text.trim().toLowerCase()
  return [pool.name, ...pool.repositories.map((r) => r.fullName), ...pool.people.map((p) => p.displayName ?? '')].some((name) => name.toLowerCase().includes(wanted))
}

export const WHEN_FULL_KEYS: Readonly<Record<PoolWhenFull, string>> = { wait: 'web.settings.machines.pools.full.wait', cloud: 'web.settings.machines.pools.full.cloud' }
/** What happens when a pool is full, where it is the same for each of them; `noCloud`: none of them ever uses our cloud. */
export function sameWhenFull(pools: ReadonlyArray<Pick<MachinePool, 'whenFull' | 'onlyHere'>>): { whenFull: PoolWhenFull; noCloud: boolean } | null {
  const first = pools[0]?.whenFull
  return first !== undefined && pools.every((p) => p.whenFull === first) ? { whenFull: first, noCloud: pools.every((p) => p.onlyHere) } : null
}

// ---- the form ----

export interface PoolForm {
  name: string
  usedBy: PoolUsedBy
  repositories: readonly Named[]
  people: readonly Named[]
  onlyHere: boolean
  whenFull: PoolWhenFull
}

export const NEW_POOL: PoolForm = { name: '', usedBy: 'asked', repositories: [], people: [], onlyHere: false, whenFull: 'wait' }
export const formOf = (pool: MachinePool, unnamed: string): PoolForm => ({
  name: pool.name,
  usedBy: pool.usedBy,
  repositories: pool.repositories.map(({ id, fullName }) => ({ id, name: fullName })),
  people: pool.people.map(({ userId, displayName }) => ({ id: userId, name: displayName ?? unnamed })),
  onlyHere: pool.onlyHere,
  whenFull: pool.whenFull,
})

/** A pool that somebody asks for binds nobody, and one whose workspaces run only here never goes to our cloud. */
export const bindsNow = (form: Pick<PoolForm, 'usedBy' | 'onlyHere'>): boolean => form.usedBy !== 'asked' && form.onlyHere

/** What the route takes. A choice that the form does not show counts for nothing. */
export function poolBody(form: PoolForm): Omit<MachinePoolInput, 'accepted'> {
  const isListed = form.usedBy === 'listed'
  return {
    name: form.name.trim(),
    usedBy: form.usedBy,
    repositoryIds: isListed ? form.repositories.map((r) => r.id) : [],
    userIds: isListed ? form.people.map((p) => p.id) : [],
    onlyHere: bindsNow(form),
    whenFull: bindsNow(form) ? 'wait' : form.whenFull,
  }
}

/** What is missing before it can be saved. */
export function poolFault(form: PoolForm): SettingsProblem | null {
  if (form.name.trim() === '') return { key: 'web.settings.machines.pools.missing.name' }
  if (form.usedBy !== 'listed') return null
  if (form.repositories.length + form.people.length === 0) return { key: 'web.settings.machines.pools.missing.listed' }
  if (form.repositories.length > MACHINE_LIMITS.poolRepositories) return { key: 'web.settings.machines.pools.missing.fewerRepositories', values: { max: MACHINE_LIMITS.poolRepositories } }
  if (form.people.length > MACHINE_LIMITS.poolPeople) return { key: 'web.settings.machines.pools.missing.fewerPeople', values: { max: MACHINE_LIMITS.poolPeople } }
  return null
}

const idsOf = (list: readonly Named[]) => list.map((one) => one.id).sort().join()
export function isSamePool(form: PoolForm, before: PoolForm): boolean {
  const [a, b] = [poolBody(form), poolBody(before)]
  return a.name === b.name && a.usedBy === b.usedBy && a.onlyHere === b.onlyHere && a.whenFull === b.whenFull && (a.usedBy !== 'listed' || (idsOf(form.repositories) === idsOf(before.repositories) && idsOf(form.people) === idsOf(before.people)))
}

// ---- refusals ----

/** The words for a refused change of a pool. */
export function poolProblem(error: unknown): SettingsProblem {
  if (reasonOf(error) === 'name_taken') return { key: 'web.settings.machines.pools.problem.nameTaken' }
  if (reasonOf(error) === 'changed_meanwhile') return { key: 'web.settings.machines.pools.problem.changed' }
  return machineProblem(error)
}

/** The workspaces that the change concerns, when that is why it was refused. */
export function affectedBy(error: unknown): AffectedWorkspaces | null {
  const parsed = AffectedWorkspaces.safeParse(detailsOf(error))
  return parsed.success ? parsed.data : null
}
export const AFFECTED_KEYS: Readonly<Record<AffectedWorkspaces['workspaces'][number]['what'], string>> = {
  cannot_start: 'web.settings.machines.affected.cannotStart',
  waits_on: 'web.settings.machines.affected.waitsOn',
  ends: 'web.settings.machines.affected.ends',
}
