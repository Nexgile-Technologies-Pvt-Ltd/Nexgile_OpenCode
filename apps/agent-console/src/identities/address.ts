/** Where somebody says who answers for an agent or a workflow. Other pages lead there, so this is small and loads nothing. */
import type { Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

export type Key = Pick<Answer<'identities.list'>['identities'][number], 'kind' | 'package' | 'id'>

/** `agent/refunds/clerk`, as it also stands in the address. */
export const nameOf = ({ kind, package: name, id }: Key): string => [kind, name, id].map(encodeURIComponent).join('/')

/** The page "Access" at this one, and not at its top, where the people stand first. */
export const accessPath = (area: string, one: Key): string => `${areaPath(area, 'access')}?for=${encodeURIComponent(nameOf(one))}`
