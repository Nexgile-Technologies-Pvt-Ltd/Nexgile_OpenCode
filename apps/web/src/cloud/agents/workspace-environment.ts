/**
 * Environments beside workspaces (MCH-4, docs/cloud/environments.md), apart from React's components so that it can be tested alone: from what a new
 * workspace starts, which one an open workspace began with, whether a newer one is there, and what "Start fresh" takes along and leaves behind.
 * Asked only where `cloud.environments` is on.
 */
import { useCallback, useEffect, useState } from 'react'
import { environmentName, WORKSPACE_NAME_MAX, type EnvironmentChoice, type EnvironmentVersion, type WorkspaceEnvironment } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { readStored, writeStored } from '../../host/methods/stored-preference'
import type { WebPage } from '../../host/methods/types'
import { apart } from '../../shell/display'
import { codeOf, reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { createProblem, type CreateProblem } from './new-workspace'
import type { AgentsClient } from './workspaces-store'

export type Said = { key: string; values?: Record<string, string | number> }

/** A new build does not come often, and nobody waits for this answer. */
export const CHOICE_REFRESH_MS = 20_000
export const OF_WORKSPACE_REFRESH_MS = 5 * 60_000

/** The environment's page, at one of its versions. */
export const environmentPath = (orgSlug: string, id: string, number?: number): string => `/o/${encodeURIComponent(orgSlug)}/settings/environments?environment=${encodeURIComponent(id)}${number ? `&version=${number}` : ''}`

const versionOf = (e: EnvironmentVersion): Record<string, string | number> => ({ name: apart(environmentName(e)), number: e.build.number })

/** Asks now, whenever `key` changes, and again every `every` milliseconds while the page is seen. Null: no answer yet, or none that says anything. */
function useAnswer<T>(isOn: boolean, key: string, every: number, ask: () => Promise<T>): { answer: T | null; again(): void } {
  const [state, setState] = useState<{ key: string; answer: T } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!isOn) return setState(null)
    let live = true
    // what went wrong here keeps nobody from working: the line is left out
    const read = () => void ask().then(answer => live && setState({ key, answer }), () => undefined)
    read()
    const timer = setInterval(() => document.visibilityState !== 'hidden' && read(), every)
    return () => {
      live = false
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for what `ask` asks
  }, [isOn, key, every, turn])
  return { answer: state?.key === key ? state.answer : null, again: useCallback(() => setTurn(n => n + 1), []) }
}

export function useEnvironmentChoice(client: AgentsClient, orgId: string, repositoryIds: readonly string[], isWanted: boolean): EnvironmentChoice | null {
  const isOn = useFlag('cloud.environments', orgId) && isWanted && repositoryIds.length > 0
  const ids = repositoryIds.join(',')
  return useAnswer(isOn, `${orgId} ${ids}`, CHOICE_REFRESH_MS, () => client.call('environments.choice', { params: { orgId }, query: { repositoryIds: ids } })).answer
}

export function useWorkspaceEnvironment(client: AgentsClient, orgId: string, workspaceId: string, isWanted = true): { answer: WorkspaceEnvironment | null; again(): void } {
  const isOn = useFlag('cloud.environments', orgId) && isWanted
  return useAnswer(isOn, `${orgId} ${workspaceId}`, OF_WORKSPACE_REFRESH_MS, () => client.call('environments.ofWorkspace', { params: { orgId, workspaceId } }))
}

// ---- a new workspace ----

export interface ChoiceWords {
  title: Said
  hints: Said[]
  /** What there is to look at. */
  shows: { id: string; number?: number } | null
}

/** `isElsewhere`: it is made on a machine of the organisation, where no copy of a disk is. */
export function choiceSays(choice: EnvironmentChoice, repositories: ReadonlyArray<{ id: string; fullName: string }>, isElsewhere: boolean): ChoiceWords {
  const none: Said = { key: 'cloud.newWorkspace.environment.none' }
  if (isElsewhere) return { title: none, hints: [{ key: 'cloud.newWorkspace.environment.elsewhere' }], shows: null }
  const { environment, coming } = choice
  if (environment) {
    const cloned = repositories.filter(r => choice.cloned.includes(r.id)).map(r => apart(r.fullName))
    return {
      title: { key: 'cloud.newWorkspace.environment.version', values: versionOf(environment) },
      hints: [
        { key: 'cloud.newWorkspace.environment.ready' },
        ...(environment.pinned ? [{ key: 'cloud.newWorkspace.environment.chosen' }] : []),
        ...(cloned.length > 0 ? [{ key: 'cloud.newWorkspace.environment.cloned', values: { count: cloned.length, names: formatList(cloned) } }] : []),
      ],
      shows: { id: environment.id, number: environment.build.number },
    }
  }
  if (coming) {
    const values = { name: apart(environmentName(coming)) }
    return { title: none, hints: [coming.building ? { key: 'cloud.newWorkspace.environment.building', values } : { key: 'cloud.newWorkspace.environment.notReady', values }], shows: { id: coming.id } }
  }
  return { title: none, hints: [{ key: 'cloud.newWorkspace.environment.nothing' }], shows: null }
}

