/**
 * The switches of an area (BAS-1, #1980): `areas.<id>.features` in the settings names what of the new parts it has, and an administrator
 * turns others on in the Console (`new-parts.ts`). What nobody turned on is off: its pages are not in the Console, and its routes answer as
 * if they were not there. A route says `feature` in its line of the table, a page of the Console too, and other code asks `hasFeature` when
 * it needs to know, not once at the start: a part goes on and off while the program works.
 *
 * To add a name, put its entry into `packages/agent-spec/src/parts/area-parts.ts`: what it is, what it needs and how it was tried.
 */
import { AREA_PART_NAMES, type AreaPartName } from '@nexgile/agent-spec/parts'

export type AreaFeature = AreaPartName
export const AREA_FEATURES = AREA_PART_NAMES as [AreaFeature, ...AreaFeature[]]

export const isFeature = (name: string): name is AreaFeature => (AREA_FEATURES as readonly string[]).includes(name)

/** What is wrong with a name that is none. It says the name when it looks like one: what else stands there could be a secret in the wrong place. */
export function notAFeature(name: string): string {
  const meant = name.trim().toLowerCase().replaceAll('-', '_')
  const said = /^[A-Za-z][\w-]{0,39}$/.test(name) ? `"${name}" ` : ''
  return `${said}is not one of ${AREA_FEATURES.join(', ')}${isFeature(meant) ? `. Write "${meant}"` : ''}`
}

/** Whether an area has a part. An area that the settings do not name has none. */
export const hasFeature = ({ areas }: { areas: ReadonlyArray<{ id: string; features: readonly AreaFeature[] }> }, area: string, feature: AreaFeature): boolean => areas.find(({ id }) => id === area)?.features.includes(feature) ?? false

/** Any of these parts lets an area put several connections under one name of a package (docs/agents/connection-choices.md). */
export const WITH_CHOICES: readonly AreaFeature[] = ['connections', 'mcp']
