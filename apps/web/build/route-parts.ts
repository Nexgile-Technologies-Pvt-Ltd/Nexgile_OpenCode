/**
 * Which file of schemas has a route (PRF, #2286).
 *
 * The web app's client loads the route table at the first call that needs a route the shell does not have. The whole table is 2,700
 * routes in 370 files, and making their schemas takes the browser a third of a second, which stood before the first row of every list.
 * A page calls about a dozen of them. So the build writes down where each route of an area is (`src/specs/route-parts.ts`,
 * `src/studio/route-parts.ts` and `src/company-map/route-parts.ts` are empty in the sources), and the client loads the file of the route it calls. For all other pages there is
 * one list of every route (`src/shell/route-parts.ts`), which the client loads at the first call that no area has. Whatever is not found
 * loads the whole table, as before; for Studio, whose 116 files take a sixth of a second, its own table (`studio-routes.ts`).
 *
 * It is read from the schema files themselves (`export const SPECS_…_ROUTES = { 'specs.…': …`), so a new route needs nothing here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

export const SCHEMAS_DIR = resolve(__dirname, '../../../packages/platform-client/src/schemas')
export interface RoutePartsArea {
  /** The module that the build fills, and what it exports. */
  module: string
  /** The module in the same folder that everything of the area is opened from. */
  from: string
  name: string
  /** The area's own routes, and those of others that its pages call too. `''` begins every one. */
  starts: readonly string[]
}
/** What the pages of these areas ask beside their own: may I, is there a model, what is left of my budget, who works here. */
const BOTH = ['ai.connections.', 'ai.policy.', 'budgets.', 'me.apiTokens.', 'orgs.members.', 'orgs.personalData.', 'orgs.roleRequest.', 'repositories.', 'repositoryRights.', 'threadMachines.', 'workspaces.'] as const
export const ROUTE_PARTS_AREAS: readonly RoutePartsArea[] = [
  {
    module: '/apps/web/src/specs/route-parts.ts', name: 'SPECS_ROUTE_PARTS', from: 'routes.tsx',
    starts: [...BOTH, 'specs.', 'companyMapNumbers.list', 'companyMapNumbers.value', 'studio.assistant.stop', 'handover.', 'ticketStarts.', 'objects.', 'git.installations.', 'incidents.', 'me.oauthGrants.', 'me.push.', 'oauth.resourceMetadataMcp', 'orgs.home.', 'orgs.invitations.', 'orgs.keepRecordings.'],
  },
  {
    module: '/apps/web/src/studio/route-parts.ts', name: 'STUDIO_ROUTE_PARTS', from: 'routes.tsx',
    starts: [
      ...BOTH, 'studio.', 'studioLink.', 'me.given.', 'me.hosted.', 'me.trials.', 'me.tryPlace.', 'orgs.timeZone.',
      // what Studio shares with Specs: the pictures of a file, the people to name, and how work is stopped
      'specs.agentChats.cancel', 'specs.agentJobs.', 'specs.cloudRuns.stop', 'specs.commentChecks.ask', 'specs.comments.listThreads', 'specs.knowledge.pictures.', 'specs.lostPrograms.stopSession', 'specs.members.list', 'specs.projects.workspaceLine',
      'specs.recovery.pause', 'specs.testRuns.agentRunStop',
    ],
  },
  {
    module: '/apps/web/src/company-map/route-parts.ts', name: 'MAP_ROUTE_PARTS', from: 'MapPage.tsx',
    // what it has from Studio: its map of a project and what is beside it, and the work that watches a number
    starts: [...BOTH, 'companyMap', 'companySources.', 'ai.cowork', 'orgs.timeZone.', 'studio.companyMap.', 'studio.map.', 'studio.tables.asked', 'studio.tryFiles.', 'tasks.'],
  },
]