// ---- an open workspace ----

/** What a workspace began with, for its settings. */
export function beganWords({ began }: Pick<WorkspaceEnvironment, 'began'>): Said {
  if (!began) return { key: 'cloud.workspace.environment.beganNone' }
  return began.gone ? { key: 'cloud.workspace.environment.beganGone', values: versionOf(began) } : { key: 'cloud.workspace.environment.began', values: versionOf(began) }
}

/** What is there that is newer; null: nothing. */
export function newerWords({ began, newer }: Pick<WorkspaceEnvironment, 'began' | 'newer'>): Said | null {
  if (!newer) return null
  if (!began) return { key: 'cloud.workspace.environment.first', values: versionOf(newer) }
  if (began.id === newer.id) return { key: 'cloud.workspace.environment.newer', values: { ...versionOf(newer), before: began.build.number } }
  return { key: 'cloud.workspace.environment.other', values: { ...versionOf(newer), before: apart(environmentName(began)), beforeNumber: began.build.number } }
}

/** What the new workspace takes along, and what only the old one has. */
export function freshLists(fresh: NonNullable<WorkspaceEnvironment['fresh']>, repositories: ReadonlyArray<{ fullName: string; removed: boolean }>): { keeps: Said[]; leaves: Said[] } {
  const some = (count: number, key: string): Said[] => (count > 0 ? [{ key, values: { count } }] : [])
  return {
    keeps: [
      { key: 'cloud.workspace.environment.fresh.repositories', values: { names: formatList(repositories.filter(r => !r.removed).map(r => apart(r.fullName))) } },
      { key: 'cloud.workspace.environment.fresh.settings' },
      ...some(fresh.people, 'cloud.workspace.environment.fresh.people'),
      ...some(fresh.secrets, 'cloud.workspace.environment.fresh.secrets'),
      ...some(fresh.skills, 'cloud.workspace.environment.fresh.skills'),
      ...some(fresh.ruleSets, 'cloud.workspace.environment.fresh.ruleSets'),
    ],
    leaves: [
      { key: 'cloud.workspace.environment.fresh.notPushed' },
      { key: 'cloud.workspace.environment.fresh.chats' },
      { key: 'cloud.workspace.environment.fresh.installed' },
      { key: 'cloud.workspace.environment.fresh.named' },
      ...some(fresh.connections, 'cloud.workspace.environment.fresh.connections'),
      ...some(fresh.removed, 'cloud.workspace.environment.fresh.removed'),
    ],
  }
}

/** "shop-demo" becomes "shop-demo 2", and that "shop-demo 3"; never longer than a name may be. */
export function nextName(name: string): string {
  const found = /^(.*\S)\s+(\d{1,4})$/su.exec(name)
  const [stem, number] = found ? [found[1]!, Number(found[2]) + 1] : [name.trim(), 2]
  const tail = ` ${number}`
  const signs = [...stem]
  while (signs.join('').length + tail.length > WORKSPACE_NAME_MAX) signs.pop()
  return `${signs.join('').trimEnd()}${tail}`
}

export type FreshProblem = CreateProblem & { isOver?: boolean }

/** Why no new workspace came. `isOver`: there is nothing newer any more, so the dialog has nothing to offer. */
export function freshProblem(error: unknown): FreshProblem {
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'nothing_newer') return { key: 'cloud.workspace.environment.fresh.over', isOver: true }
  if (reasonOf(error) === 'not_workspace_owner') return { key: 'cloud.workspace.environment.fresh.notOwner', isOver: true }
  return createProblem(error)
}

// ---- "Not now" ----

const NOT_NOW_KEY = 'nexgile.web.newerEnvironment.v1' // gitleaks:allow: a storage key name, not a secret (OPS-05)
/** An environment that is built every night has a newer version every morning: who said "Not now" is left alone for a week. */
export const NOT_NOW_MS = 7 * 86_400_000
const REMEMBERED = 200

function kept(page: Pick<WebPage, 'storage'>, now: number): Array<[string, number]> {
  const stored = readStored(page, NOT_NOW_KEY)
  return Array.isArray(stored) ? stored.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' && e[1] > now && e[1] <= now + NOT_NOW_MS) : []
}
export const isNotNow = (page: Pick<WebPage, 'storage'>, workspaceId: string, now: number): boolean => kept(page, now).some(([id]) => id === workspaceId)
export const sayNotNow = (page: Pick<WebPage, 'storage'>, workspaceId: string, now: number): boolean =>
  writeStored(page, NOT_NOW_KEY, [[workspaceId, now + NOT_NOW_MS], ...kept(page, now).filter(([id]) => id !== workspaceId)].slice(0, REMEMBERED))
