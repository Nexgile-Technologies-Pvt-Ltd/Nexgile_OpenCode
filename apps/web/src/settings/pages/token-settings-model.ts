/** What the card "What a token can set" says (CLI-10): the areas of the settings with their kinds, and what only a person does, as the platform lists them. */
import { SETTINGS_AREAS, type SettingsArea, type SettingsCatalogue } from '@nexgile/platform-client'

/** So many lines of what only a person does stand there before "Show all". */
export const NOT_SHOWN = 3

export const AREA_KEYS: Readonly<Record<SettingsArea, string>> = {
  general: 'web.settings.apiTokens.canSet.area.general',
  people: 'web.settings.apiTokens.canSet.area.people',
  git: 'web.settings.apiTokens.canSet.area.git',
  secrets: 'web.settings.apiTokens.canSet.area.secrets',
  network: 'web.settings.apiTokens.canSet.area.network',
  tools: 'web.settings.apiTokens.canSet.area.tools',
  budgets: 'web.settings.apiTokens.canSet.area.budgets',
  rules: 'web.settings.apiTokens.canSet.area.rules',
  workspaces: 'web.settings.apiTokens.canSet.area.workspaces',
  company_map: 'web.settings.apiTokens.canSet.area.companyMap',
}

export interface AreaRow {
  area: SettingsArea
  kinds: SettingsCatalogue['kinds']
}

/** The areas in the order of the platform. What can only be read has a line of its own among what a person does (`readAs`). */
export function areasOf({ kinds, not }: SettingsCatalogue): AreaRow[] {
  const ownLine = new Set(not.map((n) => n.readAs))
  return SETTINGS_AREAS.map((area) => ({ area, kinds: kinds.filter((k) => k.area === area && !ownLine.has(k.kind)) })).filter((row) => row.kinds.length > 0)
}
