/** What a project says about the company map (USE-5): `spec_projects.settings.companyMap`, changed on the project's settings route. */
import type { OrgTx } from '@nexgile/db'
import { type MapInProjectSettings, MAP_IN_PROJECT_DEFAULTS } from '@nexgile/platform-client'

export function mapSettingsOf(settings: unknown): MapInProjectSettings {
  const said = (settings as { companyMap?: Record<string, unknown> } | null | undefined)?.companyMap
  return { guests: said?.guests === true ? true : MAP_IN_PROJECT_DEFAULTS.guests }
}

/** Whether the guests of this project see what a word of the map means. Nobody said so: they do not. */
export async function guestsSeeTheMap(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.map_words.settings')<{ settings: unknown }>`select settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return mapSettingsOf(row?.settings).guests
}
