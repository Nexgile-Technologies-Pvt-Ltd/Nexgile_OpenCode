import { API_ROUTES } from '../api/routes.ts'
import { type AreaOfMe, type ConsolePage, isHere } from '../pages/index.ts'
import { ROLES } from './SignedInAs.tsx'

/** Which roles show this page in this area. None: it is not there, because its part is off. */
export function rolesFor(page: Pick<ConsolePage, 'needs' | 'feature' | 'or'>, area: Pick<AreaOfMe, 'features'>): string[] {
  const roles = [page, page.or].filter((one) => one !== undefined && isHere(one, area)).flatMap((one) => API_ROUTES[one!.needs].roles ?? [])
  return ROLES.filter((role) => roles.includes(role))
}
