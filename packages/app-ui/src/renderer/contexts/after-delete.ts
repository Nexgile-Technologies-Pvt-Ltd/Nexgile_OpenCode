/**
 * Where to go when the source or the skill whose page is open was just deleted: to the one that takes its place in the
 * list, or to the empty list. Its own page would only say "Source not found". The list on this page may still have
 * the deleted one (the workspace tells of the change a moment later), so it is left out here.
 */
import { isSkillsNavigation, isSourcesNavigation, type NavigationState } from '../../shared/types'
import { routes, type Route } from '../../shared/routes'

/** The entry that moves up to the place of the deleted one; the last one when that was the end of the list. */
function takesItsPlace(slugs: readonly string[], deleted: string): string | undefined {
  const rest = slugs.filter(slug => slug !== deleted)
  return rest[Math.min(Math.max(slugs.indexOf(deleted), 0), rest.length - 1)]
}

/** The route to open after `deleted` is gone; null when another page is open, which then stays. */
export function routeAfterSourceDelete(state: NavigationState, deleted: string, sources: ReadonlyArray<{ config: { slug: string; type: string } }>): Route | null {
  if (!isSourcesNavigation(state) || state.details?.sourceSlug !== deleted) return null
  const type = state.filter?.kind === 'type' ? state.filter.sourceType : undefined
  const listed = sources.filter(source => !type || source.config.type === type).map(source => source.config.slug)
  return routes.view.sources({ type, sourceSlug: takesItsPlace(listed, deleted) })
}

/** The same for a skill. */
export function routeAfterSkillDelete(state: NavigationState, deleted: string, skills: ReadonlyArray<{ slug: string }>): Route | null {
  if (!isSkillsNavigation(state) || state.details?.type !== 'skill' || state.details.skillSlug !== deleted) return null
  return routes.view.skills(takesItsPlace(skills.map(skill => skill.slug), deleted))
}
