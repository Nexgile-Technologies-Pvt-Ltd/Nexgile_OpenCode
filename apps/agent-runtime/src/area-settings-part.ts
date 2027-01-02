/** The settings that administrators change in the Console: the reader that every part of the program asks, and the desk where a change is made (BAS-2, #1981). */
import { isDeepStrictEqual } from 'node:util'
import { kindOf, LiveSettings, type NamedKind, type SettingKind, SettingsDesk, withChange, withoutChange } from '@nexgile/agent-runtime/area-settings'
import { whyNotAcross } from '@nexgile/agent-runtime/connectors'
import type { Clock, ServiceState } from '@nexgile/agent-runtime/contracts'
import { listPartsFromStart, listPeopleFor, type Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import type { AroundConnections, ServerRules } from './area-settings/connections.ts'
import type { AroundChoices } from './area-settings/connection-choices.ts'
import type { AroundAddresses } from './area-settings/event-addresses.ts'
import type { OrganizationRulesAbove } from './area-settings/memory-services.ts'
import { whyNotPlace } from './area-settings/outside-places.ts'
import type { AroundSchedules } from './area-settings/schedules.ts'
import { areaSettingKinds, type AreaSettingsNow } from './area-settings/kinds.ts'
import { hasName, SETTINGS_OF_THE_FILE, type SettingOfPages } from './area-settings/names.ts'
import { SecretUses, type SettingWithSecrets } from './area-settings/secret-uses.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { AroundParts } from './new-parts/kind.ts'
import { needsNow } from './new-parts/needs.ts'
import { partsNow, type PartsNow } from './new-parts/now.ts'
import { type AroundStops, rulesOver, whatStops } from './new-parts/stops.ts'
import { lookingPart, type Part } from './parts.ts'
import { type Settings, waitingRules } from './settings.ts'

/** Each copy of the Runtime looks for changes so often: one short question for all areas together. */
export const LOOK_EVERY_MS = 2_000

export interface AreaSettingsInProgram {
  areaSettings: AreaSettingsNow
  settingsDesk: SettingsDesk
  /** Which parts the areas have, what they need and what stands still without them (RDY-1). */
  newParts: PartsInProgram
  /** Who uses the named secrets of the areas (TOL-1). */
  secretUses: SecretUses
  part: Part
}

export type PartsInProgram = AroundParts & Pick<PartsNow, 'inFile' | 'fromStart' | 'rests'>

/** What the program has that says more about parts than the settings do. */
export interface AroundNewParts {
  boxes(): Promise<ServiceState | null>
  inUse: AroundStops['inUse']
}

/** Kinds whose values hold on their own, and with which nobody works when this part is off. */
const USED_BY: Readonly<Partial<Record<SettingOfPages, AreaFeature>>> = { budgets: 'budgets', quality: 'quality' }

export async function createAreaSettings({ settings, store, clock, log, serverRules, studioRules, above, connections, schedules, eventAddresses, organizationAbove, aroundParts }: { settings: Settings; store: Store; clock: Clock; log: Log; /** Which addresses a page may name. */ serverRules?: ServerRules; /** What the units in Studio say about the content checks (ORG-3). */ studioRules?: Pick<StudioRules, 'contentOf' | 'onChange'>; /** The rules of the organisation (SAF-1). */ above?: (name: string, value: unknown) => unknown; /** What is around the connections. */ connections?: AroundConnections & AroundChoices; schedules?: AroundSchedules; eventAddresses?: AroundAddresses; /** Which memory services the rules of the organisation allow. */ organizationAbove?: OrganizationRulesAbove; aroundParts?: AroundNewParts }, everyMs = LOOK_EVERY_MS): Promise<AreaSettingsInProgram> {
  const parts = partsNow(settings, await store.asAdministrator(listPartsFromStart, 'settings.parts_from_start'))
  const peopleFor: AroundConnections['peopleFor'] = (area, who) => store.inArea(area, (tx) => listPeopleFor(tx, who), 'settings.people')
  const kindsFor = (of: Settings, now: PartsNow, around?: AroundParts) => areaSettingKinds(of, clock, serverRules, studioRules, { ...connections, peopleFor }, schedules, eventAddresses, organizationAbove, { now, ...(around && { around }) })
  const byId = new Map(settings.areas.map((area) => [area.id, area]))
  const needsTwo = (area: string, name: string): boolean => hasName(byId.get(area)?.twoPeople ?? [], name)
  /** The kinds of an area that has only these parts, and whether anything works with a value of one of them then. */
  const kindsWith = (areaId: string, then: readonly AreaFeature[]) => {
    const kindsThen = kindsFor({ ...settings, areas: settings.areas.map((area) => (area.id === areaId ? { ...area, features: [...then] } : area)) }, parts)
    return (name: string): NamedKind | null => {
      const named = kindOf(kindsThen, name)
      if (!named || named.kind.isThere?.(areaId) === false) return null
      const part = USED_BY[named.id as SettingOfPages]
      return part === undefined || then.includes(part) ? named : null
    }
  }
  const aroundStops: AroundStops = {
    on: (area) => byId.get(area)?.features ?? [],
    stored: (area) => areaSettings.stored(area),
    stillHold(areaId, then, stored) {
      if (!then.includes('settings')) return new Set()
      const usedThen = kindsWith(areaId, then)
      return new Set([...stored].flatMap(([name, { row }]) => {
        const named = row.value === null ? null : usedThen(name)
        return named?.kind.read(areaId, row.value!, named.key).ok ? [name] : []
      }))
    },
    looser(areaId, then, stored) {
      const usedThen = kindsWith(areaId, then)
      const still = aroundStops.stillHold(areaId, then, stored)
      const fall = [...stored].flatMap(([name, { kind: named, not, row }]) => {
        if (!named || not !== null || row.value === null || still.has(name)) return []
        const [reading, inItsPlace] = [named.kind.read(areaId, row.value, named.key), usedThen(name) && withoutChange(named, areaId)]
        if (!reading.ok || !inItsPlace) return []
        const now = withChange(named, areaId, reading.value)
        const isForTwo = named.kind.second === 'always' || needsTwo(areaId, name) ? !isDeepStrictEqual(now, inItsPlace.value) : named.kind.second === 'looser' && (named.kind.looser?.(now, inItsPlace.value).length ?? 0) > 0
        return isForTwo ? [name] : []
      })
      // the rule stays where it is, of the area, of its units or of the organisation, and nobody holds a text against it any more
      const goes = (part: AreaFeature): boolean => hasFeature(settings, areaId, part) && !then.includes(part)
      const content = areaSettings.of(areaId, 'content')
      const isUnheld = (goes('answer_sources') && (content.sources !== null || content.whatWasDone !== null || content.everyQuestion !== null)) || (goes('organization_rules') && waitingRules(content).length > 0)
      return [...new Set([...fall, ...(isUnheld ? ['content'] : [])])].sort()
    },
    inUse: aroundParts?.inUse ?? (async () => []),
  }
  const partsAround: AroundParts = {
    needs: needsNow({ settings, areaSettings: () => areaSettings, boxes: aroundParts?.boxes ?? (async () => null), closed: whyNotAcross, outside: (areaId, place) => {
      if (Object.hasOwn(areaSettings.of(areaId, 'outsidePlaces'), place)) return 'connected'
      const area = byId.get(areaId)
      return area && whyNotPlace(area, place, organizationAbove?.outside ?? (() => null)) === null ? 'possible' : null
    } }),
    rulesOver: rulesOver(aroundStops),
    stops: whatStops(aroundStops),
  }
  const kinds = kindsFor(settings, parts, partsAround)
  const isLocked = (area: string, name: string): boolean => hasName(byId.get(area)?.locked ?? [], name)
  const areaSettings: AreaSettingsNow = new LiveSettings({ store, keys: settings.encryptionKeys, clock, kinds, isOn: (area) => hasFeature(settings, area, 'settings'), isLocked, first: { id: 'parts', take: parts.take }, ...(above && { above }), log })
  // before anything asks for a value: a run that goes on right after the start works with the ones of the Console too
  await areaSettings.look()
  const forget = studioRules?.onChange(({ areaId, what }) => void (what === 'content' && areaSettings.renew(areaId, 'content')))
  const settingsDesk = new SettingsDesk({
    store, keys: settings.encryptionKeys, clock, kinds, live: areaSettings, isLocked,
    isOnlyInFile: (name) => (SETTINGS_OF_THE_FILE as readonly string[]).includes(name),
    needsTwo,
  })

  const secretUses = new SecretUses(settings, () => kinds as unknown as Readonly<Record<SettingWithSecrets, SettingKind>>)
  return { areaSettings, settingsDesk, secretUses, newParts: { inFile: parts.inFile, fromStart: parts.fromStart, rests: parts.rests, ...partsAround }, part: lookingPart('area-settings', () => areaSettings.look(), everyMs, forget) }
}
