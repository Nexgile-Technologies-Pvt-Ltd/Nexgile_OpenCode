/**
 * The Studio area's addresses (STU-1), without React. The shell hands everything after `/o/:orgSlug/studio` to the area
 * (`params['*']`), which reads it with `matchStudioRoute`:
 *
 *   ''   the start page
 *
 * Any other address is the not-found page, without a request.
 */
export type StudioRoute = { page: 'home' } | { page: 'notFound' }

export function matchStudioRoute(rest: string): StudioRoute {
  return rest.split('/').every(part => part === '') ? { page: 'home' } : { page: 'notFound' }
}

export const studioPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/studio`
