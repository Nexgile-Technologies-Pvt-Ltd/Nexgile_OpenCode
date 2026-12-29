/**
 * The switches of an area (BAS-1, #1980): `areas.<id>.features` in the settings names what of the new parts it has. What is not named is
 * off: its pages are not in the Console, and its routes answer as if they were not there. A route says `feature` in its line of the table, a
 * page of the Console too, and other code asks `hasFeature`. To add a name, put it into this list, into the table in
 * docs/agents/runtime.md ("New parts of an area") and into the words of the Console (`part.<name>`).
 */
export const AREA_FEATURES = ['a2a', 'alerts', 'answer_sources', 'budgets', 'channels', 'chat', 'computers', 'connections', 'event_addresses', 'files', 'flows', 'hosted', 'knowledge', 'knowledge_facts', 'mcp', 'memory', 'models', 'organization_rules', 'outside_index', 'programs', 'quality', 'questions', 'run_questions', 'runs', 'schedules', 'sealed_box', 'settings', 'signs', 'tours', 'usage', 'web'] as const
export type AreaFeature = (typeof AREA_FEATURES)[number]

export const isFeature = (name: string): name is AreaFeature => (AREA_FEATURES as readonly string[]).includes(name)

/** What is wrong with a name that is none. It says the name when it looks like one: what else stands there could be a secret in the wrong place. */
export function notAFeature(name: string): string {
  const meant = name.trim().toLowerCase().replaceAll('-', '_')
  const said = /^[A-Za-z][\w-]{0,39}$/.test(name) ? `"${name}" ` : ''
  return `${said}is not one of ${AREA_FEATURES.join(', ')}${isFeature(meant) ? `. Write "${meant}"` : ''}`
}

/** Whether an area has a part. An area that the settings do not name has none. */
export const hasFeature = ({ areas }: { areas: ReadonlyArray<{ id: string; features: readonly AreaFeature[] }> }, area: string, feature: AreaFeature): boolean => areas.find(({ id }) => id === area)?.features.includes(feature) ?? false
