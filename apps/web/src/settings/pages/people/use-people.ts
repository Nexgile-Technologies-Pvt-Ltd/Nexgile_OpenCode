/** The list of the members as the page reads it (SEE-5): 50 at a time, for what somebody chose, and again in the background. */
import type { PeopleColumn, PeoplePage, PersonLine } from '@nexgile/platform-client'
import { platform } from '../../../shell/platform'
import type { PageAnswer } from '../../components/paged-list'
import { usePagedList } from '../../components/use-paged-list'
import { requestOf, type Asked } from './asked'

/** What an answer says beside its people. */
export interface PeopleAnswer extends PageAnswer<PersonLine>, Omit<PeoplePage, 'items' | 'next'> {}
const OPTIONS = { keyOf: ({ id }: PersonLine) => id, counts: true }

export const usePeople = (orgId: string, asked: Asked, columns: readonly PeopleColumn[]) => {
  const request = requestOf(asked)
  return usePagedList<PersonLine, PeopleAnswer>(`people:${orgId}:${JSON.stringify(request)}:${columns.join()}`, async (cursor) => {
    const { next, ...page } = await platform.call('orgs.people.list', { params: { orgId }, query: { ...request, columns: columns.join(), ...(cursor && { after: cursor }) } })
    return { ...page, nextCursor: next === null ? null : String(next) }
  }, OPTIONS)
}
