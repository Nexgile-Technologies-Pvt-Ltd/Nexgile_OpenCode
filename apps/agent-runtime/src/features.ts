/**
 * The switches of an area (BAS-1, #1980): `areas.<id>.features` in the settings names what of the new parts it has. What is not named is
 * off: its pages are not in the Console, and its routes answer as if they were not there. To add one, put its name into this list and into
 * the table in docs/agents/runtime.md.
 */
export const AREA_FEATURES = ['a2a', 'channels', 'chat', 'connections', 'files', 'flows', 'hosted', 'knowledge', 'mcp', 'outside_index', 'quality', 'runs', 'sealed_box'] as const
export type AreaFeature = (typeof AREA_FEATURES)[number]

export const isFeature = (name: string): name is AreaFeature => (AREA_FEATURES as readonly string[]).includes(name)

/** Whether an area has a part. An area that the settings do not name has none. */
export const hasFeature = ({ areas }: { areas: ReadonlyArray<{ id: string; features: readonly AreaFeature[] }> }, area: string, feature: AreaFeature): boolean => areas.find(({ id }) => id === area)?.features.includes(feature) ?? false
