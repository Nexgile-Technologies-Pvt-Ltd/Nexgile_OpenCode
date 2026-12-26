/**
 * The Studio area's addresses (STU-1), without React. The shell hands everything after `/o/:orgSlug/studio` to the area
 * (`params['*']`), which reads it with `matchStudioRoute`:
 *
 *   ''                             the start page with the projects, of which `?search=` finds some
 *   runtimes                       the connected Runtimes (STU-12)
 *   projects/:projectId            a project, seen as a picture (STU-4)
 *   projects/:projectId/:view      the same project in another view, one of `PROJECT_VIEWS`, such as its business map (ONT-6) or the assistant (STU-3)
 *
 * Any other address is the not-found page, without a request.
 */

/** The ways to look at a project, in the order of the page. The first one has the short address. A new one also goes into `project/views.ts`. */
export const PROJECT_VIEWS = ['picture', 'code', 'map', 'documents', 'tables', 'assistant', 'try', 'tests', 'versions', 'releases', 'git'] as const
export type ProjectView = (typeof PROJECT_VIEWS)[number]

export type StudioRoute = { page: 'home' } | { page: 'runtimes' } | { page: 'project'; projectId: string; view: ProjectView } | { page: 'notFound' }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isId = (text: string): boolean => UUID.test(text)
const isView = (name: string): name is ProjectView => (PROJECT_VIEWS as readonly string[]).includes(name)

export function matchStudioRoute(rest: string): StudioRoute {
  const parts = rest.split('/').filter(part => part !== '')
  if (parts.length === 0) return { page: 'home' }
  if (rest === 'runtimes' || rest === 'runtimes/') return { page: 'runtimes' }
  const [area, projectId = '', view = PROJECT_VIEWS[0], ...more] = parts
  if (area === 'projects' && isId(projectId) && isView(view) && more.length === 0) return { page: 'project', projectId: projectId.toLowerCase(), view }
  return { page: 'notFound' }
}

export const studioPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/studio`
/** The start page with the projects that `search` finds. */
export const studioSearchPath = (orgSlug: string, search: string): string => `${studioPath(orgSlug)}${search.trim() && `?${new URLSearchParams({ search: search.trim() })}`}`
export const studioRuntimesPath = (orgSlug: string): string => `${studioPath(orgSlug)}/runtimes`

/** `place` names what is open in the view, such as the workflow and the step, so that a link and the way back open it again. */
export function studioProjectPath(orgSlug: string, projectId: string, view: ProjectView = PROJECT_VIEWS[0], place: Readonly<Record<string, string | null | undefined>> = {}): string {
  const query = new URLSearchParams(Object.entries(place).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString()
  return `${studioPath(orgSlug)}/projects/${projectId}${view === PROJECT_VIEWS[0] ? '' : `/${view}`}${query && `?${query}`}`
}
