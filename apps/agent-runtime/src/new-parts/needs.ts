/** What a part of an area needs beside the other parts, and whether it is there (RDY-1). */
import type { ServiceState } from '@nexgile/agent-runtime/contracts'
import type { PlaceName } from '@nexgile/agent-runtime/outside-places'
import { AREA_PARTS, type AreaPart, type PartNeed } from '@nexgile/agent-spec/parts'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import type { AreaFeature } from '../features.ts'
import type { Settings } from '../settings.ts'

export interface NeedNow {
  kind: PartNeed['kind']
  must: boolean
  /** Of a model: the roles of which one is enough. */
  roles: readonly string[]
  isThere: boolean
  /** Why it is not, when the settings have it: the service of the boxes says so itself. Null: the settings have none. */
  why: string | null
}

export interface AroundNeeds {
  settings: Pick<Settings, 'boxes' | 'mail' | 'office' | 'studio'>
  areaSettings(): Pick<AreaSettingsNow, 'of'>
  /** What the service of the boxes says of itself. Null: it is silent, or there is none. */
  boxes(): Promise<ServiceState | null>
  /** Why the closed process that puts parts of several sources together (ACR-4) does not start on this machine, or null. */
  closed(): Promise<string | null>
  /** An account at another company does the same work (APP-4): `connected`, or one that an administrator may connect afterwards. */
  outside?(areaId: string, place: PlaceName): 'connected' | 'possible' | null
}
/** Where else the work of a box can be done. */
const PLACE_FOR: Readonly<Partial<Record<PartNeed['kind'], PlaceName>>> = { box: 'e2b', computer_box: 'browserbase' }

const SILENT = 'The service of the sealed boxes does not answer.'

/** One question to the service of the boxes for all parts of a page. */
export function needsNow({ settings, areaSettings, boxes, closed, outside }: AroundNeeds): (areaId: string, parts: readonly AreaFeature[]) => Promise<Map<AreaFeature, NeedNow[]>> {
  return async (areaId, parts) => {
    const all = parts.map((name) => [name, (AREA_PARTS[name] as AreaPart).needs ?? []] as const)
    const asksBoxes = settings.boxes !== null && all.some(([, needs]) => needs.some(({ kind }) => kind.endsWith('box')))
    const [state, whyNotClosed] = await Promise.all([asksBoxes ? boxes() : null, all.some(([, needs]) => needs.some(({ kind }) => kind === 'closed_process')) ? closed() : null])
    const inBoxes = (own: { way: unknown; why: string | null } | null): Pick<NeedNow, 'isThere' | 'why'> =>
      settings.boxes === null ? { isThere: false, why: null } : state === null ? { isThere: false, why: SILENT } : own ? { isThere: own.way !== null, why: own.way === null ? own.why : null } : { isThere: false, why: 'The service of the sealed boxes makes none of this kind.' }
    const lookAt = (need: PartNeed): Pick<NeedNow, 'isThere' | 'why'> => {
      switch (need.kind) {
        case 'model': {
          const models = areaSettings().of(areaId, 'models')
          return { isThere: need.roles.some((role) => Object.hasOwn(models, role)), why: null }
        }
        case 'box':
          return inBoxes(state)
        case 'browser_box':
          return inBoxes(state?.browser ?? null)
        case 'computer_box':
          return inBoxes(state?.computers ?? null)
        case 'workbench_box':
          return inBoxes(state?.benches ?? null)
        case 'closed_process':
          return { isThere: whyNotClosed === null, why: whyNotClosed }
        case 'studio':
        case 'mail':
        case 'office':
          return { isThere: settings[need.kind] !== null, why: null }
      }
    }
    const needNow = (need: PartNeed): NeedNow => {
      const now = { kind: need.kind, must: need.must, roles: need.kind === 'model' ? need.roles : [], ...lookAt(need) }
      const place = PLACE_FOR[need.kind]
      if (now.isThere || place === undefined) return now
      const there = outside?.(areaId, place) ?? null
      // it is connected on the page of the part, which is there only when the part is on
      return there === null ? now : { ...now, must: false, isThere: there === 'connected' }
    }
    return new Map(all.map(([name, needs]) => [name, needs.map(needNow)]))
  }
}
