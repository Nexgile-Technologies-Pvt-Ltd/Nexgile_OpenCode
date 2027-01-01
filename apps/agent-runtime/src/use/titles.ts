/** How the packages in use and the settings of an area name what stands in its reports (OBS-3, SEE-4). */
import type { UsageTitles } from '@nexgile/agent-runtime/usage'
import { agentsInUse } from '../agents/in-use.ts'
import { choicesNow, titlesOfChoice } from '../area-settings/connection-choices.ts'
import type { Runtime } from '../runtime.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'

/** How the packages in use and the settings name something now. */
export async function titlesOfUse(runtime: Runtime, area: string): Promise<UsageTitles> {
  const [agents, packages] = await Promise.all([agentsInUse(runtime, area), packagesForTitles(runtime, area)])
  const known = new Map(agents.flatMap(({ release, agent, pkg }) => [[`agent ${release.package}/${agent.id}`, agent.title] as const, ...Object.values(pkg.workflows).map(({ id, title }) => [`workflow ${release.package}/${id}`, title] as const)]))
  const centres = new Map(runtime.areaSettings.of(area, 'usage').costCentres.map(({ id, title }) => [id, title ?? null]))
  const choices = choicesNow(runtime.settings, runtime.areaSettings)(area)
  return {
    package: titlesIn(packages).package, agent: (name, id) => known.get(`agent ${name}/${id}`) ?? null, workflow: (name, id) => known.get(`workflow ${name}/${id}`) ?? null, centre: (id) => centres.get(id) ?? null,
    choice: (name, connection, key) => titlesOfChoice(choices, { package: name, connection, key }),
  }
}