/** The list for every page that is in none of them: each route that is in a file of schemas. */
export const ALL_ROUTE_PARTS: Omit<RoutePartsArea, 'from'> = { module: '/apps/web/src/shell/route-parts.ts', name: 'ROUTE_PARTS', starts: [''] }

/** Where a route is: its file without the ending, and the name of the table in it. */
export interface RoutePlace {
  file: string
  table: string
}

/** The routes whose ids begin with one of `starts`, each with its place. A route that stands in two tables counts for the one with fewer routes. */
export function routePlaces(files: ReadonlyMap<string, string>, starts: readonly string[]): Map<string, RoutePlace> {
  const found = new Map<string, RoutePlace & { size: number }>()
  for (const [file, code] of files) {
    for (const [, table, body] of code.matchAll(/^export const (\w+_ROUTES) = \{\n([\s\S]*?)^\}(?: as const)?(?: satisfies .+)?$/gm)) {
      const ids = [...body!.matchAll(/^ {2}'([\w.]+)':/gm)].map(([, id]) => id!)
      for (const id of ids) {
        if (!starts.some((start) => id.startsWith(start)) || (found.get(id)?.size ?? Infinity) <= ids.length) continue
        found.set(id, { file: file.replace(/\.ts$/, ''), table: table!, size: ids.length })
      }
    }
  }
  return new Map([...found].map(([id, { file, table }]) => [id, { file, table }]))
}

/**
 * Beginnings of ids and where the client finds what begins so: `specs.features.` for all routes of that name. Where they stand in several
 * files the one with most of them has the name, and each other route its whole id. The longer ones first: the client takes the first that fits.
 */
export function routeStarts(places: ReadonlyMap<string, RoutePlace>): Array<[start: string, place: RoutePlace]> {
  const keyOf = ({ file, table }: RoutePlace) => `${file}#${table}`
  const starts = new Map<string, RoutePlace>()
  for (const [name, routes] of Map.groupBy(places, ([id]) => id.split('.').slice(0, 2).join('.'))) {
    const most = [...Map.groupBy(routes, ([, place]) => keyOf(place)).values()].reduce((a, b) => (b.length > a.length ? b : a))[0]![1]
    for (const [id, place] of routes) {
      if (id !== name && keyOf(place) === keyOf(most)) starts.set(`${name}.`, place)
      else starts.set(id, place)
    }
  }
  return [...starts].sort(([a], [b]) => b.length - a.length || (a < b ? -1 : 1))
}

export function routePartsCode(name: string, starts: ReadonlyArray<[string, RoutePlace]>): string {
  const tables = [...new Map(starts.map(([, place]) => [`${place.file}#${place.table}`, place])).entries()]
  const names = new Map(tables.map(([key], at) => [key, `p${at}`]))
  return [
    ...tables.map(([key, { file, table }]) => `const ${names.get(key)} = async () => (await import('@nexgile/platform-client/schemas/${file}')).${table}`),
    `export const ${name} = {`,
    ...starts.map(([start, { file, table }]) => `  ${JSON.stringify(start)}: ${names.get(`${file}#${table}`)},`),
    '}',
    '',
  ].join('\n')
}

export const schemaFiles = (): Map<string, string> => new Map(readdirSync(SCHEMAS_DIR).filter((name) => name.endsWith('.ts')).map((name) => [name, readFileSync(join(SCHEMAS_DIR, name), 'utf8')]))

/** Fills the modules of the areas. */
export const webRouteParts = (): Plugin => ({
  name: 'nexgile-web-route-parts',
  enforce: 'pre',
  transform(_code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0]!
    const area = [...ROUTE_PARTS_AREAS, ALL_ROUTE_PARTS].find(({ module }) => file.endsWith(module))
    if (!area) return null
    const files = schemaFiles()
    for (const name of files.keys()) this.addWatchFile(join(SCHEMAS_DIR, name))
    return { code: routePartsCode(area.name, routeStarts(routePlaces(files, area.starts))), map: null }
  },
})
