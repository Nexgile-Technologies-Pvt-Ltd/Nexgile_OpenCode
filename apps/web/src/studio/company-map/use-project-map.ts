/** What a project has of the company map (CMP-5), and the step that takes something of it. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, type StudioMapTake, type StudioProjectCompanyMap, type StudioSaved, type StudioTakeDecision, type StudioTakeEffect } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSetFlag } from '../../shell/flags'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import type { EarlyAnswer } from './early'
import { companyMapProblem, isOld, messageWords, nameOfKey } from './words'

/** What somebody else approves in the map shows without a reload. */
const REFRESH_MS = 60_000

export interface ProjectMap {
  /** Null while it is read for the first time, and when that did not work. */
  value: StudioProjectCompanyMap | null
  /** Why it could not be read. What was read before stays. */
  error: unknown
  reading: boolean
  again(): void
}

/** Null: the switch is off. `version`: another one of the project has other copies. `early`: what the page asked when it opened. */
export function useProjectMap(client: StudioClient, { orgId, projectId }: { orgId: string; projectId: string }, version: number, early?: EarlyAnswer): ProjectMap | null {
  const isOn = useSetFlag('cloud.company_map', orgId)
  const read = useCallback(async (signal: AbortSignal) => (await early?.take(version)) ?? client.call('studio.companyMap.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version, early])
  const { value, error, reading, again } = useRead(isOn ? read : null)
  const kept = useKeptAnswer({ value, error, reading })
  usePeriodicRefresh(again, REFRESH_MS)
  return isOn ? { ...kept, reading, again } : null
}

/** What a person has said beside what they take. */
export interface Said {
  connections: Readonly<Record<string, string>>
  decisions: readonly StudioTakeDecision[]
  rowsFor: string | null
}
export const NOTHING_SAID: Said = { connections: {}, decisions: [], rowsFor: null }
export const saidBody = ({ connections, decisions, rowsFor }: Said): Pick<StudioMapTake, 'connections' | 'decisions' | 'rowsFor'> => ({
  ...(Object.keys(connections).length > 0 && { connections: { ...connections } }), ...(decisions.length > 0 && { decisions: [...decisions] }), ...(rowsFor !== null && { rowsFor }),
})

export interface TakeStep {
  busy: boolean
  error: unknown
  /** Takes what `effect` has shown, as it was shown. */
  take(effect: StudioTakeEffect, said: Said, isNewer: boolean): void
}
/** `onOld`: what the person saw is not so any more, and nothing was taken. */
export function useTake(client: StudioClient, params: { orgId: string; projectId: string }, onTaken: (saved: StudioSaved, effect: StudioTakeEffect) => void, onOld: () => void): TakeStep {
  const { t } = useTranslation()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, companyMapProblem)
  const take: TakeStep['take'] = (effect, said, isNewer) => void run('take', async () => {
    const named = effect.entries.filter(({ chosen }) => chosen)
    const body: StudioMapTake = {
      entries: effect.entries.map(({ kind, id, at, inPart }) => ({ kind, id, at, ...(inPart && { inPart }) })), base: effect.projectVersion, ...saidBody(said),
      message: startOf(messageWords(t, effect.map, named.map(({ title }) => title), isNewer), STUDIO_PROJECT_LIMITS.message),
    }
    try {
      const saved = await once({ take: body.entries!.map(nameOfKey), ...saidBody(said) }, (idempotencyKey, sent: StudioMapTake) => client.call('studio.companyMap.take', { params, body: sent }, { idempotencyKey }), body)
      onTaken(saved, effect)
    } catch (caught) {
      if (isOld(caught)) onOld()
      throw caught
    }
  })
  return { busy: busy !== null, error, take }
}
